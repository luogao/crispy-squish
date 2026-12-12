import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';

test('首次捏压后持续收起控件，菜单可以恢复，普通和放大游乐台都保留指下的玩具', {timeout:90_000}, async () => {
  const browser = await chromium.launch({channel:'chromium', args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}, deviceScaleFactor:1,
      isMobile:true, hasTouch:true, reducedMotion:'reduce'});
    await page.addInitScript(() => {
      localStorage.setItem('squish-club-haptics', 'on');
      window.pulses = [];
      window.lifts = [];
      window.motorReady = false;
      Object.defineProperty(navigator, 'vibrate', {value:pattern => {
        if (!motorReady) return false;
        if (pattern) pulses.push(pattern);
        return true;
      }});
      window.addEventListener('pointerup', event => {
        if (event.isTrusted && event.pointerType === 'touch' && event.target.id === 'toy-canvas') {
          lifts.push({id:event.pointerId, hidden:document.body.classList.contains('controls-hidden'), pulses:pulses.length});
        }
      });
    });
    await page.clock.install();
    await page.goto(new URL('../dist/index.html',import.meta.url).href);
    const canvas = page.locator('#toy-canvas');
    const menu = page.locator('#play-menu');
    const canvasOutline = () => canvas.evaluate(el => getComputedStyle(el).outlineStyle);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
    const hidden = () => page.evaluate(() => document.body.classList.contains('controls-hidden'));
    assert.equal(await hidden(), false);

    for (const expanded of [false, true]) {
      if (expanded) await page.locator('#reset').tap();
      await page.waitForFunction(() => !document.getElementById('reset').disabled);
      if (expanded) await page.locator('#expand').tap();
      const box = await canvas.boundingBox();
      const scale = await page.evaluate(() => visualViewport.scale);
      await page.clock.pauseAt(await page.evaluate(() => new Date(Date.now() + 10_000)));
      await page.evaluate(() => { lifts.length = 0; pulses.length = 0; window.motorReady = false; });
      const y = box.y + box.height * .54;
      const middle = box.x + box.width / 2;
      const left = {id:1, x:middle - box.width * .075, y};
      const right = {id:2, x:middle + box.width * .075, y};
      await touch('touchStart', [left]);
      assert.equal(await hidden(), true);
      assert.equal(await canvasOutline(), 'none', 'touch play leaves the wood free of a canvas focus ring');
      const menuBox = await menu.boundingBox();
      assert.ok(menuBox.width >= 44 && menuBox.height >= 44);
      assert.ok(await menu.evaluate(button => {
        const r = button.getBoundingClientRect();
        return document.elementFromPoint(r.x + r.width / 2,r.y + r.height / 2) !== button;
      }), 'the menu lets the second fingertip through during play');
      await touch('touchStart', [left, right]);
      await page.clock.runFor(32);
      assert.equal(await page.locator('#integrity').textContent(), '100%');
      await touch('touchMove', [{...left,x:middle-5}, {...right,x:middle+5}]);
      await page.clock.runFor(48);
      const integrity = await page.locator('#integrity').textContent();
      assert.ok(parseInt(integrity) < 100, 'pinching cracks the shell before holding alone would');
      assert.equal(await page.locator('#press-count').textContent(), '1');
      assert.ok(await page.locator('[data-play-chrome]').evaluateAll(nodes => nodes.every(el => el.inert && getComputedStyle(el).opacity === '0')));
      assert.equal(await page.evaluate(() => visualViewport.scale), scale);
      assert.deepEqual(await canvas.boundingBox(), box);
      if (process.env.SQUISH_SCREENSHOTS) {
        await mkdir(process.env.SQUISH_SCREENSHOTS,{recursive:true});
        await page.screenshot({path:join(process.env.SQUISH_SCREENSHOTS, expanded ? 'pinch-expanded.png' : 'pinch-mobile.png')});
      }
      await page.evaluate(() => { window.motorReady = true; });
      await touch('touchEnd', []);
      const lifts = await page.evaluate(() => window.lifts);
      assert.equal(new Set(lifts.map(l => l.id)).size, 2);
      assert.deepEqual(lifts.map(l => [l.hidden,l.pulses]), [[true,0],[true,1]], 'last lift settles cold feedback without opening controls');
      assert.equal(await menu.textContent(), '打开货架');
      assert.equal(await menu.getAttribute('aria-expanded'), 'false');
      assert.deepEqual(await canvas.boundingBox(), box);
      const afterRelease = await page.locator('#integrity').textContent();
      await page.clock.resume();
      assert.equal(await canvasOutline(), 'none');
      await menu.focus();
      await page.keyboard.press('Tab');
      assert.ok(await canvas.evaluate(el => el === document.activeElement));
      assert.notEqual(await canvasOutline(), 'none', 'Tab shows a visible focus ring on the canvas');
      await menu.tap();
      assert.equal(await hidden(), false);
      assert.equal(await menu.textContent(), '收起货架');
      assert.equal(await menu.getAttribute('aria-expanded'), 'true');
      assert.equal(await page.locator('#toy-panel').evaluate(el => el.inert), false);
      assert.equal(await page.locator('#integrity').textContent(), afterRelease);
      await page.locator('#sound').tap();
      assert.equal(await hidden(), false);
    }
    await canvas.focus();
    await page.keyboard.press('ArrowUp');
    assert.equal(await hidden(), true);
    const mouseTable = await canvas.boundingBox();
    await page.mouse.click(mouseTable.x + 14,mouseTable.y + mouseTable.height / 2);
    assert.equal(await canvasOutline(), 'none', 'switching from the keyboard to the mouse clears the ring');
    await menu.tap();
    await canvas.focus();
    await page.keyboard.down('Space');
    assert.equal(await hidden(), true);
    await page.keyboard.up('Space');
    assert.equal(await hidden(), true);
    await menu.tap();
    await page.locator('#shelf').scrollIntoViewIfNeeded();
    await menu.tap();
    const pinnedBox = await canvas.boundingBox();
    await page.evaluate(() => scrollTo(0,document.documentElement.scrollHeight));
    assert.deepEqual(await canvas.boundingBox(), pinnedBox, 'scrolling cannot move the toy off the wooden table');
    assert.ok(pinnedBox.y + pinnedBox.height / 2 > 0 && pinnedBox.y + pinnedBox.height / 2 < page.viewportSize().height);
    assert.ok(await menu.evaluate(button => {
      const r = button.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2,r.y + r.height / 2) === button;
    }), 'after closing from the shelf, scrolling cannot strand the menu');
    const atEdge = {id:1,x:6,y:Math.floor((await page.viewportSize()).height * .82)};
    await touch('touchStart', [atEdge]);
    assert.ok(await page.evaluate(() => document.body.classList.contains('interacting')), 'the wooden table outside the original canvas accepts drags');
    await touch('touchMove', [{...atEdge,x:90}]);
    await touch('touchCancel', []);
    assert.equal(await hidden(), true);
    assert.equal(await page.evaluate(() => document.body.classList.contains('interacting')), false);
    await menu.focus();
    await page.keyboard.press('Enter');
    assert.equal(await hidden(), false);
    assert.equal(await menu.evaluate(button => button === document.activeElement), true);
    await canvas.scrollIntoViewIfNeeded();
    const table = await canvas.boundingBox();
    await touch('touchStart', [{id:1,x:table.x+12,y:table.y+table.height*.5}]);
    assert.equal(await hidden(), true, 'dragging the table closes an open menu');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    assert.equal(await page.evaluate(() => document.body.classList.contains('interacting')), false);
    assert.equal(await hidden(), true);
    await touch('touchCancel', []);
  } finally { await browser.close(); }
});
