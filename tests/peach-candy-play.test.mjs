import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import utils from 'playwright-core/lib/utilsBundle';
import { hudLayout } from '../src/wechat/hud.js';

function changedSurface(a, b, cx, cy, radius) {
  let changed = 0, samples = 0;
  for (let y = cy - radius; y < cy + radius; y++) {
    for (let x = cx - radius; x < cx + radius; x++) {
      const i = (y * a.width + x) * 4;
      const delta = Math.max(...[0, 1, 2].map(c => Math.abs(a.data[i+c] - b.data[i+c])));
      if (delta >= 12) changed++;
      samples++;
    }
  }
  return changed / samples;
}

// Compare printed ink to adjacent unprinted candy. Local contrast also works on a dark coating.
function faceMarkContrast(image, x, y, stepX, stepY) {
  function brightnessWindow(cx, cy, radius) {
    const values = [];
    for (let row = cy-radius; row <= cy+radius; row++) {
      for (let col = cx-radius; col <= cx+radius; col++) {
        const i = (image.width*row+col)*4;
        values.push(.2126*image.data[i] + .7152*image.data[i+1] + .0722*image.data[i+2]);
      }
    }
    return values.sort((a,b) => a-b);
  }
  const mark = brightnessWindow(x, y, 5);
  const before = brightnessWindow(x-stepX, y-stepY, 2);
  const after = brightnessWindow(x+stepX, y+stepY, 2);
  // Tolerate a small print offset and the little eye highlights.
  return (before[12]+after[12])/2 - mark[12];
}

test('WebGL 1 奶桃边缘与狐脸正常着色，松开卷尾后睁眼再睡着', {timeout: 30_000}, async t => {
  const browser = await chromium.launch({channel:'chromium', args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:390,height:760}, deviceScaleFactor:1, isMobile:true, hasTouch:true});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem('squish-club-learned-hold', 'yes');
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, ...args) {
      if (type.endsWith('webgl2')) return null;
      const ctx = get.call(this, type, ...args);
      if (ctx instanceof WebGLRenderingContext) window.usingWebGL1 = true;
      return ctx;
    };
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(text, ...args) {
      if (text.startsWith('奶桃软糖 ·')) window.loadedPeach = true;
      if (text.includes('小睡狐')) window.revealedFox = true;
      return draw.call(this, text, ...args);
    };
  });
  await page.clock.install();
  await page.goto(new URL('../dist/mini-play.html#toy=peach', import.meta.url).href);
  await page.waitForFunction(() => window.loadedPeach, null, {timeout:8000});
  assert.equal(await page.evaluate(() => window.usingWebGL1), true);
  await page.clock.pauseAt(await page.evaluate(() => new Date(Date.now()+400)));
  const input = await page.context().newCDPSession(page);
  const touch = (type, x, y) => input.send('Input.dispatchTouchEvent', {
    type, touchPoints: x == null ? [] : [{id:1, x, y}]
  });
  const tick = ms => page.clock.fastForward(ms);
  const output = process.env.SQUISH_SCREENSHOTS;
  if (output) await mkdir(output, {recursive:true});
  const snap = async name => utils.PNG.sync.read(await page.screenshot({
    path: output && join(output, 'peach-webgl1-' + name + '.png')
  }));
  const hold = async (x,y) => {
    await touch('touchStart', x,y);
    await tick(3300);
    await touch('touchEnd');
    await tick(1600);
    for (let i=0; i<9; i++) await tick(100);
  };
  const shell = await snap('shell');
  await hold(165,269);
  await touch('touchStart',40,550);
  await touch('touchMove',282,550);
  await touch('touchEnd');
  await tick(200);
  await hold(198,261);
  assert.equal(await page.evaluate(() => window.revealedFox), true);
  const fox = await snap('fox');
  await touch('touchStart',204,343);
  await tick(250);
  await touch('touchEnd');
  await tick(160);
  const wave = await snap('wave');
  await tick(560);
  const awake = await snap('wink');
  assert.ok(changedSurface(wave, awake, 200,342,35) > .03, '松开卷尾，软芯会短暂晃动');
  await tick(1600);
  const asleep = await snap('asleep');
  // The cheek, forehead and outer edge all sample minified sRGB texture regions.
  const red = (img,x,y) => img.data[(y * img.width + x) * 4];
  const samples = [red(shell,64,260), red(fox,183,258), red(awake,159,282), red(asleep,159,282)];
  t.diagnostic('桃边、额头、眨眼和熟睡脸颊的红通道 ' + samples.join('/'));
  assert.ok(samples.every(value => value > 150), '不应在缩小时采样到空的黑色贴图');
  assert.ok(changedSurface(awake,asleep,144,289,11) > .14, '醒来后能看见眼睛再次闭合');
  assert.ok(changedSurface(awake,asleep,200,342,22) < .02, '闭眼时卷尾压痕保持原样');
  assert.deepEqual(errors, []);
});

test('从小游戏货架挑出的奶桃三种壳可见，剥开的软芯保持自己的花纹', {timeout: 45_000}, async t => {
  const browser = await chromium.launch({channel:'chromium', args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
  try {
    const viewport = {width:390,height:760};
    const page = await browser.newPage({viewport, deviceScaleFactor:1, isMobile:true, hasTouch:true, reducedMotion:'reduce'});
    await page.addInitScript(() => {
      localStorage.setItem('squish-club-learned-hold','yes');
      const draw = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function(text,...args) {
        if (text.includes(' · ') && !text.includes('拖空白翻转')) window.toyLabel = text;
        if (/^脆壳 \d+%$|正在拆盒/.test(text)) window.shellStatus = text;
        if (text === '正在换壳…' || text.includes('外壳加载失败') || text.includes('拖空白翻转')) window.shellHint = text;
        return draw.call(this,text,...args);
      };
    });
    await page.goto(new URL('../dist/mini-play.html', import.meta.url).href);
    await page.waitForFunction(() => window.shellStatus === '脆壳 100%');
    const canvas = page.locator('#game-canvas');
    const layout = hudLayout({windowWidth:viewport.width,windowHeight:viewport.height},undefined,'fruit',true);
    const tap = b => page.touchscreen.tap(b.x+b.w/2,b.y+b.h/2);
    await tap(layout.collections.find(b=>b.id==='fruit'));
    await tap(layout.cards.find(b=>b.id==='peach'));
    await page.waitForFunction(() => window.toyLabel?.startsWith('奶桃软糖 ·') && window.shellStatus === '脆壳 100%');
    const cx = Math.round(viewport.width/2), cy = Math.round((layout.playArea.top+layout.playArea.bottom)/2);
    const output = process.env.SQUISH_SCREENSHOTS;
    if (output) await mkdir(output,{recursive:true});
    async function picture(key) {
      const path = output && join(output,'peach-'+key+'.png');
      return utils.PNG.sync.read(await canvas.screenshot({path}));
    }
    async function coat(id) {
      await page.evaluate(() => { window.shellHint = ''; });
      await tap(layout.coatings.find(b=>b.id===id));
      await page.waitForFunction(() => window.shellHint?.includes('拖空白翻转'));
    }

    const plain = await picture('default');
    await coat('sugar');
    const sugar = await picture('sugar');
    await coat('chocolate');
    const chocolate = await picture('chocolate');
    // On the fixed 390px camera these areas are the two printed eyes and the smile.
    for (const [name,image] of Object.entries({plain,sugar,chocolate})) {
      const leftEye = faceMarkContrast(image,cx-29,cy+27,11,0);
      const rightEye = faceMarkContrast(image,cx+30,cy+27,11,0);
      const smile = faceMarkContrast(image,cx+1,cy+32,0,8);
      t.diagnostic(name+' 眼睛与小嘴的局部亮度差 '+[leftEye,rightEye,smile].map(Math.round).join('/'));
      assert.ok(leftEye>30 && rightEye>30 && smile>17, name+' 表面应能辨认双眼和笑嘴');
    }
    for (const [left,right] of [[plain,sugar],[plain,chocolate],[sugar,chocolate]]) {
      assert.ok(changedSurface(left,right,cx,cy,32) > .2, '换壳必须实际改变完整桃子的表面');
    }

    // Hold from the same front view until this patch exposes the soft filling.
    await coat('default');
    const input = await page.context().newCDPSession(page);
    await input.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:1,x:cx,y:cy}]});
    await page.waitForTimeout(2400);
    await input.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await tap(layout.menuToggle);
    await page.waitForFunction(() => /^脆壳 (?!100)\d+%$/.test(window.shellStatus));
    await page.waitForTimeout(450);
    const peeled = await picture('peeled');
    await coat('chocolate');
    const recoated = await picture('peeled-chocolate');
    const revealed = changedSurface(plain,peeled,cx,cy,12);
    const repainted = changedSurface(peeled,recoated,cx,cy,12);
    t.diagnostic('剥开后触点表面变化比例 '+revealed.toFixed(3)+'，再次换壳后 '+repainted.toFixed(3));
    assert.ok(revealed > .2, '原壳在实际按压后露出不同的芯材');
    assert.ok(repainted < .05, '给剩余壳片换巧克力皮不能把露出的软芯也重新上色');
  } finally {
    await browser.close();
  }
});
