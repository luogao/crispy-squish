import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {readFile, readdir, mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import utils from 'playwright-core/lib/utilsBundle';
import {hudLayout} from '../src/wechat/hud.js';

const build = process.env.SQUISH_WECHAT_BUILD || fileURLToPath(new URL('../dist/wechatgame/',import.meta.url));
const worker = new URL('./wechat-host.worker.js',import.meta.url);
const viewport = {width:390, height:760};
const info = {windowWidth:390,windowHeight:760,safeArea:{left:0,right:390,top:24,bottom:740}};
const boxes = hudLayout(info, {bottom:60}, 'dessert', true);
const fruits = hudLayout(info, {bottom:60}, 'fruit').cards;
// Compare the toy around the camera target; captions and the shelf have their
// own regions and disappear when play starts.
const area = {x:94,y:Math.round((boxes.playArea.top+boxes.playArea.bottom)/2)-97,width:200,height:194};

function changed(old, current) {
  let count = 0;
  for (let i=0; i<old.length; i+=4) {
    if (Math.max(...[0,1,2].map(c => Math.abs(old[i+c] - current[i+c]))) > 8) count++;
  }
  return count;
}

test('微信发布包在无 DOM 宿主启动，六个分包可玩、可翻转换壳，切后台会中止按压', {timeout:75_000}, async t => {
  const modules = {};
  for (const file of await readdir(build)) if (file.endsWith('.js')) modules[file] = await readFile(join(build,file),'utf8');
  const fileTypes = {js:'text/javascript', png:'image/png', jpg:'image/jpeg', webp:'image/webp'};
  const server = createServer(async (req,res) => {
    try {
      if (req.url === '/') {
        res.setHeader('Content-Type','text/html');
        res.end('<meta charset=utf-8><link rel="icon" href="data:,"><style>*{margin:0}</style><canvas width=390 height=760></canvas>');
      } else if (req.url === '/host.js') {
        res.setHeader('Content-Type','text/javascript');
        res.end(await readFile(worker));
      } else {
        const path = req.url.slice(1);
        if (!/^[a-zA-Z0-9_./-]+$/.test(path) || path.includes('..')) throw Error('Invalid path');
        res.setHeader('Content-Type',fileTypes[path.split('.').pop()] || 'application/octet-stream');
        res.end(await readFile(join(build,path)));
      }
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const browser = await chromium.launch({channel:'chromium',headless:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport});
  page.on('console', msg => { if (msg.type() === 'error') t.diagnostic(msg.text().slice(0,700)); });
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  await page.evaluate(modules => {
    window.events = [];
    window.host = new Worker('host.js');
    host.onerror = ev => events.push({type:'fault',value:ev.message});
    host.onmessage = ev => events.push(ev.data);
    const surface = document.querySelector('canvas').transferControlToOffscreen();
    host.postMessage({surface, modules, base:location.href, stored:{'squish-club-learned-hold':'yes'}},[surface]);
  },modules);
  async function waitFor(type,value) {
    const result = await page.waitForFunction(([type,value]) => {
      return events.find(e => ['fault','modal','imageFailure'].includes(e.type) || (e.type === 'hud' && e.value === '加载失败')) ||
        events.find(e => e.type === type && e.value === value);
    },[type,value],{timeout:15_000}).catch(async e => {
      throw Error(e.message + ' · ' + JSON.stringify(await page.evaluate(() => events.slice(-8))));
    });
    assert.deepEqual(await result.jsonValue(),{type,value});
  }
  const emit = (event,...points) => page.evaluate(data => host.postMessage(data),{event,points});
  const position = id => {
    const {x,y,w,h} = [...boxes.bar,...boxes.cards,...boxes.collections,...boxes.coatings,...fruits,boxes.menuToggle,boxes.soundToggle,boxes.shareToggle].find(b=>b.id===id);
    return [x+w/2,y+h/2];
  };
  const tap = async id => {
    await emit('TouchStart',position(id)); await emit('TouchEnd',position(id));
  };
  const menuState = label => page.waitForFunction(target =>
    events.filter(e=>e.type==='hud' && ['逛货架','收起货架'].includes(e.value)).at(-1)?.value === target,
  label,{timeout:3000});
  const toggleMenu = () => tap(boxes.menuToggle.id);
  const capture = async name => {
    if (process.env.SQUISH_SCREENSHOTS) {
      await mkdir(process.env.SQUISH_SCREENSHOTS,{recursive:true});
      await page.screenshot({path:join(process.env.SQUISH_SCREENSHOTS,'wechat-'+name+'.png')});
    }
    return utils.PNG.sync.read(await page.screenshot({clip:area})).data;
  };
  await waitFor('hud','脆壳 100%');
  await waitFor('hud','收起货架');
  for (const path of ['art/milk-paw.png','art/milkbar-portrait.jpg','art/shell-swatches.jpg','art/sticker-speaker.png','art/sticker-share.png','art/sticker-tag.png','art/zakkashelf.png','toys/berry/image-0.jpg','toys/berry/image-1.jpg']) await waitFor('image',path);
  await page.waitForTimeout(250);
  const fresh = await capture('fresh');
  // A flat background cannot satisfy this check even if the 2D HUD did draw.
  const palette = new Set();
  for (let i=0; i<fresh.length; i+=16) palette.add((fresh[i]>>3)*1024 + (fresh[i+1]>>3)*32 + (fresh[i+2]>>3));
  assert.ok(palette.size>45, '模型区域应有立体颜色层次');
  const tray = {x:Math.floor(boxes.tray.x),y:Math.floor(boxes.bar[0].y),width:Math.floor(boxes.tray.w),height:Math.floor(boxes.tray.y+boxes.tray.h-boxes.bar[0].y)};
  const trayPixels = async () => utils.PNG.sync.read(await page.screenshot({clip:tray})).data;
  const raised = await trayPixels();
  await emit('TouchStart',position('turn'));
  await page.waitForTimeout(160);
  await capture('pressed-control');
  assert.ok(changed(raised,await trayPixels())>100, '触摸控件应显示按下状态');
  await emit('TouchCancel',position('turn'));
  await page.waitForTimeout(160);
  assert.ok(changed(raised,await trayPixels())<50,'取消手势后应恢复控件外观');
  // The two top stickers stay exactly where they are while the shelf folds away.
  const header = {x:Math.floor(boxes.soundToggle.x), y:Math.floor(boxes.soundToggle.y),
    width:Math.ceil(boxes.shareToggle.x + boxes.shareToggle.w - boxes.soundToggle.x),
    height:Math.ceil(Math.max(boxes.shareToggle.h, boxes.soundToggle.h))};
  const headerPixels = async () => utils.PNG.sync.read(await page.screenshot({clip:header})).data;
  const headerShown = await headerPixels();
  const {gaugeTrack} = boxes;
  const outside = [gaugeTrack.x + gaugeTrack.w / 2,gaugeTrack.y + gaugeTrack.h / 2,8];
  const card = [...position('matcha'),11];
  await emit('TouchStart',outside,card);
  await page.waitForTimeout(180);
  const hiddenTray = await trayPixels();
  assert.ok(changed(raised,hiddenTray)>raised.length/16,'在左侧进度条上按下也会进入舞台并收起货架');
  assert.ok(changed(headerShown,await headerPixels())<50,'声音和分享贴纸在货架收起后仍然可用');
  assert.ok(changed(fresh,await capture('two-fingers'))<60,'隐藏前后玩具取景应保持不动');
  await emit('TouchCancel',outside);
  await page.waitForTimeout(120);
  assert.ok(changed(hiddenTray,await trayPixels())<50,'第二指还在托盘位置，控件应保持隐藏');
  await emit('TouchEnd',card);
  await page.waitForTimeout(150);
  await menuState('逛货架');
  assert.ok(changed(hiddenTray,await trayPixels())<50,'最后一指离开后，托盘仍应收起');
  await toggleMenu(); await menuState('收起货架'); await page.waitForTimeout(120);
  assert.ok(changed(raised,await trayPixels())<50,'主动打开菜单应恢复原托盘及选款');
  await toggleMenu(); await menuState('逛货架');
  await toggleMenu(); await menuState('收起货架');
  const point = [195,(boxes.playArea.top + boxes.playArea.bottom) / 2];
  await emit('TouchStart',point);
  await waitFor('pulse','light');
  await waitFor('clip','audio/berry-tap-0.wav');
  await page.waitForFunction(() => events.some(e=>e.type === 'clip' && /berry-crack-[12]\.wav/.test(e.value)));
  await emit('Hide');
  await page.waitForTimeout(900);
  await emit('Show'); await page.waitForTimeout(180);
  await menuState('逛货架');
  assert.ok(changed(hiddenTray,await trayPixels())<50,'回到前台不会展开托盘');
  await toggleMenu(); await menuState('收起货架');
  await waitFor('hud','已捏 1 次');
  await page.waitForFunction(() => events.some(e=> e.type==='hud' && /^脆壳 (?!100)\d+%$/.test(e.value)));
  const lastState = () => page.evaluate(()=>events.filter(e=>e.type==='hud' && /^脆壳 \d/.test(e.value)).at(-1).value);
  const integrity = await lastState();
  await page.waitForTimeout(650);
  assert.equal(await lastState(),integrity);
  const dent = await capture('dent');
  assert.ok(changed(fresh,dent)>500);
  await tap('turn'); await page.waitForTimeout(800);
  assert.ok(changed(dent,await capture('back'))>500);
  await tap('reset'); await page.waitForTimeout(350);
  assert.equal(await lastState(),'脆壳 100%');
  assert.ok(changed(fresh,await capture('reset'))<60);
  for (const id of ['custard','matcha','mandarin','peach','strawberry']) {
    if (id === 'mandarin') await tap('fruit');
    assert.deepEqual(await page.evaluate(()=>events.filter(e=>['fault','modal','imageFailure'].includes(e.type))),[]);
    await page.evaluate(()=>{ events.length=0; });
    await tap(id); await waitFor('hud','脆壳 100%');
    await waitFor('subpackage',id);
    for (const i of [0,1]) await waitFor('image',`toys/${id}/image-${i}.jpg`);
    await page.waitForTimeout(250);
    assert.ok(changed(fresh,await capture(id))>1500);
    if (id === 'peach' || id === 'mandarin') {
      for (const coating of ['sugar', 'chocolate']) {
        await tap(coating);
        await waitFor('image','art/'+id+'-'+coating+'.jpg');
      }
    }
    await emit('TouchStart',point); await emit('TouchEnd',point); await menuState('逛货架');
    await toggleMenu(); await waitFor('hud','已捏 1 次');
    assert.deepEqual(await page.evaluate(()=> events.filter(e=>['fault','modal','imageFailure'].includes(e.type))),[]);
  }
  const fingers = halfWidth => [[point[0]-halfWidth,point[1],12],[point[0]+halfWidth,point[1],9]];
  const readGauge = async () => utils.PNG.sync.read(await page.screenshot({clip:{
    x:Math.ceil(gaugeTrack.x), y:Math.ceil(gaugeTrack.y),
    width:Math.max(1,Math.floor(gaugeTrack.w)-1), height:Math.floor(gaugeTrack.h)-1
  }}));
  const emptyGauge = await readGauge();
  await emit('TouchStart',...fingers(36));
  await emit('TouchMove',...fingers(14));
  if (process.env.SQUISH_SCREENSHOTS) {
    await page.waitForFunction(() => events.some(e => e.type === 'clip' && e.value.startsWith('audio/strawberry-crack-')));
    await capture('fruit-pinch');
  }
  await emit('TouchEnd',...fingers(14)); await menuState('逛货架');
  await page.waitForTimeout(1100);
  const closedSurface = await capture('fruit-menu-closed');
  await toggleMenu(); await menuState('收起货架');
  await waitFor('hud','已捏 2 次');
  await page.waitForFunction(() => events.some(e=>e.type==='hud' && /^脆壳 (?!100)\d+%$/.test(e.value)));
  await page.waitForTimeout(1100);
  const remaining = await lastState();
  const filledGauge = await readGauge();
  const fraction = 1 - parseInt(remaining.match(/\d+/)[0],10)/100;
  assert.ok(fraction > 0 && fraction < 1);
  const sampleRow = at => 4 * emptyGauge.width * Math.floor(emptyGauge.height * at);
  const litRow = sampleRow(1-fraction/2), unlitRow = sampleRow((1-fraction)/2);
  const rowChanged = offset => changed(emptyGauge.data.subarray(offset,offset+4*emptyGauge.width),
    filledGauge.data.subarray(offset,offset+4*filledGauge.width));
  assert.ok(rowChanged(litRow)>0,'剥壳后刻度条的下端应被填充');
  assert.equal(rowChanged(unlitRow),0,'当前进度上方的刻度保持空白');
  const original = await capture('fruit-original');
  assert.ok(changed(closedSurface,original)<80,'打开菜单应保留模型的取景、裂口与指印');
  for (const id of ['sugar','chocolate','default']) {
    await tap(id);
    if (id !== 'default') await waitFor('image','art/strawberry-'+id+'.jpg');
    await page.waitForTimeout(260);
    const difference = changed(original,await capture('fruit-'+id));
    if (id === 'default') assert.ok(difference < 80,'restoring the skin preserves the same visible dent and missing pieces: '+difference);
    else assert.ok(difference > 1500,id+' must change the remaining shell in the model region: '+difference);
    assert.equal(await lastState(),remaining);
    assert.equal(await page.evaluate(()=>events.filter(e=>e.type==='hud' && e.value.startsWith('已捏 ')).at(-1).value),'已捏 2 次');
  }
  await tap('share');
  const shareCard = await (await page.waitForFunction(()=>events.find(e=>e.type==='shareCard')?.value)).jsonValue();
  assert.match(shareCard.title,/红草莓/);
  assert.equal(shareCard.query,'toy=strawberry');
  assert.equal(shareCard.imageUrl,'thumbs/strawberry.png');
  await emit('ShareAppMessage');
  const menuCard = await (await page.waitForFunction(()=>events.find(e=>e.type==='menuCard')?.value)).jsonValue();
  assert.deepEqual(menuCard,shareCard,'微信菜单和顶部信封发送同一款玩具');
  await page.evaluate(()=>{ events.length=0; });
  await emit('Hide'); await emit('Show');
  await menuState('收起货架');
  await waitFor('hud',remaining);
  await waitFor('hud','已捏 2 次');
  await tap('dessert'); await tap('custard');
  await waitFor('hud','烤糖水豚 · 焦奶软芯');
  await waitFor('hud','脆壳 100%');
  await emit('Hide');
  await page.evaluate(()=>{ events.length=0; });
  await page.evaluate(query=>host.postMessage({event:'Show',query}),Object.fromEntries(new URLSearchParams(shareCard.query)));
  await waitFor('hud','红草莓 · 莓红果肉');
  await waitFor('hud','脆壳 100%');
  await emit('Hide');
  await emit('LoseContext');
  await emit('Show');
  await page.waitForFunction(()=>events.some(e=>e.type==='modal' || e.type==='fault'),null,{timeout:5_000});
  assert.deepEqual(await page.evaluate(()=>events.filter(e=>e.type==='fault')),[]);
  await emit('RestoreContext');
  await page.waitForTimeout(500);
  await page.evaluate(()=>{ events.length=0; });
  await emit('ConfirmModal');
  await waitFor('hud','脆壳 100%');
  await emit('TouchStart',point); await emit('TouchEnd',point); await menuState('逛货架');
  await toggleMenu(); await waitFor('hud','已捏 1 次');
  assert.ok(changed(fresh,await capture('restored'))>1500);
  await page.evaluate(()=>host.terminate());
});
