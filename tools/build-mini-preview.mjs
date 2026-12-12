import {toyMusicWavs} from './music-audio.mjs';
import {coatingArt, interfaceArt, inlineArt} from './interface-art.mjs';
import {build} from 'esbuild';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {toys} from '../src/toys.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path, encoding) => readFile(join(root, path), encoding);
const inline = text => text.replace(/<\/script/gi, '<\\/script');
const [bundle, assets, licenses, artwork] = await Promise.all([
  build({absWorkingDir: root, entryPoints: ['src/mini-preview.js'], bundle: true, write: false,
    format: 'iife', target: 'es2022', minify: true, legalComments: 'inline'}),
  Promise.all(toys.map(async ({id}) => {
    const [model, thumb] = await Promise.all([
      read('public/models/' + id + '.glb', 'base64'), read('src/wechat/thumbs/' + id + '.png', 'base64')
    ]);
    return `<script type="application/octet-stream" id="model-${id}">${model}</script>
<script type="text/plain" id="thumbs/${id}.png">data:image/png;base64,${thumb}</script>`;
  })),
  Promise.all(['@galacean/engine-core', 'three'].map(pkg => read('node_modules/' + pkg + '/LICENSE', 'utf8'))),
  Promise.all([...interfaceArt, ...coatingArt].map(async path =>
    `<script type="text/plain" id="${path}">${await inlineArt(path)}</script>`))
]);

const musicAssets = [...toyMusicWavs()].map(([name, data]) =>
  `<script type="text/plain" id="audio/${name}.wav">data:audio/wav;base64,${data.toString('base64')}</script>`);
const html = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#fff4dc"><link rel="icon" href="data:,">
<title>脆皮捏捏 · 小游戏网页试玩</title>
<style>
* {box-sizing:border-box}
html,body {margin:0; height:100%; overflow:hidden}
body {display:grid; place-items:center; background:#e4f1e6; font-family:system-ui,sans-serif}
main {width:min(430px,100vw,64vh); height:min(860px,100vh); height:min(860px,100dvh); overflow:hidden;
  background:#fff4dc; border-radius:30px; box-shadow:0 14px 48px #53696030,0 0 0 1px #b5d1c3}
#game-canvas {display:block; width:100%; height:100%; touch-action:none; user-select:none; -webkit-user-select:none}
@media (max-width:600px) and (orientation:portrait) {
  main {width:100%; height:100vh; height:100dvh; border-radius:0}
  #game-canvas {--safe-left:env(safe-area-inset-left,0px); --safe-right:env(safe-area-inset-right,0px);
    --safe-top:env(safe-area-inset-top,0px); --safe-bottom:env(safe-area-inset-bottom,0px)}
}
dialog {width:min(330px,90vw);color:#442f31;background:#fff9eb;border:0;border-radius:23px;padding:24px;box-shadow:0 20px 55px #413a3440}
dialog h1 {font-size:20px;margin:.3em 0} dialog p {white-space:pre-line;line-height:1.6}
dialog button {font:inherit;min-height:44px;padding:8px 15px;border-radius:24px;border:1px solid #bfd5c8;background:#d7ede2;color:#384f46;cursor:pointer}
#preview-share {width:min(320px,90vw);padding:0;overflow:hidden;text-align:center;border:5px solid #fff9eb;border-radius:12px}
#preview-share h2 {font-size:20px;line-height:1.4;margin:13px 18px 6px}
.share-cover {position:relative;display:grid;place-items:center;overflow:hidden;background:#f5e9d3}
.share-cover::before {content:"";position:absolute;inset:0 0 auto;height:5px;background:repeating-linear-gradient(125deg,#bf5f63 0 9px,#fff9eb 9px 17px,#889c82 17px 26px,#fff9eb 26px 34px)}
.share-toy {display:block;width:72%;height:160px;object-fit:contain}
.share-stamp {position:absolute;right:12px;top:13px;width:48px;height:48px;object-fit:contain;transform:rotate(8deg)}
#preview-share p {font-size:12px;color:#735651;margin:0 15px 16px}
#preview-share form {display:flex;gap:8px;justify-content:center;padding:0 12px 19px}#preview-share form button{font-size:13px;font-weight:700}
#preview-share #receive-toy {background:#a93d48;color:#fff8e9;border-color:#a93d48}
dialog::backdrop {background:#2d38364d}
</style></head><body>
<main aria-label="脆皮捏捏小游戏"><canvas id="game-canvas" tabindex="-1" aria-label="双指向内捏或按住玩具碎壳，拖动空白处翻转。顶部喇叭调声音，信封分享同款，底部货架可以换玩具和外壳。">请用支持 WebGL 的浏览器打开游戏。</canvas></main>
<dialog id="game-error" aria-labelledby="error-title"><h1 id="error-title"></h1><p></p><form method="dialog"><button value="retry">重试</button></form></dialog>
<dialog id="preview-share" aria-labelledby="share-title"><div class="share-cover"><img class="share-toy" alt="一只完整的脆皮捏捏"><img class="share-stamp" alt=""></div><h2 id="share-title"></h2><p>本地分享卡预览 · 好友会拿到同款新玩具</p><form method="dialog"><button autofocus>接着捏</button><button type="button" id="receive-toy">以好友身份打开</button></form></dialog>
${musicAssets.join('\n')}
${assets.join('\n')}
${artwork.join('\n')}
<script type="text/plain" id="third-party-licenses">${inline(licenses.join('\n\n'))}</script>
<script>${inline(bundle.outputFiles[0].text)}</script>
</body></html>\n`;
await mkdir(join(root, 'dist'), {recursive: true});
await writeFile(join(root, 'dist/mini-play.html'), html);
console.log('dist/mini-play.html · ' + (Buffer.byteLength(html) / 1048576).toFixed(2) + ' MiB');
