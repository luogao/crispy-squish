import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const pageUrl = new URL('../dist/index.html',import.meta.url).href;
const screenshots = process.env.SQUISH_SCREENSHOTS;
async function capture(page, name) {
  if (!screenshots) return;
  await mkdir(screenshots,{recursive:true});
  await page.screenshot({path:join(screenshots, name + '.png'),fullPage:true});
}
async function settled(page) {
  await page.waitForFunction(() => !document.getElementById('reset').disabled && document.getElementById('stage-message').hidden);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
function observe(page,errors,network) {
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('request', req => { if (/^https?:/.test(req.url())) network.push(req.url()); });
}
async function centre(page) {
  const rect = await page.locator('#toy-canvas').boundingBox();
  return {x:rect.x + rect.width * .50, y:rect.y + rect.height * .55};
}

test('双击打开的单文件支持捏压、局部碎壳、揉芯、换款与触屏', {timeout:120_000}, async () => {
  const browser = await chromium.launch({headless:true, channel:'chromium', args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
  const errors = [], network = [];
  try {
    const page = await browser.newPage({viewport:{width:1365,height:890},deviceScaleFactor:1});
    observe(page,errors,network);
    await page.clock.install();
    await page.goto(pageUrl);
    await settled(page);
    assert.equal(await page.title(),'脆皮捏捏游乐场 · Squish Club');
    assert.equal(await page.locator('#integrity').innerText(),'100%');
    assert.ok(await page.locator('.card img').evaluateAll(imgs => imgs.length === 3 && imgs.every(i => i.complete && i.naturalWidth > 0)));
    await capture(page,'desktop');
    const paw = page.locator('#guide-paw'), hold = page.locator('#hold-hint');
    assert.ok(await paw.isVisible());
    const firstBox = await page.locator('#toy-canvas').boundingBox();
    await page.mouse.click(firstBox.x + 8, firstBox.y + firstBox.height / 2);
    assert.ok(await paw.isVisible(), '拖桌面只会收货架，第一次提示继续保留');
    const p = await centre(page);
    const firstTapTime = await page.evaluate(() => new Date(Date.now() + 5000));
    await page.clock.pauseAt(firstTapTime);
    await page.mouse.click(p.x,p.y);
    assert.equal(await page.locator('#press-count').innerText(),'1');
    assert.equal(await page.locator('#integrity').innerText(),'100%');
    assert.ok(await paw.isHidden());
    await page.clock.runFor(980);
    assert.ok(await hold.isHidden(), '长按提示给玩家一秒的反应时间');
    await page.clock.runFor(32);
    assert.ok(await hold.isVisible());
    await page.clock.resume();

    // Advance through the crack window exactly. A busy software renderer can skip it in wall time.
    await page.locator('#toy-canvas').focus();
    const pauseAt = await page.evaluate(() => new Date(Date.now() + 10_000).toISOString());
    await page.clock.pauseAt(pauseAt);
    await page.keyboard.down('Space');
    await page.clock.runFor(385);
    assert.equal(await page.locator('#stage-status-text').innerText(),'脆壳开裂');
    await page.keyboard.up('Space');
    assert.match(await page.locator('#integrity').innerText(),/^(96|98)%$/, '短按只掰开指下的一小块壳');
    await page.clock.resume();

    await page.mouse.move(p.x-18,p.y-12);
    await page.mouse.down();
    await page.waitForFunction(() => parseInt(document.getElementById('integrity').textContent) < 100);
    await page.mouse.up();
    const broken = parseInt(await page.locator('#integrity').innerText());
    assert.ok(broken > 0 && broken < 100);
    await page.waitForTimeout(800);
    assert.equal(parseInt(await page.locator('#integrity').innerText()),broken);
    await capture(page,'cracked');

    await page.locator('#play-menu').click();
    await page.locator('#reset').click();
    await settled(page);
    // The front gives way locally. Pressing the exposed filling again leaves the back intact.
    await page.locator('#toy-canvas').focus();
    await page.keyboard.down('Space');
    await page.waitForTimeout(2800);
    await page.keyboard.up('Space');
    await page.waitForTimeout(650);
    const coatAfterFront = parseInt(await page.locator('#integrity').innerText());
    assert.ok(coatAfterFront > 0 && coatAfterFront < 75,'one contact must leave distant shell intact');
    await page.keyboard.down('Space');
    await page.waitForFunction(() => document.getElementById('stage-status-text').textContent === '正在揉软芯');
    await page.waitForTimeout(1800);
    await page.keyboard.up('Space');
    assert.equal(parseInt(await page.locator('#integrity').innerText()),coatAfterFront);

    // Turn the toy half a turn from the blank table and squeeze the remaining face.
    const box = await page.locator('#toy-canvas').boundingBox();
    await page.mouse.move(box.x+35,box.y+box.height*.65);
    await page.mouse.down();
    await page.mouse.move(box.x+277,box.y+box.height*.65,{steps:10});
    await page.mouse.up();
    await page.waitForTimeout(520);
    await page.locator('#toy-canvas').focus();
    await page.keyboard.down('Space');
    await page.waitForTimeout(2800);
    await page.keyboard.up('Space');
    assert.ok(parseInt(await page.locator('#integrity').innerText()) < coatAfterFront);
    // The tall rear crest and both curled edges of the sea slug are separate
    // visible islands of shell. Work around the mantle to expose the full core.
    for (const [x,y] of [[.53,.42],[.691,.606],[.306,.646]]) {
      await page.mouse.move(box.x + box.width*x,box.y + box.height*y);
      await page.mouse.down();
      await page.waitForTimeout(2800);
      await page.mouse.up();
      await page.waitForTimeout(300);
    }
    assert.equal(await page.locator('#integrity').innerText(),'0%');
    assert.equal(await hold.innerText(),'发现了奶油珍珠贝，揉揉它吧');
    assert.ok(await hold.isVisible(),'货架收起时彩蛋名字仍可见');
    await page.waitForTimeout(600);
    await capture(page,'soft');
    await page.locator('#toy-canvas').focus();
    const beforeKnead = Number(await page.locator('#press-count').innerText());
    await page.keyboard.down('Space');
    await page.waitForFunction(() => document.getElementById('stage-status-text').textContent === '正在揉软芯');
    await page.keyboard.up('Space');
    assert.equal(Number(await page.locator('#press-count').innerText()),beforeKnead+1);

    await page.locator('#play-menu').click();
    await page.locator('#reset').click();
    await settled(page);
    assert.ok(await hold.isHidden(),'换新后不提前揭晓');
    assert.equal(await page.locator('#press-count').innerText(),'0');
    assert.equal(await page.locator('#integrity').innerText(),'100%');
    await page.locator('[data-id="custard"]').click();
    await settled(page);
    assert.equal(await page.locator('#toy-name').innerText(),'烤糖水豚');
    await page.locator('.card[data-id="matcha"]').click();
    await settled(page);
    assert.equal(await page.locator('#toy-name').innerText(),'茶伞雨蛙');
    await page.evaluate(() => { for (const id of ['berry','matcha','custard']) document.querySelector('[data-id="' + id + '"]').click(); });
    await settled(page);
    assert.equal(await page.locator('.card[aria-pressed="true"]').getAttribute('data-id'),'custard');
    await page.locator('#expand').click();
    assert.equal(await page.locator('#expand').getAttribute('aria-pressed'),'true');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#expand').getAttribute('aria-pressed'),'false');
    await page.locator('#help').click();
    assert.ok(await page.locator('#howto').isVisible());
    await page.keyboard.press('Escape');
    await page.locator('#sound').click();
    assert.equal(await page.locator('#sound').getAttribute('aria-pressed'),'false');
    await page.reload();
    await settled(page);
    assert.equal(await page.locator('#sound').getAttribute('aria-pressed'),'false');
    await page.close();

    const mobile = await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true});
    observe(mobile,errors,network);
    await mobile.addInitScript(() => {
      window.motorCalls = [];
      Object.defineProperty(navigator,'vibrate',{value:pattern => { window.motorCalls.push(pattern); return true; }});
    });
    await mobile.goto(pageUrl);
    await settled(mobile);
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await capture(mobile,'mobile');
    for (const size of [{width:320,height:568},{width:844,height:390},{width:390,height:844}]) {
      await mobile.setViewportSize(size);
      await mobile.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
      assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      for (const id of ['turn-toy','reset','expand','sound','share','haptics','help','play-menu']) {
        const rect = await mobile.locator('#'+id).boundingBox();
        assert.ok(rect && rect.width >= 44 && rect.height >= 44, id+' touch target at '+size.width);
      }
      assert.deepEqual(await mobile.locator('header button').evaluateAll(nodes => nodes.map(n => n.id)), ['sound','share']);
      assert.ok(await mobile.locator('.meter-tag').evaluate(el => {
        const box = el.getBoundingClientRect();
        return box.left < 24 && box.height > box.width && getComputedStyle(el).pointerEvents === 'none';
      }), '左侧竖直进度常显，手指可以穿过');
      const positions = await mobile.locator('.card').evaluateAll(cards => cards.map(card => {
        const shelf = card.parentElement.getBoundingClientRect(), box = card.getBoundingClientRect();
        return Math.round((box.x + box.width / 2 - shelf.x) / shelf.width * 100);
      }));
      assert.deepEqual(positions, [18,50,82]);
      if (size.width !== 390) await capture(mobile,'mobile-'+size.width);
    }
    await mobile.locator('#sound').tap();
    assert.equal(await mobile.locator('#sound').getAttribute('aria-pressed'),'false');
    await mobile.locator('#expand').tap();
    assert.ok((await mobile.locator('#toy-canvas').boundingBox()).height > 730);
    await mobile.locator('#expand').tap();
    const finger = await centre(mobile);
    const cdp = await mobile.context().newCDPSession(mobile);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:finger.x,y:finger.y}]});
    await mobile.waitForFunction(() => parseInt(document.getElementById('integrity').textContent) < 100);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    assert.equal(await mobile.locator('#press-count').innerText(),'1');
    assert.ok(parseInt(await mobile.locator('#integrity').innerText()) < 100);
    const pulses = await mobile.evaluate(() => motorCalls.filter(Boolean));
    assert.equal(pulses[0],9,'muting sound must leave touch vibration active');
    assert.ok(pulses.includes(16) && pulses.some(Array.isArray),'tap, initial fissure and broken shell pulses');
    await mobile.locator('#play-menu').tap();
    await mobile.locator('#turn-toy').tap();
    assert.equal(await mobile.locator('#press-count').innerText(),'1');
    await mobile.locator('#haptics').tap();
    assert.equal(await mobile.locator('#haptics').getAttribute('aria-pressed'),'false');
    await mobile.reload();
    await settled(mobile);
    await mobile.locator('#sound').tap();
    assert.equal(await mobile.locator('#sound').getAttribute('aria-pressed'),'true');
    assert.equal(await mobile.locator('#haptics').getAttribute('aria-pressed'),'false');
    await mobile.touchscreen.tap(finger.x,finger.y);
    assert.equal(await mobile.locator('#press-count').innerText(),'1');
    assert.deepEqual(await mobile.evaluate(() => motorCalls),[]);
    await mobile.locator('#play-menu').tap();
    await mobile.locator('[data-id="matcha"]').tap();
    await settled(mobile);
    assert.equal(await mobile.locator('#integrity').innerText(),'100%');
    assert.equal(await mobile.locator('#toy-name').innerText(),'茶伞雨蛙');
    await mobile.close();

    const fresh = await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true});
    observe(fresh,errors,network);
    await fresh.addInitScript(() => {
      let activated = false;
      window.felt = [];
      window.clips = [];
      window.addEventListener('pointerup', e => { if (e.isTrusted) activated = true; }, {capture:true});
      Object.defineProperty(navigator, 'vibrate', {value: p => {
        if (!activated) return false;
        if (p) felt.push(p);
        return true;
      }});
      const makeSource = AudioContext.prototype.createBufferSource;
      AudioContext.prototype.createBufferSource = function() {
        const node = makeSource.call(this);
        const start = node.start.bind(node);
        node.start = (...args) => { clips.push(Math.round(node.buffer.duration * 1000)); start(...args); };
        return node;
      };
    });
    await fresh.goto(pageUrl);
    await settled(fresh);
    const finger2 = await centre(fresh);
    const input = await fresh.context().newCDPSession(fresh);
    const send = (type, touchPoints) => input.send('Input.dispatchTouchEvent',{type,touchPoints});
    const primary = {...finger2, id:1};
    await send('touchStart',[primary]);
    await fresh.waitForFunction(() => parseInt(document.getElementById('integrity').textContent) < 100);
    await send('touchEnd',[]);
    assert.ok(await fresh.evaluate(() => felt.length === 1 && Array.isArray(felt[0])),'first cold squeeze settles one motor response on unlock');
    await fresh.locator('#play-menu').tap();
    await fresh.locator('#reset').tap();
    await settled(fresh);
    const stageBox = await fresh.locator('#toy-canvas').boundingBox();
    const outside = {id:1,x:stageBox.x+6,y:stageBox.y+stageBox.height*.48};
    await send('touchStart',[primary]);
    await send('touchMove',[outside]);
    await fresh.waitForTimeout(850);
    await send('touchEnd',[]);
    assert.equal(await fresh.locator('#integrity').innerText(),'100%');
    assert.equal(await fresh.locator('#stage-status-text').innerText(),'外壳完好');

    await send('touchStart',[primary]);
    // Contact on the surrounding wood must not terminate a held press on the toy.
    const second = {id:2, x:primary.x, y:stageBox.y-8};
    await send('touchStart',[primary,second]);
    await fresh.waitForFunction(() => parseInt(document.getElementById('integrity').textContent) < 95);
    await send('touchCancel',[]);
    assert.equal(await fresh.evaluate(() => document.body.classList.contains('interacting')),false);
    const afterCancel = await fresh.locator('#integrity').innerText();
    await fresh.waitForTimeout(600);
    assert.equal(await fresh.locator('#integrity').innerText(),afterCancel);
    await fresh.locator('#play-menu').tap();
    await fresh.locator('#reset').tap();
    await settled(fresh);
    await send('touchStart',[primary]);
    await fresh.waitForTimeout(2700);
    await send('touchEnd',[]);
    await fresh.waitForTimeout(450);
    await send('touchStart',[primary]);
    await fresh.waitForFunction(() => document.getElementById('stage-status-text').textContent === '正在揉软芯');
    const rubs = () => fresh.evaluate(() => clips.filter(ms => ms === 128).length);
    const base = await rubs();
    await fresh.waitForTimeout(450);
    assert.equal(await rubs(),base,'stationary soft pressure stays still');
    for (const dx of [-15,-28,-10,10,27,6,-15]) {
      await send('touchMove',[{...primary,x:primary.x+dx}]);
      await fresh.waitForTimeout(125);
    }
    await send('touchEnd',[]);
    assert.ok((await rubs()) > base,'an actual finger stroke starts a Web Audio rub');
    // Switching toys is also a recovery action after the GPU context is lost.
    await fresh.evaluate(() => {
      const canvas = document.querySelector('#toy-canvas');
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      window.contextLoss = gl.getExtension('WEBGL_lose_context');
      contextLoss.loseContext();
    });
    await fresh.locator('#retry').waitFor({state:'visible'});
    assert.equal(await fresh.locator('#retry').evaluate(button => button.closest('[inert]')), null);
    await fresh.evaluate(()=>new Promise(resolve => {
      const canvas = document.querySelector('#toy-canvas');
      canvas.addEventListener('webglcontextrestored',resolve,{once:true});
      contextLoss.restoreContext();
    }));
    await fresh.locator('[data-id="custard"]').tap();
    await settled(fresh);
    await fresh.touchscreen.tap(finger2.x,finger2.y);
    assert.equal(await fresh.locator('#press-count').innerText(),'1');
    assert.equal(await fresh.locator('#toy-name').innerText(),'烤糖水豚');
    assert.deepEqual(network, [], 'standalone file attempted HTTP requests');
    assert.deepEqual(errors, [], 'browser errors');
  } finally { await browser.close(); }
});
