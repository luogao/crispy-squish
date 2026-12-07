import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {readFile, readdir, mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import utils from 'playwright-core/lib/utilsBundle';
import {hudLayout} from '../src/wechat/hud.js';

const build = fileURLToPath(new URL('../dist/wechatgame/',import.meta.url));
const worker = new URL('./wechat-host.worker.js',import.meta.url);
const viewport = {width:390, height:760};
const boxes = hudLayout({windowWidth:390,windowHeight:760,safeArea:{left:0,right:390,top:24,bottom:740}}, {bottom:60});
const area = {x:94,y:254,width:200,height:240};

function changed(old, current) {
  let count = 0;
  for (let i=0; i<old.length; i+=4) {
    if (Math.max(...[0,1,2].map(c => Math.abs(old[i+c] - current[i+c]))) > 8) count++;
  }
  return count;
}

test('微信发布包在无 DOM 宿主启动，三个分包可玩、可翻转，切后台会中止按压', {timeout:75_000}, async t => {
  const modules = {};
  for (const file of await readdir(build)) if (file.endsWith('.js')) modules[file] = await readFile(join(build,file),'utf8');
  const fileTypes = {js:'text/javascript', png:'image/png', webp:'image/webp'};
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
    host.postMessage({surface, modules, base:location.href},[surface]);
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
  const emit = (event,point) => page.evaluate(({event,point}) => host.postMessage({event,point}),{event,point});
  const position = id => {
    const {x,y,w,h} = [...boxes.bar,...boxes.cards].find(b=>b.id===id);
    return [x+w/2,y+h/2];
  };
  const tap = async id => {
    await emit('TouchStart',position(id)); await emit('TouchEnd',position(id));
  };
  const capture = async name => {
    if (process.env.SQUISH_SCREENSHOTS) {
      await mkdir(process.env.SQUISH_SCREENSHOTS,{recursive:true});
      await page.screenshot({path:join(process.env.SQUISH_SCREENSHOTS,'wechat-'+name+'.png')});
    }
    return utils.PNG.sync.read(await page.screenshot({clip:area})).data;
  };
  await waitFor('hud','脆壳 100%');
  await page.waitForTimeout(250);
  const fresh = await capture('fresh');
  // A flat background cannot satisfy this check even if the 2D HUD did draw.
  const palette = new Set();
  for (let i=0; i<fresh.length; i+=16) palette.add((fresh[i]>>3)*1024 + (fresh[i+1]>>3)*32 + (fresh[i+2]>>3));
  assert.ok(palette.size>45, '模型区域应有立体颜色层次');
  const tray = {x:Math.floor(boxes.tray.x),y:Math.floor(boxes.tray.y),width:Math.floor(boxes.tray.w),height:Math.floor(boxes.tray.h)};
  const trayPixels = async () => utils.PNG.sync.read(await page.screenshot({clip:tray})).data;
  const raised = await trayPixels();
  await emit('TouchStart',position('turn'));
  await page.waitForTimeout(160);
  await capture('pressed-control');
  assert.ok(changed(raised,await trayPixels())>100, '按钮接触时应下沉');
  await emit('TouchCancel',position('turn'));
  await page.waitForTimeout(160);
  assert.ok(changed(raised,await trayPixels())<50,'取消手势后按钮应抬起');
  const point = [195,404];
  await emit('TouchStart',point);
  await waitFor('hud','已捏 1 次');
  await waitFor('pulse','light');
  await waitFor('clip','audio/berry-tap-0.wav');
  await page.waitForFunction(() => events.some(e=> e.type==='hud' && /^脆壳 (?!100)\d+%$/.test(e.value)));
  await emit('Hide');
  await page.waitForTimeout(250);
  const lastState = () => page.evaluate(()=>events.filter(e=>e.type==='hud' && /^脆壳 \d/.test(e.value)).at(-1).value);
  const integrity = await lastState();
  await page.waitForTimeout(900);
  await emit('Show'); await page.waitForTimeout(650);
  assert.equal(await lastState(),integrity);
  const dent = await capture('dent');
  assert.ok(changed(fresh,dent)>500);
  await tap('turn'); await page.waitForTimeout(800);
  assert.ok(changed(dent,await capture('back'))>500);
  await tap('reset'); await page.waitForTimeout(350);
  assert.equal(await lastState(),'脆壳 100%');
  assert.ok(changed(fresh,await capture('reset'))<60);
  for (const id of ['custard','matcha']) {
    assert.deepEqual(await page.evaluate(()=>events.filter(e=>['fault','modal','imageFailure'].includes(e.type))),[]);
    await page.evaluate(()=>{ events.length=0; });
    await tap(id); await waitFor('hud','脆壳 100%');
    if (id==='custard') await waitFor('image','toys/custard/image-0.png');
    await page.waitForTimeout(250);
    assert.ok(changed(fresh,await capture(id))>1500);
    await emit('TouchStart',point); await waitFor('hud','已捏 1 次'); await emit('TouchEnd',point);
    assert.deepEqual(await page.evaluate(()=> events.filter(e=>['fault','modal','imageFailure'].includes(e.type))),[]);
  }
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
  await emit('TouchStart',point); await waitFor('hud','已捏 1 次'); await emit('TouchEnd',point);
  assert.ok(changed(fresh,await capture('restored'))>1500);
  await page.evaluate(()=>host.terminate());
});
