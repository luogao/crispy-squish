import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { installWechatEnvironment } from '../src/wechat/platform.js';
import { createWechatModelLoader } from '../src/wechat/load-model.js';
import { buildWechat, projectConfig, writeToyPackage } from '../tools/build-wechat.mjs';
import { toys } from '../src/toys.js';

test('WeChat installs the screen canvas first and uses current logical dimensions', () => {
  const surfaces = [];
  const screen = { windowWidth: 390, windowHeight: 844, pixelRatio: 3 };
  const wx = {
    createCanvas() { surfaces.push('screen'); return {}; },
    createOffscreenCanvas() { surfaces.push('offscreen'); return {}; },
    createImage() { return { native: true }; },
    getWindowInfo: () => ({ ...screen })
  };
  const gameGlobal = {};
  const root = {};
  const host = installWechatEnvironment(wx, gameGlobal, root);
  assert.deepEqual(surfaces, ['screen']);
  host.canvas.width = 1170;
  assert.equal(host.canvas.clientWidth, 390);
  assert.equal(gameGlobal.self, root.window);
  assert.ok(new gameGlobal.Image().native);
  root.document.createElement('canvas');
  assert.deepEqual(surfaces, ['screen', 'offscreen']);
  screen.windowWidth = 844;
  host.getWindowInfo();
  assert.equal(host.canvas.getBoundingClientRect().width, 844);
  const str = '莓浪海兔 🍓';
  assert.equal(new root.TextDecoder().decode(new TextEncoder().encode(str)), str);
  const abort = new root.AbortController();
  let calls = 0;
  abort.signal.addEventListener('abort', () => calls++);
  abort.abort();
  abort.abort();
  assert.equal(calls, 1);
});

test('local project builds in guest mode or with the supplied AppID', () => {
  assert.equal(projectConfig().appid, 'touristappid');
  const id = 'wx' + 'a'.repeat(16);
  assert.equal(projectConfig(id).appid, id);
  assert.throws(() => projectConfig('not-an-appid'), /WECHAT_APPID/);
});

test('exported CommonJS initializes the WeChat host before importing the game and fits the package budget', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'squish-wechat-package-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { main, packages } = await buildWechat(dir, '');
  assert.ok(main < 4 * 1024 ** 2);
  const config = JSON.parse(await readFile(join(dir, 'game.json')));
  assert.equal(config.deviceOrientation, 'portrait');
  assert.deepEqual(config.subpackages, toys.map(({ id }) => ({ name: id, root: 'toys/' + id })));
  assert.equal(JSON.parse(await readFile(join(dir, 'project.config.json'))).compileType, 'game');
  for (const { id } of toys) {
    assert.ok(packages[id] > 100_000 && packages[id] < 4 * 1024 ** 2);
    assert.equal((await readFile(join(dir, 'toys', id, 'toy.bin'))).toString('ascii', 0, 4), 'glTF');
    assert.equal((await readFile(join(dir, 'thumbs', id + '.png'))).subarray(1, 4).toString(), 'PNG');
  }
  const files = await readdir(dir);
  const lookup = files.find(name => /^engine-[\da-f]+\.png$/.test(name));
  assert.ok(lookup, 'native lighting texture is available at a local package path');
  const app = await readFile(join(dir, 'app.js'), 'utf8');
  // Minified ternaries can legitimately contain "?.5" before a decimal literal.
  const optionalAccess = /\?\.(?=[\w$\[(])(?!\d)/;
  assert.equal(optionalAccess.test(app), false, 'the WeChat preview compiler rejects optional chaining in the game bundle');
  assert.ok(app.includes(lookup));

  // Evaluate both real bundles with CommonJS and no browser globals. Game loop
  // and GPU rendering are exercised separately by the interactive integration test.
  const sandbox = vm.createContext({ console, GameGlobal: {}, setTimeout, clearTimeout });
  const platform = await readFile(join(dir, 'platform.js'), 'utf8');
  const screen = {};
  sandbox.wx = {
    createCanvas: () => screen, createImage: () => ({}),
    getWindowInfo: () => ({ windowWidth: 320, windowHeight: 600, pixelRatio: 2 }),
    showModal: info => assert.fail(JSON.stringify(info))
  };
  let passedHost;
  sandbox.require = path => {
    const mod = { exports: {} };
    if (path === './app.js') {
      assert.equal(typeof sandbox.Image, 'function');
      vm.runInContext('(function(module,exports){' + app + '\n})', sandbox)(mod, mod.exports);
      assert.equal(typeof mod.exports.startWechatGame, 'function');
      return { startWechatGame(host) { passedHost = host; } };
    }
    assert.equal(path, './platform.js');
    vm.runInContext('(function(module,exports){' + platform + '\n})', sandbox)(mod, mod.exports);
    return mod.exports;
  };
  await vm.runInContext(await readFile(join(dir, 'game.js'), 'utf8'), sandbox);
  assert.equal(passedHost.canvas, screen);
});

test('native subpackages load every mesh and texture, retry failures and reopen offline', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'squish-wechat-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const priorSelf = globalThis.self;
  globalThis.self = globalThis;
  t.after(() => { if (priorSelf === undefined) delete globalThis.self; else globalThis.self = priorSelf; });
  for (const { id } of toys) await writeToyPackage(id, dir);

  const packages = new Set();
  const requests = [];
  const images = [];
  let offline = false;
  let failTexture = false;
  const wx = {
    loadSubpackage({ name, success, fail }) {
      requests.push(name);
      if (offline) return fail({ errMsg: 'offline' });
      packages.add(name);
      success();
    },
    getFileSystemManager() {
      return {
        async readFile({ filePath, success, fail }) {
          if (!packages.has(filePath.split('/')[1])) return fail({ errMsg: 'not mounted' });
          try {
            const buffer = await readFile(join(dir, filePath));
            success({ data: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) });
          } catch (error) { fail(error); }
        }
      };
    },
    createImage() {
      return {
        set src(path) {
          images.push(path);
          readFile(join(dir, path)).then(jpeg => {
            assert.equal(jpeg.readUInt16BE(0), 0xffd8);
            assert.equal(jpeg.readUInt16BE(jpeg.length - 2), 0xffd9);
            if (failTexture) return this.onerror();
            this.width = this.height = 512; // Native decoding is covered by the WebGL host test.
            this.onload();
          });
        }
      };
    }
  };

  const load = createWechatModelLoader(wx);
  offline = true;
  await assert.rejects(load('berry'), /offline/);
  offline = false;
  const [first, second] = await Promise.all([load('berry'), load('berry')]);
  const core = obj => obj.getObjectByName('Core_Body').geometry.attributes.position;
  assert.notEqual(core(first), core(second));
  assert.deepEqual(requests, ['berry', 'berry']);
  failTexture = true;
  const rejectedTexture = t.mock.method(console, 'error', () => {});
  try { await assert.rejects(load('custard'), /贴图/); }
  finally { rejectedTexture.mock.restore(); }
  failTexture = false;
  const custard = await load('custard');
  assert.ok(custard.getObjectByName('Coating_Intact').material.map.image.width > 0);
  assert.ok(custard.getObjectByName('Core_Body').material.map.image.width > 0);
  assert.deepEqual(images.filter(path => path.startsWith('toys/custard/')).sort(),
    [0, 0, 1, 1].map(i => 'toys/custard/image-' + i + '.jpg'));
  assert.ok(core(await load('matcha')).count > 100);
  const peach = await load('peach');
  const body = peach.getObjectByName('Core_Body');
  assert.equal(body.geometry.attributes._fox.count, core(peach).count);
  assert.ok(body.geometry.attributes._fox.array.includes(1), '微信分包能识别小睡狐卷尾');
  const chip = peach.getObjectByName('Shell_000');
  assert.ok(chip.geometry.attributes._cut.array.includes(2), '微信分包保留内壁材质标记');
  offline = true;
  const before = requests.length;
  assert.ok(core(await createWechatModelLoader(wx)('matcha')).count > 100);
  assert.equal(requests.length, before);
  await assert.rejects(load('../invalid'), /未知玩具/);
});
