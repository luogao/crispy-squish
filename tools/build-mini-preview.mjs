import {build} from 'esbuild';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {toys} from '../src/toys.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path, encoding) => readFile(join(root, path), encoding);
const inline = text => text.replace(/<\/script/gi, '<\\/script');
const [bundle, assets, licenses] = await Promise.all([
  build({absWorkingDir: root, entryPoints: ['src/mini-preview.js'], bundle: true, write: false,
    format: 'iife', target: 'es2022', minify: true, legalComments: 'inline'}),
  Promise.all(toys.map(async ({id}) => {
    const [model, thumb] = await Promise.all([
      read('public/models/' + id + '.glb', 'base64'), read('src/wechat/thumbs/' + id + '.png', 'base64')
    ]);
    return `<script type="application/octet-stream" id="model-${id}">${model}</script>
<script type="text/plain" id="thumbs/${id}.png">data:image/png;base64,${thumb}</script>`;
  })),
  Promise.all(['@galacean/engine-core', 'three'].map(pkg => read('node_modules/' + pkg + '/LICENSE', 'utf8')))
]);

const html = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#fbe2db"><link rel="icon" href="data:,">
<title>脆皮捏捏 · 小游戏网页试玩</title>
<style>
* {box-sizing:border-box}
html,body {margin:0; height:100%; overflow:hidden}
body {display:grid; place-items:center; background:#efe2d9; font-family:system-ui,sans-serif}
main {width:min(430px,100vw,64vh); height:min(860px,100vh); height:min(860px,100dvh); overflow:hidden;
  background:#fbe2db; border-radius:20px; box-shadow:0 12px 42px #68473430}
#game-canvas {display:block; width:100%; height:100%; touch-action:none; user-select:none; -webkit-user-select:none}
@media (max-width:600px) and (orientation:portrait) {
  main {width:100%; height:100vh; height:100dvh; border-radius:0}
  #game-canvas {--safe-left:env(safe-area-inset-left,0px); --safe-right:env(safe-area-inset-right,0px);
    --safe-top:env(safe-area-inset-top,0px); --safe-bottom:env(safe-area-inset-bottom,0px)}
}
dialog {width:min(320px,90vw); color:#583f38; background:#fff6e9; border:1px solid #ceab91; border-radius:18px}
dialog h1 {font-size:18px; margin:.3em 0} dialog p {white-space:pre-line; line-height:1.5}
dialog button {font:inherit; padding:7px 20px; border-radius:10px; border:1px solid #ceab91; background:#f2d7be}
dialog::backdrop {background:#34242155}
</style></head><body>
<main aria-label="脆皮捏捏小游戏"><canvas id="game-canvas" aria-label="按住玩具捏脆壳，拖动空白处翻转，下方可切换玩具与声震。">请用支持 WebGL 的浏览器打开游戏。</canvas></main>
<dialog id="game-error" aria-labelledby="error-title"><h1 id="error-title"></h1><p></p><form method="dialog"><button value="retry">重试</button></form></dialog>
${assets.join('\n')}
<script type="text/plain" id="third-party-licenses">${inline(licenses.join('\n\n'))}</script>
<script>${inline(bundle.outputFiles[0].text)}</script>
</body></html>\n`;
await mkdir(join(root, 'dist'), {recursive: true});
await writeFile(join(root, 'dist/mini-play.html'), html);
console.log('dist/mini-play.html · ' + (Buffer.byteLength(html) / 1048576).toFixed(2) + ' MiB');
