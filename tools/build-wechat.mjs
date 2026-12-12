import {coatingArt, interfaceArt} from './interface-art.mjs';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, unlink, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toys } from '../src/toys.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const mib = 1024 * 1024;

// WeChat Images read package paths directly. Keep mesh buffer offsets intact while
// making embedded Blender textures addressable without browser Blob/object URLs.
export async function writeToyPackage(id, outputDir) {
  const dir = join(outputDir, 'toys', id);
  await mkdir(dir, { recursive: true });
  const source = await readFile(join(root, 'public/models', id + '.glb'));
  const jsonEnd = 20 + source.readUInt32LE(12);
  const gltf = JSON.parse(source.toString('utf8', 20, jsonEnd));
  let model = source;
  const textureFiles = new Set();
  if (gltf.images?.length) {
    const binStart = jsonEnd + 8;
    for (const [index, image] of gltf.images.entries()) {
      const extension = { 'image/png': 'png', 'image/jpeg': 'jpg' }[image.mimeType];
      const view = gltf.bufferViews[image.bufferView];
      if (!extension || !view || view.buffer !== 0) throw new Error('不支持的模型贴图 ' + id);
      const offset = binStart + (view.byteOffset || 0);
      image.uri = 'image-' + index + '.' + extension;
      textureFiles.add(image.uri);
      await writeFile(join(dir, image.uri), source.subarray(offset, offset + view.byteLength));
      delete image.bufferView;
    }
    const json = Buffer.from(JSON.stringify(gltf));
    const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20);
    json.copy(padded);
    model = Buffer.concat([source.subarray(0, 20), padded, source.subarray(jsonEnd)]);
    model.writeUInt32LE(model.length, 8);
    model.writeUInt32LE(padded.length, 12);
  }
  await writeFile(join(dir, 'toy.bin'), model);
  // Drop only obsolete exporter-owned textures when rebuilding an existing IDE project.
  for (const name of await readdir(dir)) {
    if (/^image-\d+\.(?:png|jpg)$/.test(name) && !textureFiles.has(name)) await unlink(join(dir, name));
  }
  await writeFile(join(dir, 'game.js'), '// 资源分包入口\n');
}

const bootstrap = `function start() {
  var root = typeof globalThis === 'undefined' ? GameGlobal : globalThis;
  var host = require('./platform.js').installWechatEnvironment(wx, GameGlobal, root);
  return require('./app.js').startWechatGame(host);
}
Promise.resolve().then(start).catch(function (error) {
  console.error(error);
  wx.showModal({title: '游戏暂时无法启动', content: String(error.message || error), showCancel: false});
});
`;

export function projectConfig(appid) {
  if (appid && !/^wx[0-9a-f]{16}$/.test(appid)) throw new Error('WECHAT_APPID 须为本项目的微信小游戏 AppID');
  return {
    ...(appid ? {} : { isGameTourist: true }),
    appid: appid || 'touristappid', compileType: 'game', projectname: 'crispy-squish',
    setting: { es6: false, minified: false },
    packOptions: { include: [{ type: 'suffix', value: '.bin' }] }
  };
}

async function directorySize(dir, omit = []) {
  let size = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (omit.includes(entry.name) || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    size += entry.isDirectory() ? await directorySize(path) : (await stat(path)).size;
  }
  return size;
}

export async function buildWechat(outputDir = join(root, 'dist/wechatgame'), appid = process.env.WECHAT_APPID) {
  const project = projectConfig(appid);
  const { writeWechatAudio } = await import('./build-wechat-audio.mjs');
  const result = await build({
    absWorkingDir: root, entryPoints: { platform: 'src/wechat/platform.js', app: 'src/wechat/game.js' },
    // The phone preview packager parses the bundle before it reaches the device.
    bundle: true, format: 'cjs', platform: 'browser', target: 'es2018', mainFields: ['module', 'main'],
    // The WeChat compiler can shadow browser names with undefined function
    // arguments on recompilation. Reference the initialized host explicitly.
    define: Object.fromEntries(['window', 'document', 'navigator', 'self', 'Image', 'TextDecoder',
      'AbortController', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'
    ].map(name => [name, 'GameGlobal.' + name])),
    outdir: outputDir, write: false, minify: true, legalComments: 'inline'
  });
  const ids = toys.map(({ id }) => id);
  await mkdir(join(outputDir, 'thumbs'), { recursive: true });
  await mkdir(join(outputDir, 'art'), {recursive: true});
  for (const path of [...interfaceArt, ...coatingArt]) await copyFile(join(root, 'public', path), join(outputDir, path));
  // Old previews can be rebuilt in place while their DevTools project is open.
  for (const old of ['paper.jpg', 'workbench-portrait.jpg', 'shop-stamp.png', 'baker-hand.png']) {
    try { await unlink(join(outputDir, 'art', old)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const notices = await Promise.all(['@galacean/engine-core', 'three'].map(async name =>
    name + '\n' + await readFile(join(root, 'node_modules', name, 'LICENSE'), 'utf8')));
  await writeFile(join(outputDir, 'licenses.txt'), notices.join('\n\n'));
  const engineImages = new Map();
  for (const file of result.outputFiles) {
    // Galacean initializes its lighting lookup texture via new Image(). On WeChat
    // a native image can load a package PNG across client versions.
    const js = file.text.replace(/"data:image\/png;base64,([\w+/=]+)"/g, (_uri, base64) => {
      const data = Buffer.from(base64, 'base64');
      const name = 'engine-' + createHash('sha256').update(data).digest('hex').slice(0, 12) + '.png';
      engineImages.set(name, data);
      return JSON.stringify(name);
    });
    await writeFile(join(outputDir, basename(file.path)), js);
  }
  for (const [name, data] of engineImages) await writeFile(join(outputDir, name), data);
  const saveJson = (name, value) => writeFile(join(outputDir, name), JSON.stringify(value, null, 2) + '\n');
  // The IDE assigns a local guest identity on import. Keep the active project's
  // settings across rebuilds unless the caller explicitly selects an AppID.
  const configPath = join(outputDir, 'project.config.json');
  if (appid) await saveJson('project.config.json', project);
  else {
    try { await writeFile(configPath, JSON.stringify(project, null, 2) + '\n', { flag: 'wx' }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  await saveJson('game.json', { deviceOrientation: 'portrait', subpackages: ids.map(id => ({ name: id, root: 'toys/' + id })) });
  await writeFile(join(outputDir, 'game.js'), bootstrap);
  await writeWechatAudio(outputDir);
  for (const id of ids) {
    await writeToyPackage(id, outputDir);
    await copyFile(join(root, 'src/wechat/thumbs', id + '.png'), join(outputDir, 'thumbs', id + '.png'));
  }
  const main = await directorySize(outputDir, ['toys', 'project.config.json', 'project.private.config.json']);
  const packages = {};
  for (const id of ids) packages[id] = await directorySize(join(outputDir, 'toys', id));
  if (main >= 4 * mib) throw new Error('主包达到 4 MiB，请减少资源或移动到分包');
  return { main, packages };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { main, packages } = await buildWechat();
  console.log('dist/wechatgame · 主包 ' + (main / mib).toFixed(2) + ' MiB');
  for (const [id, size] of Object.entries(packages)) console.log('  ' + id + ' · ' + (size / mib).toFixed(2) + ' MiB');
}
