import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import utils from 'playwright-core/lib/utilsBundle';

function changedPixels(a, b) {
  assert.equal(a.length, b.length);
  let count = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (Math.max(Math.abs(a[i]-b[i]), Math.abs(a[i+1]-b[i+1]), Math.abs(a[i+2]-b[i+2])) >= 5) count++;
  }
  return count;
}

test('软芯松手定型，在原处再捏可加深，翻面保留，新玩具恢复原状', {timeout:process.env.SQUISH_SHAPE_URL ? 190_000 : 60_000}, async t => {
  const browser = await chromium.launch({channel:'chromium', headless:true, args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
  try {
    const touch = process.env.SQUISH_SHAPE_TOUCH === '1';
    const page = await browser.newPage({
      viewport: touch ? {width:390,height:844} : {width:1000,height:760},
      isMobile:touch, hasTouch:touch, deviceScaleFactor:1, reducedMotion:touch ? 'reduce' : 'no-preference',
    });
    const cdp = touch ? await page.context().newCDPSession(page) : null;
    // This test compares toy surfaces before and after reset; the first-visit paw is tested in play.test.
    await page.addInitScript(() => { localStorage.setItem('squish-web-learned', 'yes'); });
    await page.goto(process.env.SQUISH_SHAPE_URL || new URL('../dist/index.html',import.meta.url).href, {timeout:150_000});
    await page.waitForFunction(() => document.querySelector('#reset')?.disabled === false);
    const canvas = page.locator('#toy-canvas');
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    async function press(rx, ry) {
      const x = box.x + box.width*rx, y = box.y + box.height*ry;
      if (touch) await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:1,x,y}]});
      else { await page.mouse.move(x,y); await page.mouse.down(); }
    }
    async function lift() {
      if (touch) await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      else await page.mouse.up();
    }
    async function activate(id) {
      const button = page.locator(id);
      if (touch) await button.tap();
      else await button.click();
    }
    // Only the model surface and silhouette. No status text, pointer, controls or loose chips.
    const clip = {x:Math.ceil(box.x+box.width*.29), y:Math.ceil(box.y+box.height*.26),
      width:Math.floor(box.width*.42), height:Math.floor(box.height*.53)};
    async function capture(label) {
      const png = await page.screenshot({clip});
      if (process.env.SQUISH_SCREENSHOTS) {
        await mkdir(process.env.SQUISH_SCREENSHOTS, {recursive:true});
        await writeFile(join(process.env.SQUISH_SCREENSHOTS,(touch ? 'shape-touch-' : 'shape-')+label+'.png'),png);
      }
      return utils.PNG.sync.read(png).data;
    }
    const fresh = await capture('fresh');
    if (touch) await press(.5,.55);
    else { await canvas.focus(); await page.keyboard.down('Space'); }
    await page.waitForTimeout(2850);
    if (touch) await lift();
    else await page.keyboard.up('Space');
    await page.waitForTimeout(1200);
    const remaining = await page.locator('#integrity').innerText();
    assert.ok(parseInt(remaining) < 90 && parseInt(remaining) > 0);
    const before = await capture('soft');

    // Choose a pad just to the side of the initial peel. Check the shell count so
    // irrevocably removed flakes cannot masquerade as a permanent dent.
    await press(.55,.56);
    await page.waitForFunction(() => document.querySelector('#stage-status-text').textContent === '正在揉软芯');
    await page.waitForTimeout(1100);
    const held = await capture('held');
    await lift();
    const released = await capture('released');
    await page.waitForTimeout(760);
    const settled = await capture('settled');
    await page.waitForTimeout(1340);
    const resting = await capture('resting');
    assert.equal(await page.locator('#integrity').innerText(),remaining);
    const pressure = changedPixels(before, held);
    const retained = changedPixels(before, resting);
    const wobble = changedPixels(held, settled);
    const drift = changedPixels(settled, resting);
    t.diagnostic(`软芯像素：按入 ${pressure}，松手两秒仍保留 ${retained}，暂时形变 ${wobble}，定型后变化 ${drift}`);
    assert.ok(pressure > 100, '按压本身应产生可见形变');
    assert.ok(retained > 100 && retained >= pressure*.85, '余波消退后，主体形变和指印仍应保留');
    if (touch) {
      assert.ok(wobble <= 35 && changedPixels(released, resting) <= 35, '减少动态效果时松手立即定型');
    } else {
      assert.ok(wobble > 100, '果冻松手时应产生可见的形变');
    }
    assert.ok(drift < 35, '软芯停稳后不再自行变化');

    await press(.55,.56);
    await page.waitForTimeout(1050);
    await lift();
    await page.waitForTimeout(600);
    const twice = await capture('twice');
    assert.equal(await page.locator('#integrity').innerText(),remaining);
    assert.ok(changedPixels(resting,twice) > 70,'同一处再捏应产生新的可见变化');

    await activate('#play-menu');
    await activate('#turn-toy');
    await page.waitForTimeout(650);
    assert.ok(changedPixels(twice,await capture('back')) > 500,'翻面应展示另一面');
    await activate('#turn-toy');
    await page.waitForTimeout(750);
    assert.ok(changedPixels(twice,await capture('returned')) < 50,'原处的压痕应随玩具转回来');
    await activate('#reset');
    await page.waitForTimeout(450);
    assert.equal(await page.locator('#integrity').innerText(),'100%');
    assert.ok(changedPixels(fresh,await capture('new-toy')) < 50,'新玩具应恢复原始表面和轮廓');
  } finally { await browser.close(); }
});
