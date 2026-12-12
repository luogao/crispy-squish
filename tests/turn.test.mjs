import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import utils from 'playwright-core/lib/utilsBundle';

test('单指能把底面翻到眼前，转一整圈后回到原样，底面也能捏', {timeout:process.env.SQUISH_SHAPE_URL ? 190_000 : 60_000}, async () => {
  const browser = await chromium.launch({channel:'chromium', args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}, deviceScaleFactor:1,
      isMobile:true, hasTouch:true, reducedMotion:'reduce'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { localStorage.setItem('squish-web-learned', 'yes'); });
    await page.goto(process.env.SQUISH_SHAPE_URL || new URL('../dist/index.html',import.meta.url).href, {timeout:150_000});
    await page.waitForFunction(() => document.querySelector('#reset')?.disabled === false);
    const canvas = page.locator('#toy-canvas');
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints:type === 'touchEnd' ? [] : [{x, y, id:1}],
    });
    const waitForTurn = () => page.waitForTimeout(680);
    const x = box.x + box.width * 0.05, startY = box.y + box.height * 0.7;
    const quarterTurn = Math.PI / (2 * 0.013);
    async function rotate(dx, dy) {
      await touch('touchStart',x,startY);
      for (let step = 1; step <= 6; step++) await touch('touchMove',x + dx*step/6,startY + dy*step/6);
      await touch('touchEnd');
      await waitForTurn();
    }
    const capture = async () => utils.PNG.sync.read(await page.screenshot({clip:{
      x:Math.ceil(box.x + box.width*.2), y:Math.ceil(box.y + box.height*.2),
      width:Math.floor(box.width*.6), height:Math.floor(box.height*.56),
    }})).data;
    function changed(a, b) {
      let count = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (Math.max(Math.abs(a[i]-b[i]), Math.abs(a[i+1]-b[i+1]), Math.abs(a[i+2]-b[i+2])) > 8) count++;
      }
      return count;
    }
    const front = await capture();
    await rotate(0,-quarterTurn);
    const bottom = await capture();
    assert.ok(changed(front,bottom) > 1000,'竖向拖动应让底面翻到眼前');
    for (let i=0; i<3; i++) await rotate(0,-quarterTurn);
    assert.ok(changed(front,await capture()) < 130,'绕横轴转一圈后应回到相同视图');
    await rotate(quarterTurn*.5,-quarterTurn*.65);
    assert.ok(changed(front,await capture()) > 1000,'单指斜拖也能转动');
    assert.equal(await page.locator('#press-count').innerText(),'0');
    assert.equal(await page.locator('#integrity').innerText(),'100%');
    await page.locator('#play-menu').tap();
    await page.locator('#reset').tap();
    await waitForTurn();
    await rotate(0,-quarterTurn);
    await touch('touchStart',box.x + box.width*.50,box.y + box.height*.49);
    await page.waitForFunction(() => parseInt(document.querySelector('#integrity').textContent) < 100);
    await touch('touchEnd');
    assert.equal(await page.locator('#press-count').innerText(),'1');
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});
