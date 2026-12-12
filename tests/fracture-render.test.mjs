import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright-core';
import utils from 'playwright-core/lib/utilsBundle';

test('WebGL 1 peels the first chips without allocating a GPU buffer set per chip', {timeout:30_000}, async t => {
  const browser = await chromium.launch({channel:'chromium', args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:390,height:760}, reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, ...args) {
      return type === 'webgl2' || type === 'experimental-webgl2' ? null : getContext.call(this, type, ...args);
    };
    const createBuffer = WebGLRenderingContext.prototype.createBuffer;
    window.allocatedBuffers = 0;
    WebGLRenderingContext.prototype.createBuffer = function() {
      window.allocatedBuffers++;
      return createBuffer.call(this);
    };
  });
  await page.clock.install();
  await page.goto(new URL('../dist/index.html', import.meta.url).href);
  await page.waitForFunction(() => !document.getElementById('reset').disabled || !document.getElementById('retry').hidden);
  assert.equal(await page.locator('#reset').isEnabled(), true, (await page.locator('#stage-message').textContent()) + errors.join('\n'));
  await page.clock.pauseAt(await page.evaluate(() => new Date(Date.now() + 500)));
  const canvas = page.locator('#toy-canvas');
  await canvas.focus();
  const start = await page.evaluate(() => window.allocatedBuffers);
  assert.ok(start > 0, 'the WebGL 1 renderer was used');
  await page.evaluate(() => {
    window.countChanges = 0;
    new MutationObserver(records => { window.countChanges += records.length; })
      .observe(document.getElementById('press-count'), {childList:true});
  });
  await page.keyboard.down('Space');
  await page.clock.runFor(570);
  await page.keyboard.up('Space');
  await page.clock.runFor(420);
  const integrity = parseInt(await page.locator('#integrity').textContent());
  assert.ok(integrity > 0 && integrity < 100, 'the shell cracked');
  const allocated = await page.evaluate(() => window.allocatedBuffers) - start;
  t.diagnostic('WebGL 1 buffers created during the first peel: ' + allocated);
  assert.ok(allocated < 54, 'one peel should not allocate buffers for all 54 chips: ' + allocated);
  assert.equal(await page.evaluate(() => window.countChanges), 1, 'damage updates should not rewrite the press count');
  await page.clock.resume();
  await page.locator('#play-menu').click();
  const box = await canvas.boundingBox();
  const clip = {x:Math.round(box.x + box.width * .35), y:Math.round(box.y + box.height * .42),
    width:Math.floor(box.width * .30), height:Math.floor(box.height * .24)};
  const pixels = async () => utils.PNG.sync.read(await page.screenshot({clip})).data;
  const original = await pixels();
  await page.locator('[data-coating="sugar"]').click();
  await page.waitForSelector('[data-coating="sugar"][aria-pressed="true"]');
  assert.equal(parseInt(await page.locator('#integrity').textContent()), integrity);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const sugar = await pixels();
  let changed = 0;
  for (let i = 0; i < sugar.length; i += 4) {
    if (Math.max(Math.abs(sugar[i]-original[i]), Math.abs(sugar[i+1]-original[i+1]), Math.abs(sugar[i+2]-original[i+2])) > 8) changed++;
  }
  assert.ok(changed > original.length / 40, 'the remaining shell visibly takes the new coating on WebGL 1');
  assert.deepEqual(errors, []);
});
