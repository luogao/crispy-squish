import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {hudLayout} from '../src/wechat/hud.js';

test('单文件沉浸试玩版可在居中桌面画布和手机上捏压、触摸换款', {timeout:75_000}, async () => {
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
        window.ink = new Set(); window.currentInk = new Set(); window.clips = 0; window.pulses = [];
        const drawn = new WeakMap();
        for (const ctx of [CanvasRenderingContext2D,globalThis.OffscreenCanvasRenderingContext2D].filter(Boolean)) {
          const clear = ctx.prototype.clearRect;
          ctx.prototype.clearRect = function(...args) {
            drawn.get(this.canvas)?.clear();
            return clear.apply(this,args);
          };
          const draw = ctx.prototype.fillText;
          ctx.prototype.fillText = function(label,...args) {
            if (!drawn.has(this.canvas)) drawn.set(this.canvas,new Set());
            drawn.get(this.canvas).add(label);
            if (label === '声音开' || label === '声音关') window.currentInk = drawn.get(this.canvas);
            ink.add(label);
            if (/^脆壳 \d|正在拆盒|加载失败/.test(label)) window.lastStatus = label;
            if (/正在换壳|外壳加载失败|拖空白翻转/.test(label)) window.lastHint = label;
            return draw.call(this,label,...args);
          };
        }
        window.mediaStarts = [];
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function(...args) {
          mediaStarts.push({loop:this.loop});
          return play.apply(this,args);
        };
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function(...args) { clips++; return start.apply(this,args); };
        Object.defineProperty(navigator,'vibrate',{value:ms=>{ pulses.push(ms); return true; }});
      });
      await page.goto(new URL('../dist/mini-play.html',import.meta.url).href);
      await page.waitForFunction(()=>ink.has('脆壳 100%'));
      await page.waitForFunction(()=>currentInk.has('点一下捏捏'));
      assert.equal(await page.evaluate(()=>document.getElementById('audio/music-box.wav') === null),true);
      if (mobile) {
        await page.setViewportSize({width:320,height:568});
        await page.waitForFunction(()=>document.getElementById('game-canvas').width===320 && currentInk.has('收起货架'));
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
        if (process.env.SQUISH_SCREENSHOTS) {
          await mkdir(process.env.SQUISH_SCREENSHOTS,{recursive:true});
          await page.screenshot({path:join(process.env.SQUISH_SCREENSHOTS,'game-320.png')});
        }
        await page.setViewportSize({width:390,height:760});
        await page.waitForFunction(()=>document.getElementById('game-canvas').width===390 && currentInk.has('收起货架'));
      }
      const b = await page.locator('#game-canvas').boundingBox();
      assert.ok(b.width>=319 && b.height>b.width);
      if (!mobile) assert.ok(b.x>50,'desk layout must test a nonzero left offset');
      const touch = mobile ? await page.context().newCDPSession(page) : null;
      const down = async (x,y) => {
        if (touch) await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:1,x,y}]});
        else { await page.mouse.move(x,y); await page.mouse.down(); }
      };
      const up = () => touch ? touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}) : page.mouse.up();
      const viewport = {windowWidth:b.width,windowHeight:b.height};
      const {playArea,menuToggle} = hudLayout(viewport,undefined,'fruit',true);
      const tapMenu = async () => {
        await down(b.x + menuToggle.x + menuToggle.w/2, b.y + menuToggle.y + menuToggle.h/2);
        await up();
      };
      const collapsed = () => page.waitForFunction(()=>currentInk.has('逛货架') && !currentInk.has('翻面') && !currentInk.has('原壳'),null,{timeout:3500});
      const middle = [b.x+b.width/2, b.y+(playArea.top+playArea.bottom)/2];
      const shot = async name => {
        if (!mobile || !process.env.SQUISH_SCREENSHOTS) return;
        await mkdir(process.env.SQUISH_SCREENSHOTS, {recursive:true});
        await page.locator('#game-canvas').screenshot({path:join(process.env.SQUISH_SCREENSHOTS,'game-'+name+'.png')});
      };
      await shot('first');
      await down(b.x+10,middle[1]); await up(); await collapsed();
      assert.ok(await page.evaluate(()=>currentInk.has('点一下捏捏')), '桌面空白处不结束第一步');
      await down(...middle); await up();
      assert.ok(await page.evaluate(()=>!currentInk.has('点一下捏捏') && !Array.from(currentInk).some(x=>x.includes('按住'))));
      await page.waitForFunction(()=>Array.from(currentInk).some(x=>x.includes('按住')),null,{timeout:2400});
      await shot('hold');
      await down(...middle);
      await page.waitForFunction(()=>localStorage.getItem('squish-club-learned-hold')==='yes',null,{timeout:3000});
      if (mobile && process.env.SQUISH_SCREENSHOTS) {
        await page.waitForTimeout(650);
        await shot('peeling');
      }
      await up(); await collapsed();
      await tapMenu();
      await page.waitForFunction(()=>Array.from(currentInk).some(x=>/^脆壳 (?!100)\d+%$/.test(x)));
      assert.ok(await page.evaluate(()=>clips>0),'preview plays a native Web Audio source');
      assert.deepEqual(await page.evaluate(()=>mediaStarts),[], '进场、浏览和首次捏压不启动背景配乐');
      if (mobile) assert.ok(await page.evaluate(()=>pulses.some(Boolean)));
      const dessert = hudLayout(viewport,undefined,'fruit',true).collections.find(item=>item.id==='dessert');
      await down(b.x+dessert.x+dessert.w/2,b.y+dessert.y+dessert.h/2); await up();
      const box = hudLayout({windowWidth:b.width,windowHeight:b.height}).cards[2];
      const x = b.x+box.x+box.w/2, y=b.y+box.y+box.h/2;
      await page.evaluate(()=>ink.clear()); await down(x,y); await up();
      await page.waitForFunction(()=>ink.has('脆壳 100%') && Array.from(ink).some(x=>x.startsWith('茶伞雨蛙 ·')));
      assert.ok(await page.evaluate(()=>!ink.has('点一下捏捏')), '换款后不重播新手引导');
      if (mobile) {
        const options = hudLayout(viewport,undefined,'fruit',true);
        async function tap(options, id) {
          const item = options.find(option => option.id === id);
          await down(b.x+item.x+item.w/2,b.y+item.y+item.h/2); await up();
        }
        await tap(options.collections,'fruit');
        await page.evaluate(()=>ink.clear());
        await tap(options.cards,'peach');
        await page.waitForFunction(()=>ink.has('奶桃软糖 · 白桃果肉') && lastStatus === '脆壳 100%' && lastHint.includes('拖空白翻转'));
        const contacts = halfWidth => [-1,1].map((side,i) => ({id:i+1,x:middle[0]+side*halfWidth,y:middle[1]}));
        await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:contacts(36)});
        await collapsed();
        await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:contacts(14)});
        await up();
        await collapsed();
        await tapMenu();
        await page.waitForFunction(()=>currentInk.has('已捏 1 次') && /^脆壳 (?!100)\d+%$/.test(lastStatus));
        // A missing embedded resource should settle, leaving the same coating available for retry.
        await page.evaluate(()=>{ document.getElementById('art/peach-sugar.jpg').id='missing-sugar'; });
        await tap(options.coatings,'sugar');
        await page.waitForFunction(()=>lastHint.includes('外壳加载失败'),null,{timeout:3500});
        await page.evaluate(()=>{
          document.getElementById('missing-sugar').id='art/peach-sugar.jpg';
          ink.clear();
        });
        await tap(options.coatings,'sugar');
        await page.waitForFunction(()=>ink.has('正在换壳…') && lastHint.includes('拖空白翻转'));
        await tap([options.shareToggle],'share');
        const card=page.locator('#preview-share');
        await card.waitFor(); assert.match(await card.locator('h2').innerText(),/冰糖壳.*奶桃软糖/);
        await card.getByRole('button',{name:'接着捏'}).click();
        assert.ok(await page.evaluate(()=>currentInk.has('已捏 1 次')), '关卡片后保留玩具');
        await tap([options.shareToggle],'share');
        await card.getByRole('button',{name:'以好友身份打开'}).click();
        await page.waitForFunction(()=>location.hash.includes('toy=peach&coating=sugar') && currentInk.has('已捏 0 次') && ink.has('正在换壳…'));
        await page.reload();
        await page.waitForFunction(()=>currentInk.has('脆壳 100%'));
        assert.ok(await page.evaluate(()=>!ink.has('点一下捏捏')), '重进已完成引导的小游戏不再提示长按');
      }
      assert.deepEqual(external,[],'offline preview must not fetch from HTTP');
      assert.deepEqual(faults,[]);
      await page.close();
    }
  } finally { await browser.close(); }
});
