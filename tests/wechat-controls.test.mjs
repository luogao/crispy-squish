import test from 'node:test';
import assert from 'node:assert/strict';
import {createWechatGame} from '../src/wechat/controller.js';
import {hudLayout} from '../src/wechat/hud.js';
import {createWechatFeedback} from '../src/wechat/feedback.js';

const info = {windowWidth: 375, windowHeight: 812, pixelRatio: 3, safeArea: {top: 44, bottom: 778}};
const menu = {bottom: 82};
function mockWx() {
  const listeners = new Map(), storage = new Map(), vibration = [], clips = [], modals = [];
  const noop = () => {};
  const ctx = new Proxy({createLinearGradient:() => ({addColorStop:noop})}, {get: (obj, k) => obj[k] || noop});
  const wx = {createOffscreenCanvas: () => ({getContext: () => ctx}),
    getMenuButtonBoundingClientRect: () => menu, getStorageSync: k => storage.get(k),
    setStorageSync: (k, v) => storage.set(k, v), vibrateShort: v => vibration.push(v.type),
    showModal: opts => modals.push(opts), createInnerAudioContext() {
      const clip = {onEnded(fn) { this.end = fn; }, onError: noop, stop: noop,
        destroy() { this.destroyed = true; }, play() { this.played = true; }};
      clips.push(clip);
      return clip;
    }};
  for (const n of ['TouchStart','TouchMove','TouchEnd','TouchCancel','Show','Hide','WindowResize','AudioInterruptionBegin']) {
    wx['on' + n] = f => listeners.set(n, f);
    wx['off' + n] = f => { if (listeners.get(n) === f) listeners.delete(n); };
  }
  return {wx, listeners, storage, vibration, clips, modals};
}

function mockStage(options, calls) {
  return {
    setToy(id) { calls.push(['toy',id]); options.onReady(); }, cancel() { options.onCancel(); },
    reset() { calls.push(['reset']); options.onState({broken:0,presses:0}); options.onReady(); },
    setVisible(v) { calls.push(['visible',v]); }, rotateBy(angle) { calls.push(['turn',angle]); },
    resize() { calls.push(['resize']); }, dispose() { calls.push(['dispose']); }, requestRender() {},
    pointerDown(e) { calls.push(['down',e.pointerId,e.clientX,e.clientY]); },
    pointerMove(e) { calls.push(['move',e.pointerId]); }, pointerUp(e) { calls.push(['up',e.pointerId]); },
    pointerCancel(e) { calls.push(['cancel',e.pointerId]); },
  };
}

test('WeChat touch ownership stays with the original HUD button or stage finger', async () => {
  const {wx, listeners, storage, vibration,clips} = mockWx(), calls = [];
  const host = {wx, canvas:{}, getWindowInfo: () => info};
  let opts;
  const game = createWechatGame(host, async (_, options) => { opts = options; return mockStage(options,calls); }, null);
  await game.started;
  assert.equal(game.getState().mode, 'ready');
  const layout = hudLayout(info, menu);
  const centers = Object.fromEntries([...layout.cards,...layout.bar].map(b => [b.id, [b.x + b.w / 2, b.y + b.h / 2]]));
  const send = (name, [x,y], id = 0) => listeners.get('Touch' + name)({changedTouches:[{identifier:id,clientX:x,clientY:y}]});
  const click = (xy) => { send('Start',xy); send('End',xy); };
  const middle = [187,400];
  send('Start',centers.matcha);
  assert.equal(game.getState().pressed,'matcha');
  send('Move',middle);
  assert.equal(game.getState().pressed,null);
  send('End',centers.matcha);
  assert.equal(game.getState().toy, 'berry');
  send('Start',centers.matcha);
  send('Cancel',centers.matcha);
  assert.equal(game.getState().pressed,null);
  assert.equal(game.getState().toy,'berry');
  send('Start',middle);
  send('Start',centers.matcha,1);
  send('End',centers.matcha,1);
  send('Move',centers.matcha);
  send('End',centers.matcha);
  assert.deepEqual(calls.slice(1), [['down',0,...middle],['move',0],['up',0]]);
  click(centers.custard);
  await Promise.resolve();
  assert.equal(game.getState().toy,'custard');
  click(centers.turn);
  assert.deepEqual(calls.at(-1),['turn',Math.PI]);
  opts.onState({broken:.5, presses:2});
  assert.equal(game.getState().percent, 50);
  click(centers.reset);
  await Promise.resolve();
  assert.equal(game.getState().presses,0);
  click(centers.sound);
  opts.onSound('crack',1,0,'touch');
  assert.equal(vibration.at(-1),'heavy');
  assert.equal(clips.length,0);
  assert.equal(storage.get('squish-club-sound'),'off');
  click(centers.haptic);
  click(centers.sound);
  assert.ok(clips[0].played);
  click(centers.haptic);
  send('Start',middle,2);
  send('Cancel',middle,2);
  assert.deepEqual(calls.at(-1),['cancel',2]);
  send('Start',middle,3);
  listeners.get('Hide')();
  assert.deepEqual(calls.at(-1),['visible',false]);
  assert.ok(clips.every(c => c.destroyed));
  send('End',middle,3);
  listeners.get('Show')();
  assert.deepEqual(calls.slice(-2),[['resize'],['visible',true]]);
  listeners.get('WindowResize')();
  assert.deepEqual(calls.at(-1),['resize']);
  game.dispose();
  assert.equal(listeners.size,0);
});

test('WeChat engine creation failure can recover through the native retry dialog', async () => {
  const {wx,modals} = mockWx();
  let count = 0;
  const game = createWechatGame({wx, canvas:{}, getWindowInfo:() => info}, async (_, options) => {
    if (!count++) throw new Error('WebGL unavailable');
    return mockStage(options,[]);
  }, null);
  await game.started;
  assert.equal(game.getState().mode,'error');
  modals[0].success({confirm:true});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(game.getState().mode,'ready');
  game.dispose();
});

test('fatal texture upload shows native retry and replaces the damaged engine', async () => {
  const {wx,modals} = mockWx(), calls = [], engines = [];
  const game = createWechatGame({wx, canvas:{}, getWindowInfo:() => info}, async (_, options) => {
    engines.push(options);
    return mockStage(options,calls);
  }, null);
  await game.started;
  engines[0].onError(new TypeError('texImage2D: invalid source'), {fatal:true});
  assert.equal(modals[0].showCancel,false,'the native retry must stay available even if the canvas can no longer draw');
  assert.equal(game.getState().mode,'error');
  modals[0].success({confirm:true});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(engines.length,2);
  assert.deepEqual(calls.slice(-2),[['dispose'],['toy','berry']]);
  assert.equal(game.getState().mode,'ready');
  game.dispose();
});

test('thumbs and controls fit the safe area and meet 44px targets across small phones and notches', () => {
  for (const [w,h,top,bottom] of [[320,568,20,568],[390,760,46,729],[375,812,44,778]]) {
    const l = hudLayout({windowWidth:w,windowHeight:h,safeArea:{top,bottom}}, {bottom:top+32});
    assert.ok(l.header > top + 32);
    for (const b of [...l.bar,...l.cards]) {
      assert.ok(Math.min(b.w,b.h) >= 44 && b.y > h/2 && b.y+b.h <= bottom);
    }
  }
});

test('notched phone reserves the system menu row when WeChat omits or underreports its capsule', () => {
  const notched = {windowWidth:390, windowHeight:844, statusBarHeight:47, safeArea:{top:44,bottom:810}};
  for (const menu of [undefined, {}, {bottom:0}, {bottom:49}]) {
    assert.ok(hudLayout(notched, menu).header >= 47 + 40);
  }
  assert.ok(hudLayout(notched, {bottom:99}).header > 99);
  const embedded = hudLayout({...notched, screenHeight:844, windowHeight:756});
  assert.ok(embedded.tray.y + embedded.tray.h <= 756 - 34);
});

test('WeChat fallback selects native local clips by force and stops every voice on hide', () => {
  const {wx,clips,vibration} = mockWx();
  let clock = 0;
  const feedback = createWechatFeedback(wx,() => clock);
  feedback.unlock();
  feedback.play('crack',.94,-1,'matcha','touch');
  feedback.play('crack',.2,0,'matcha','touch');
  assert.equal(clips.length,1);
  assert.equal(clips[0].src,'audio/matcha-crack-2.wav');
  assert.equal(vibration[0],'heavy');
  clock = 200;
  feedback.haptics.setEnabled(false);
  feedback.play('crack',.2,0,'matcha','touch');
  assert.equal(clips[1].src,'audio/matcha-crack-0.wav');
  assert.ok(clips[1].volume < clips[0].volume);
  assert.equal(vibration.length,1);
  feedback.stop();
  assert.ok(clips.every(c => c.destroyed));
  feedback.dispose();
});

test('WeChat WebAudio uses synthesized samples, stereo pan and a reusable material buffer', () => {
  const {wx,clips} = mockWx();
  const sources = [];
  const noop = () => {};
  let allocations = 0, clock = 0;
  wx.createWebAudioContext = () => ({
    sampleRate: 44100, destination: {},
    createBuffer(channels, n) {
      allocations++;
      const signal = Array.from({length:channels}, () => new Float32Array(n));
      return {length:n, getChannelData: c => signal[c]};
    },
    createBufferSource() {
      const node = {connect:noop, disconnect:noop, stop:noop, start() { this.played = true; }};
      sources.push(node);
      return node;
    },
    createGain: () => ({gain:{},connect:noop,disconnect:noop}),
  });
  const feedback = createWechatFeedback(wx,() => clock);
  feedback.unlock();
  feedback.play('rub', .8, -.7, 'berry','touch');
  clock = 200;
  feedback.play('rub', 1, .7, 'berry','touch');
  assert.ok(sources.every(node => node.played));
  clock = 400;
  feedback.play('rub', 1, .7, 'berry','touch');
  const energy = (i,c) => sources[i].buffer.getChannelData(c).reduce((sum,x) => sum + x*x, 0);
  assert.ok(energy(0,0) > energy(0,1) * 4 && energy(1,1) > energy(1,0) * 4);
  assert.equal(allocations,2);
  assert.equal(clips.length,0);
  feedback.dispose();
});
