import { build } from 'esbuild';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../',import.meta.url));
const read = (path,encoding) => readFile(root + path,encoding);
const code = await build({ absWorkingDir:root, entryPoints:['src/main.js'], bundle:true, write:false, format:'iife', target:['es2022'], minify:true, legalComments:'inline' });
const ids = ['berry','custard','matcha'];
const assets = await Promise.all(ids.map(async (id) => {
  const model = await read('public/models/' + id + '.glb', 'base64');
  const thumb = await read('public/thumbs/' + id + '.webp', 'base64');
  return '<script type="application/octet-stream" id="model-' + id + '">' + model + '</script>\n'
    + '<script type="text/plain" id="thumb-' + id + '">data:image/webp;base64,' + thumb + '</script>';
}));
const css = await read('src/style.css','utf8');
const js = code.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const licenses = await Promise.all(['@galacean/engine-core','three'].map(pkg => read('node_modules/' + pkg + '/LICENSE','utf8')));
const notices = licenses.join('\n\n').replace(/<\/script/gi, '<\\/script');
const html = (await read('index.html','utf8'))
  .replace('<link rel="stylesheet" href="./src/style.css">',() => '<style>' + css + '</style>')
  .replace('<script type="module" src="./src/main.js"></script>',() => assets.join('\n') + '\n<script type="text/plain" id="third-party-licenses">' + notices + '</script>\n<script>' + js + '</script>');
await mkdir(root + 'dist',{recursive:true});
await writeFile(root + 'dist/index.html',html);
console.log('dist/index.html · ' + (Buffer.byteLength(html)/1048576).toFixed(2) + ' MiB · 包含全部模型、缩略图和程序');
