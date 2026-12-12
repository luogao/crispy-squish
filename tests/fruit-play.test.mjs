import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import utils from 'playwright-core/lib/utilsBundle';

const catalog = {
  dessert: { berry: '莓浪海兔', custard: '烤糖水豚', matcha: '茶伞雨蛙' },
  fruit: { mandarin: '蜜橘', strawberry: '红草莓', peach: '奶桃软糖' },
};

async function modelSurface(canvas, label) {
  const image = utils.PNG.sync.read(await canvas.screenshot());
  const width = Math.floor(image.width * 0.42), height = Math.floor(image.height * 0.44);
  const crop = new utils.PNG({ width, height });
  utils.PNG.bitblt(image, crop, Math.floor(image.width * 0.29), Math.floor(image.height * 0.30), width, height, 0, 0);
  if (process.env.SQUISH_SCREENSHOTS) {
    await mkdir(process.env.SQUISH_SCREENSHOTS, { recursive: true });
    await writeFile(join(process.env.SQUISH_SCREENSHOTS, 'fruit-peach-' + label + '.png'), utils.PNG.sync.write(crop));
  }
  return crop.data;
}

function changedFraction(before, after) {
  assert.equal(before.length, after.length);
  let changed = 0;
  for (let i = 0; i < before.length; i += 4) {
    if ([0, 1, 2].some(c => Math.abs(before[i + c] - after[i + c]) >= 10)) changed++;
  }
  return changed / (before.length / 4);
}

test('窄屏可按分类选全部六款，捏过的奶桃软糖换壳后仍保留碎壳和按痕', { timeout: 90_000 }, async t => {
  const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
  try {
    const page = await browser.newPage({
      viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, reducedMotion: 'reduce',
    });
    await page.addInitScript(() => {
      window.shareCalls = [];
      Object.defineProperty(navigator, 'share', {value:async payload => {
        window.shareCalls.push(payload);
        throw new DOMException('cancelled','AbortError');
      }});
    });
    const file = new URL('../dist/index.html', import.meta.url);
    await page.goto(file.href);
    const canvas = page.locator('#toy-canvas');
    const waitForToy = () => page.waitForFunction(() => document.querySelector('#reset')?.disabled === false && document.querySelector('#stage-message').hidden);
    await waitForToy();
    for (const [group, toys] of Object.entries(catalog)) {
      const filter = page.locator('[data-collection="' + group + '"]');
      await filter.tap();
      assert.equal(await filter.getAttribute('aria-pressed'), 'true');
      const cards = page.locator('.card:visible');
      assert.deepEqual((await cards.evaluateAll(nodes => nodes.map(node => node.dataset.id))).sort(), Object.keys(toys).sort());
      for (const [id, name] of Object.entries(toys)) {
        const card = page.locator('.card[data-id="' + id + '"]');
        await card.tap();
        await waitForToy();
        assert.equal(await card.getAttribute('aria-pressed'), 'true');
        assert.equal(await page.locator('#toy-name').innerText(), name);
        assert.ok(await card.locator('img').evaluate(image => image.complete && image.naturalWidth > 0), name + '缩略图');
      }
      const layout = await page.evaluate(() => ({
        width: innerWidth,
        content: document.documentElement.scrollWidth,
        buttons: [...document.querySelectorAll('[data-coating], [data-collection], .card')].map(button => {
          const { left, right, width, height } = button.getBoundingClientRect();
          return { left, right, width, height, label: button.textContent.trim() };
        }),
      }));
      assert.equal(layout.width, 320);
      assert.ok(layout.content <= layout.width);
      for (const button of layout.buttons) {
        assert.ok(button.left >= 0 && button.right <= layout.width && button.width >= 44 && button.height >= 44, button.label);
      }
    }

    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ id: 1, x: box.x + box.width * .5, y: box.y + box.height * .55 }],
    });
    await page.waitForFunction(() => parseInt(document.querySelector('#integrity').innerText) < 100);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    // In reduced-motion mode loose flakes reach their resting positions in 200 ms.
    await page.waitForTimeout(350);
    const integrity = await page.locator('#integrity').innerText();
    assert.ok(parseInt(integrity) > 0 && parseInt(integrity) < 100);
    await page.locator('#play-menu').tap();
    const original = await modelSurface(canvas, 'pressed');
    const surfaces = {};
    for (const id of ['sugar', 'chocolate', 'default']) {
      const button = page.locator('[data-coating="' + id + '"]');
      await button.tap();
      await page.locator('[data-coating="' + id + '"][aria-pressed="true"]').waitFor();
      assert.equal(await page.locator('#press-count').innerText(), '1');
      assert.equal(await page.locator('#integrity').innerText(), integrity);
      surfaces[id] = await modelSurface(canvas, id);
    }
    const sugar = changedFraction(original, surfaces.sugar);
    const chocolate = changedFraction(original, surfaces.chocolate);
    const between = changedFraction(surfaces.sugar, surfaces.chocolate);
    const restored = changedFraction(original, surfaces.default);
    t.diagnostic(`模型中央区域变化比例：冰糖 ${sugar.toFixed(3)}，巧克力 ${chocolate.toFixed(3)}，两种壳之间 ${between.toFixed(3)}，还原后 ${restored.toFixed(3)}`);
    assert.ok(sugar > .03 && chocolate > .03 && between > .03, '两种新壳都应明显改变桃子表面，并且外观各异');
    assert.ok(restored < .005, '换回原壳应还原捏压后的桃子表面');

    await page.locator('[data-coating="chocolate"]').tap();
    await page.locator('[data-coating="chocolate"][aria-pressed="true"]').waitFor();
    await page.locator('#share').tap();
    assert.ok(await page.locator('#share-sheet').isVisible());
    assert.ok(await page.locator('#copy-link').isHidden());
    assert.equal(await page.locator('#share-toy').innerText(), '奶桃软糖');
    assert.equal(await page.locator('#share-coating').innerText(), '巧克力壳');
    assert.deepEqual(await page.evaluate(() => shareCalls), [], '离线地址不交给系统分享');
    await page.locator('#close-share').tap();
    assert.equal(await page.locator('#integrity').innerText(), integrity);
    await page.locator('#share').tap();
    await page.locator('#open-gift').tap();
    await page.locator('[data-coating="chocolate"][aria-pressed="true"]').waitFor();
    assert.equal(await page.locator('#integrity').innerText(), '100%');
    assert.equal(await page.locator('#press-count').innerText(), '0');

    const publicUrl = 'https://luogao.github.io/crispy-squish/';
    const readBuild = await readFile(file);
    await page.route(publicUrl + '**', route => route.fulfill({contentType:'text/html',body:readBuild}));
    await page.goto(publicUrl + '?toy=mandarin&coating=sugar&other=skip#old');
    await page.locator('[data-coating="sugar"][aria-pressed="true"]').waitFor();
    assert.equal(await page.locator('#toy-name').innerText(), '蜜橘');
    await page.locator('#share').tap();
    const [card] = await page.evaluate(() => shareCalls);
    assert.equal(card.url, publicUrl + '?toy=mandarin&coating=sugar');
    assert.match(card.title, /冰糖壳.*蜜橘/);
    assert.ok(await page.locator('#share-sheet').isHidden(), '取消系统分享后继续游玩');
  } finally {
    await browser.close();
  }
});
