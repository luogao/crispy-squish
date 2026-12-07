import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {hudLayout} from '../src/wechat/hud.js';

test('单文件沉浸试玩版可在居中桌面画布和手机上捏压、触摸换款', {timeout:35_000}, async () => {
  const browser = await chromium.launch({channel:'chromium',headless:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
  try {
    for (const mobile of [false,true]) {
      const page = await browser.newPage({
        viewport:mobile ? {width:390,height:760} : {width:1080,height:810}, hasTouch:mobile, isMobile:mobile
      });
      const faults = [], external = [];
      page.on('pageerror',error=>faults.push(error.message));
      page.on('request',req=>{ if (/^https?:/.test(req.url())) external.push(req.url()); });
      await page.addInitScript(() => {
        window.ink = new Set(); window.clips = 0; window.pulses = [];
        for (const ctx of [CanvasRenderingContext2D,globalThis.OffscreenCanvasRenderingContext2D].filter(Boolean)) {
          const draw = ctx.prototype.fillText;
          ctx.prototype.fillText = function(label,...args) { ink.add(label); return draw.call(this,label,...args); };
        }
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function(...args) { clips++; return start.apply(this,args); };
        Object.defineProperty(navigator,'vibrate',{value:ms=>{ pulses.push(ms); return true; }});
      });
      await page.goto(new URL('../dist/mini-play.html',import.meta.url).href);
      await page.waitForFunction(()=>ink.has('脆壳 100%'));
      const b = await page.locator('#game-canvas').boundingBox();
      assert.ok(b.width>=319 && b.height>b.width);
      if (!mobile) assert.ok(b.x>50,'desk layout must test a nonzero left offset');
      const touch = mobile ? await page.context().newCDPSession(page) : null;
      const down = async (x,y) => {
        if (touch) await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:1,x,y}]});
        else { await page.mouse.move(x,y); await page.mouse.down(); }
      };
      const up = () => touch ? touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}) : page.mouse.up();
      await down(b.x+b.width/2,b.y+b.height*.54);
      await page.waitForFunction(()=>Array.from(ink).some(x=>/^脆壳 (?!100)\d+%$/.test(x)));
      await up();
      assert.ok(await page.evaluate(()=>clips>0),'preview plays a native Web Audio source');
      if (mobile) assert.ok(await page.evaluate(()=>pulses.some(Boolean)));
      const box = hudLayout({windowWidth:b.width,windowHeight:b.height}).cards[2];
      const x = b.x+box.x+box.w/2, y=b.y+box.y+box.h/2;
      await page.evaluate(()=>ink.clear()); await down(x,y); await up();
      await page.waitForFunction(()=>ink.has('脆壳 100%') && Array.from(ink).some(x=>x.startsWith('抹茶团子猫 ·')));
      assert.deepEqual(external,[],'offline preview must not fetch from HTTP');
      assert.deepEqual(faults,[]);
      await page.close();
    }
  } finally { await browser.close(); }
});
