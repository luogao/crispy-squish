import test from 'node:test';
import assert from 'node:assert/strict';
import {createWechatGame} from '../src/wechat/controller.js';
import {createHud, hudLayout} from '../src/wechat/hud.js';
import {createWechatFeedback} from '../src/wechat/feedback.js';

const info = {windowWidth: 375, windowHeight: 812, pixelRatio: 3, safeArea: {top: 44, bottom: 778}};
const menu = {bottom: 82};
function mockWx() {
  const listeners = new Map(), storage = new Map(), vibration = [], clips = [], modals = [], labels = [];
  const noop = () => {};
  const ctx = new Proxy({clearRect:() => { labels.length = 0; }, fillText:text => labels.push(text),
    createLinearGradient:() => ({addColorStop:noop})}, {get: (obj, k) => obj[k] || noop});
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
  return {wx, listeners, storage, vibration, clips, modals, labels};
}

function assertCompact(labels) {
  assert.deepEqual(labels.toSorted(), ['声音开','逛货架','剥开'].toSorted());
}

function mockStage(options, calls) {
  const contacts = new Set();
  function finish(event, name) {
    calls.push([name,event.pointerId]);
    contacts.delete(event.pointerId);
    if (!contacts.size) options.onInteractionChange(false);
  }
  return {
    setToy(id) { calls.push(['toy',id]); options.onReady(); }, cancel() { contacts.clear(); options.onInteractionChange(false); options.onCancel(); },
    reset() { calls.push(['reset']); options.onState({broken:0,presses:0}); options.onReady(); },
    setVisible(v) { calls.push(['visible',v]); }, rotateBy(angle) { calls.push(['turn',angle]); },
    faceFront() { calls.push(['front']); },
    resize() { calls.push(['resize']); }, dispose() { calls.push(['dispose']); }, requestRender() {},
    pointerDown(e) {
      contacts.add(e.pointerId);
      if (contacts.size === 1) options.onInteractionChange(true);
      calls.push(['down',e.pointerId,e.clientX,e.clientY]);
      return true;
    },
    pointerMove(e) { calls.push(['move',e.pointerId]); }, pointerUp(e) { finish(e, 'up'); },
    pointerCancel(e) { finish(e, 'cancel'); },
  };
}

test('WeChat touch ownership stays with the original HUD button or stage finger', async () => {
  const {wx, listeners, storage, vibration,clips} = mockWx(), calls = [];
  storage.set('squish-club-learned-hold','yes');
  const host = {wx, canvas:{}, getWindowInfo: () => info};
  let opts;
  const game = createWechatGame(host, async (_, options) => { opts = options; return mockStage(options,calls); }, null);
  await game.started;
  assert.equal(game.getState().mode, 'ready');
  const layout = hudLayout(info, menu);
  const centers = Object.fromEntries([layout.menuToggle,layout.soundToggle,...layout.cards,...layout.bar].map(b => [b.id, [b.x + b.w / 2, b.y + b.h / 2]]));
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
  assert.deepEqual(calls.slice(1), [['down',0,...middle],['down',1,...centers.matcha],['up',1],['move',0],['up',0]]);
  click(centers.menu);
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
  assert.ok(clips.every(clip => clip.destroyed), 'muting stops every playing clip');
  const mutedCount = clips.length;
  opts.onSound('tap',.4,0,'touch');
  assert.equal(clips.length, mutedCount);
  assert.equal(storage.get('squish-club-sound'),'off');
  click(centers.haptic);
  click(centers.sound);
  assert.deepEqual(clips.slice(mutedCount).map(clip => clip.src), ['audio/custard-tap-0.wav']);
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

test('首次舞台操作收起托盘，双指、取消和前后台切换均保留菜单选择', async () => {
  const {wx, listeners, labels, storage} = mockWx(), calls = [];
  storage.set('squish-club-learned-hold','yes');
  let overlay;
  const game = createWechatGame({wx, canvas:{}, getWindowInfo: () => info}, async (_, options) => {
    overlay = options.overlay;
    return mockStage(options, calls);
  }, null);
  await game.started;
  const playArea = overlay.playArea;
  const {cards, menuToggle} = hudLayout(info, menu);
  const card = cards[1];
  const first = {identifier:12, clientX:150, clientY:350};
  const second = {identifier:4, clientX:card.x + card.w/2, clientY:card.y + card.h/2};
  const menuTouch = {identifier:5, clientX:menuToggle.x + menuToggle.w/2, clientY:menuToggle.y + menuToggle.h/2};
  const send = (name, ...changedTouches) => listeners.get('Touch' + name)({changedTouches});
  const tap = touch => { send('Start', touch); send('End', touch); };
  const visible = () => ['收起货架', '翻面', '水果'].every(label => labels.includes(label)) &&
    labels.some(label => label.includes('拖空白翻转'));
  assert.ok(visible());
  assert.equal(game.getState().menuOpen, true);
  assert.ok(labels.includes('收起货架'));
  assert.ok(labels.includes('双指向内捏 · 长按碎壳 · 拖空白翻转'));
  const tray = hudLayout(info, menu).tray;
  tap({identifier:6, clientX:tray.x + 3, clientY:tray.y + 3});
  assert.deepEqual(calls, [['toy','berry']], '托盘的留白也属于菜单');
  send('Start', first, second);
  assertCompact(labels);
  assert.equal(overlay.playArea, playArea);
  send('Move', second, first);
  send('End', first);
  assertCompact(labels);
  send('Cancel', second);
  assertCompact(labels);
  assert.deepEqual(calls.slice(1), [['down',12,150,350],['down',4,second.clientX,second.clientY],
    ['move',4],['move',12],['up',12],['cancel',4]]);
  send('Start', first, second);
  send('End', {...first,clientX:first.clientX+30}, {...second,clientX:second.clientX+30});
  assert.deepEqual(calls.slice(-4), [['move',12],['move',4],['up',12],['up',4]]);
  send('Start', first, second);
  send('Cancel');
  assertCompact(labels);
  send('Start', first, second);
  listeners.get('AudioInterruptionBegin')();
  assertCompact(labels);
  send('End', first, second);
  assert.equal(game.getState().toy, 'berry');
  send('Start', first, second);
  listeners.get('Hide')();
  listeners.get('Show')();
  assertCompact(labels);
  send('End', second);
  tap(second);
  assert.equal(game.getState().toy, 'berry');
  const beforeMenu = calls.length;
  send('Start', menuTouch);
  send('Cancel', menuTouch);
  assertCompact(labels);
  tap(menuTouch);
  assert.ok(visible());
  tap(menuTouch);
  assertCompact(labels);
  tap(menuTouch);
  assert.equal(calls.length, beforeMenu, '菜单按钮不会把触摸传给舞台');
  tap(second);
  assert.equal(game.getState().toy, card.id);
  await Promise.resolve();
  send('Start', first, menuTouch);
  assert.deepEqual(calls.slice(-2), [['down',12,150,350],['down',5,menuTouch.clientX,menuTouch.clientY]]);
  send('End', first, menuTouch);
  assertCompact(labels);
  assert.equal(overlay.playArea.top, playArea.top);
  assert.equal(overlay.playArea.bottom, playArea.bottom);
  game.dispose();
});

test('新手轻点桃子后等一秒才教长按，快速再点和空白拖动不改变计时', async t => {
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const {wx, listeners, labels, storage} = mockWx();
  let events;
  const create = () => createWechatGame({wx,canvas:{},getWindowInfo:() => info}, async (_, options) => {
    events = options;
    return mockStage(options, []);
  }, null);
  const game = create();
  await game.started;
  assert.equal(game.getState().toy, 'peach');
  assert.equal(game.getState().collection, 'fruit');
  const ready = '点一下捏捏', hold = '按住捏捏，直到脆壳裂开';
  const {soundToggle} = hudLayout(info,menu,'fruit');
  const soundTouch = {changedTouches:[{identifier:1,clientX:soundToggle.x+12,clientY:soundToggle.y+12}]};
  listeners.get('TouchStart')(soundTouch); listeners.get('TouchEnd')(soundTouch);
  assert.equal(game.getState().sound, false);
  assert.equal(game.getState().guide, 'ready', '声音开关不会消掉小手');
  events.onInteractionChange(true);
  events.onState({broken:0, presses:0, phase:'idle'});
  t.mock.timers.tick(1500);
  assert.equal(game.getState().guide, 'ready', '空白翻转不会教长按');
  assert.ok(labels.includes(ready));
  events.onState({broken:0, presses:1, phase:'press'});
  assert.equal(game.getState().guide, 'wait');
  events.onState({broken:0, presses:1, phase:'idle'});
  t.mock.timers.tick(700);
  events.onState({broken:0, presses:2, phase:'press'});
  events.onState({broken:0, presses:2, phase:'crack'});
  events.onState({broken:1/54, presses:2, phase:'idle', heldPeel:false});
  t.mock.timers.tick(299);
  assert.equal(game.getState().guide, 'wait');
  assert.ok(!labels.includes(ready) && !labels.includes(hold));
  t.mock.timers.tick(1);
  assert.equal(game.getState().guide, 'hold');
  assert.ok(labels.includes(hold));
  events.onState({broken:2/54, presses:3, phase:'crack', heldPeel:true});
  assert.equal(game.getState().guide, 'done');
  assert.equal(storage.get('squish-club-learned-hold'), 'yes');
  game.dispose();
  const replay = create();
  await replay.started;
  assert.equal(replay.getState().guide, 'done');
  assert.equal(replay.getState().toy, 'berry', '已学过的玩家沿用原来的首屏');
  replay.dispose();
});

test('直接长按剥开不用补提示，切后台、换款或取消不会遗留前一局的定时器', async t => {
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const {wx, listeners} = mockWx();
  let events;
  const game = createWechatGame({wx,canvas:{},getWindowInfo:() => info}, async (_, options) => {
    events = options;
    return mockStage(options, []);
  }, null);
  await game.started;
  const press = () => events.onState({broken:0,presses:1,phase:'press'});
  press(); listeners.get('Hide')();
  t.mock.timers.tick(1500);
  assert.equal(game.getState().visible,false);
  assert.notEqual(game.getState().guide, 'hold', '后台不绘制计时后的提示');
  listeners.get('Show')();
  assert.equal(game.getState().guide, 'hold', '回来后能接着学');
  const reset = hudLayout(info,menu,'fruit').bar.find(b=>b.id==='reset');
  const touch = {changedTouches:[{identifier:1,clientX:reset.x+12,clientY:reset.y+12}]};
  const fresh = async () => { listeners.get('TouchStart')(touch); listeners.get('TouchEnd')(touch); await new Promise(resolve=>setImmediate(resolve)); };
  await fresh();
  press(); await fresh(); t.mock.timers.tick(1200);
  assert.equal(game.getState().guide,'ready','换新清理旧计时');
  press(); t.mock.timers.tick(750);
  listeners.get('TouchCancel')({changedTouches:[]});
  assert.equal(game.getState().guide,'wait','触点取消不会重放小手');
  t.mock.timers.tick(249); assert.equal(game.getState().guide,'wait');
  t.mock.timers.tick(1); assert.equal(game.getState().guide,'hold','仍按首个触点计时');
  await fresh(); press(); t.mock.timers.tick(540);
  events.onState({broken:.02,presses:1,phase:'crack',heldPeel:true});
  t.mock.timers.tick(1200);
  assert.equal(game.getState().guide,'done');
  game.dispose();
});

test('整颗剥完首次才提示分享，返回或揉芯保留成品，下只不重复提示', async () => {
  const {wx,listeners,storage} = mockWx();
  const cards=[]; wx.shareAppMessage = card => cards.push(card);
  let events, completions=0;
  const create = () => {
    const feedback = createWechatFeedback(wx);
    feedback.finish = () => { completions++; };
    return createWechatGame({wx,canvas:{},getWindowInfo:() => info}, async (_,options) => {
      events = options; return mockStage(options,[]);
    }, null, feedback);
  };
  const game = create(); await game.started;
  events.onInteractionChange(true);
  events.onState({broken:.999,presses:2,heldPeel:true});
  assert.equal(game.getState().shareHint,false, '即使显示为零也以真实壳片为准');
  assert.equal(game.getState().completed,false);
  events.onState({broken:1,presses:2,phase:'soft',heldPeel:true});
  assert.equal(game.getState().completed,true);
  assert.equal(game.getState().shareHint,true);
  events.onInteractionChange(false);
  const box = hudLayout(info,menu,'fruit',true).shareToggle;
  const touch = {changedTouches:[{identifier:1,clientX:box.x+box.w/2,clientY:box.y+box.h/2}]};
  listeners.get('TouchStart')(touch); listeners.get('TouchEnd')(touch);
  assert.deepEqual(cards.map(card => card.query),['toy=peach']);
  assert.equal(game.getState().shareHint,false);
  events.onInteractionChange(true);
  events.onState({broken:1,presses:3,phase:'soft',heldPeel:true});
  assert.equal(completions,1);
  listeners.get('Hide')(); listeners.get('Show')();
  assert.equal(game.getState().completed,true);
  game.dispose(); const again=create(); await again.started;
  events.onState({broken:1,presses:2,heldPeel:true});
  assert.equal(again.getState().completed,true);
  assert.equal(again.getState().shareHint,false);
  assert.equal(completions,2);
  assert.equal(storage.get('squish-club-learned-hold'),'yes');
  again.dispose();
});

test('六款彩蛋只在真实全剥后揭名和发声，揉芯换壳不重播，换新重新藏好', async () => {
  const secrets = {berry:'奶油珍珠贝',custard:'温泉小黄鸭',matcha:'荷叶小蝌蚪',mandarin:'打盹橘猫',peach:'小睡狐',strawberry:'抱莓小兔'};
  for (const [id, secret] of Object.entries(secrets)) {
    const {wx,listeners,labels,clips} = mockWx();
    wx.getLaunchOptionsSync = () => ({query:{toy:id}});
    let events;
    const game = createWechatGame({wx,canvas:{},getWindowInfo:() => info}, async (_, options) => {
      events = options;
      return {...mockStage(options, []), setCoating:async () => true};
    }, null);
    try {
      await game.started;
      const hasSecret = () => labels.some(label => label.includes(secret));
      const expectedFile = 'audio/' + (id === 'peach' ? 'last-flake' : 'last-flake-' + id) + '.wav';
      const chimes = () => clips.filter(clip => clip.src === expectedFile).length;
      const boxes = hudLayout(info,menu,game.getState().collection);
      function tap(b) {
        const e = {changedTouches:[{identifier:1,clientX:b.x+b.w/2,clientY:b.y+b.h/2}]};
        listeners.get('TouchStart')(e); listeners.get('TouchEnd')(e);
      }
      const report = broken => events.onState({broken,presses:2,phase:'soft',heldPeel:true});
      assert.equal(hasSecret(),false,id);
      events.onInteractionChange(true); report(.999);
      assert.equal(hasSecret(),false,id);
      assert.equal(chimes(),0);
      report(1);
      assert.equal(hasSecret(),true,id);
      assert.equal(chimes(),1);
      events.onInteractionChange(false);
      tap(boxes.menuToggle);
      assert.equal(hasSecret(),true,id);
      tap(boxes.coatings.find(b => b.id==='chocolate'));
      await new Promise(resolve => setImmediate(resolve));
      report(1);
      listeners.get('Hide')(); listeners.get('Show')();
      report(1);
      assert.equal(chimes(),1,id);
      tap(boxes.bar.find(b=>b.id==='reset'));
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(game.getState().mode,'ready');
      assert.equal(hasSecret(),false,id);
      tap(boxes.soundToggle);
      events.onInteractionChange(true); report(1);
      assert.equal(hasSecret(),true,id);
      assert.equal(chimes(),1,'静音时仍能看见 '+secret);
    } finally { game.dispose(); }
  }
});

test('每种彩蛋都只在最后一指正常松开时回正一次', async () => {
  for (const ending of ['release','cancel','hide','change','otherToy','lastSample']) {
    const {wx,listeners} = mockWx(), calls = [];
    const entry = toy => ({query:{toy}});
    if (ending === 'otherToy') wx.getLaunchOptionsSync = () => entry('mandarin');
    let events;
    const peeled = () => events.onState({broken:1,presses:2,phase:'soft',heldPeel:true});
    const game = createWechatGame({wx,canvas:{},getWindowInfo:() => info}, async (_,options) => {
      events = options;
      const stage = mockStage(options,calls);
      return {...stage, pointerUp(p) {
        if (ending === 'lastSample' && p.pointerId === 2) peeled();
        stage.pointerUp(p);
      }};
    },null);
    await game.started;
    const emit = (name,...ids) => listeners.get('Touch'+name)({changedTouches:ids.map(id => ({
      identifier:id,clientX:160+id*12,clientY:350
    }))});
    const turns = () => calls.filter(([name]) => name === 'front').length;
    emit('Start',1,2);
    if (ending !== 'lastSample') peeled();
    assert.equal(turns(),0,ending);
    emit('End',1);
    assert.equal(turns(),0,'第一指松开不能移动另一个触点');
    if (ending === 'hide' || ending === 'change') {
      listeners.get('Hide')();
      listeners.get('Show')(ending === 'change' ? entry('mandarin') : undefined);
      await new Promise(resolve => setImmediate(resolve));
    }
    emit(ending === 'cancel' ? 'Cancel' : 'End',2);
    const expected = ['release','lastSample','otherToy'].includes(ending) ? 1 : 0;
    assert.equal(turns(),expected,ending);
    emit('Start',3); emit('End',3);
    assert.equal(turns(),expected,'继续揉芯不会再次转向');
    game.dispose();
  }
});

test('分享同款带入正确玩具盒，取消或同款重复进入保留指印', async () => {
  const {wx, listeners, labels} = mockWx(), calls = [], cards = [];
  const entry = toy => ({scene:1007, query:{toy}});
  wx.getLaunchOptionsSync = () => entry('peach');
  wx.shareAppMessage = card => cards.push(card);
  let events;
  const game = createWechatGame({wx, canvas:{}, getWindowInfo:() => info}, async (_, options) => {
    events = options;
    return mockStage(options, calls);
  }, null);
  await game.started;
  assert.deepEqual(calls, [['toy','peach']]);
  assert.equal(game.getState().collection,'fruit');
  events.onInteractionChange(true);
  events.onState({broken:.2, presses:1, phase:'crack', heldPeel:true});
  events.onInteractionChange(false);
  const layout = hudLayout(info, menu, 'fruit', true);
  function tap(b) {
    const changedTouches = [{identifier:1,clientX:b.x+b.w/2,clientY:b.y+b.h/2}];
    listeners.get('TouchStart')({changedTouches}); listeners.get('TouchEnd')({changedTouches});
  }
  tap(layout.menuToggle);
  assert.equal(game.getState().shareHint,false,'剥了几片后打开菜单，可以主动分享，尚不提示分享');
  tap(layout.shareToggle);
  assert.deepEqual(cards.map(card => card.query), ['toy=peach']);
  listeners.get('Hide')(); listeners.get('Show')(entry('peach'));
  assert.equal(game.getState().percent,80);
  listeners.get('Hide')(); listeners.get('Show')(entry('custard'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(game.getState().toy,'custard');
  assert.equal(game.getState().collection,'dessert');
  assert.equal(calls.filter(call => call[0] === 'toy').length,2);
  game.dispose();
});

test('好友卡冷启动应用外壳，热启动换同款外壳保留已有进度', async () => {
  const {wx, listeners, modals} = mockWx(), calls=[];
  const entry = coating => ({query:{toy:'peach', coating}});
  wx.getLaunchOptionsSync = () => entry('sugar');
  let events;
  const game = createWechatGame({wx,canvas:{},getWindowInfo:() => info}, async (_, options) => {
    events = options;
    return {...mockStage(options,calls),setCoating(id) { calls.push(['coating',id]); return true; }};
  },null);
  await game.started;
  assert.deepEqual(calls,[['toy','peach'],['coating','sugar']]);
  events.onState({broken:.5,presses:3,heldPeel:true});
  const resume = async card => {
    listeners.get('Hide')();
    listeners.get('Show')(card);
    await new Promise(resolve => setImmediate(resolve));
  };
  await resume(entry('chocolate'));
  assert.equal(game.getState().coating,'chocolate');
  assert.equal(game.getState().percent,50);
  const sugar = hudLayout(info,menu,'fruit').coatings.find(b=>b.id==='sugar');
  const touch = {changedTouches:[{identifier:5,clientX:sugar.x+12,clientY:sugar.y+12}]};
  listeners.get('TouchStart')(touch); listeners.get('TouchEnd')(touch);
  await new Promise(resolve => setImmediate(resolve));
  await resume(entry('chocolate'));
  assert.equal(modals.length,1,'同张卡片由宿主重放，不覆盖手动换过的外壳');
  modals[0].success({cancel:true});
  assert.equal(game.getState().coating,'sugar');
  await resume(entry('chocolate')); modals[1].success({confirm:true});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(game.getState().coating,'chocolate');
  assert.equal(game.getState().percent,50);
  assert.deepEqual(calls.filter(([kind]) => kind === 'toy'),[['toy','peach']]);
  game.dispose();
});

test('载入中收到同玩具的更新分享配方，最后的卡片优先', async () => {
  const {wx,listeners} = mockWx(), loads = [], shells=[];
  wx.getLaunchOptionsSync = () => ({query:{toy:'peach',coating:'sugar'}});
  const game = createWechatGame({wx,canvas:{},getWindowInfo:() => info}, async (_,options) => ({
    ...mockStage(options,[]),
    setToy() { return new Promise(resolve => loads.push(() => { options.onReady(); resolve(); })); },
    setCoating(id) { shells.push(id); return true; }
  }),null);
  await new Promise(resolve=>setImmediate(resolve));
  listeners.get('Hide')(); listeners.get('Show')({query:{toy:'peach'}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(loads.length,2);
  loads[0](); loads[1]();
  await game.started; await new Promise(resolve=>setImmediate(resolve));
  assert.equal(game.getState().coating,'default');
  assert.deepEqual(shells,[]);
  game.dispose();
});

test('后台重放旧卡片时，切换过的玩具仍保留指印，玩家可以选择打开同款', async () => {
  const {wx, listeners, modals} = mockWx(), calls = [];
  const original = {scene:1007, query:{toy:'peach'}};
  wx.getLaunchOptionsSync = () => original;
  let stageEvents;
  const game = createWechatGame({wx, canvas:{}, getWindowInfo:() => info}, async (_, options) => {
    stageEvents = options;
    return mockStage(options, calls);
  }, null);
  await game.started;
  const box = hudLayout(info, menu, 'fruit').cards.find(b => b.id === 'mandarin');
  const changedTouches = [{identifier:4, clientX:box.x + box.w/2, clientY:box.y + box.h/2}];
  listeners.get('TouchStart')({changedTouches}); listeners.get('TouchEnd')({changedTouches});
  await new Promise(resolve => setImmediate(resolve));
  stageEvents.onState({broken:.25, presses:2, heldPeel:true});
  function resume() { listeners.get('Hide')(); listeners.get('Show')(original); }
  resume();
  assert.equal(game.getState().toy,'mandarin');
  assert.equal(game.getState().percent,75);
  assert.equal(modals.length,1);
  modals[0].success({cancel:true});
  assert.equal(game.getState().percent,75);
  resume();
  modals[1].success({confirm:true});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(game.getState().toy,'peach');
  game.dispose();
});

test('舞台忽略的第三指和混合设备指针不会占住菜单按钮', async () => {
  const {wx, listeners} = mockWx(), calls = [];
  const game = createWechatGame({wx, canvas:{}, getWindowInfo:() => info}, async (_, options) => {
    const stage = mockStage(options, calls);
    return {...stage, pointerDown(p) {
      if (p.pointerId === 3) return false;
      return stage.pointerDown(p);
    }};
  }, null);
  await game.started;
  const layout = hudLayout(info, menu);
  const box = layout.bar.find(item => item.id === 'turn');
  const menuTouch = {identifier:5, clientX:layout.menuToggle.x+25, clientY:layout.menuToggle.y+22};
  const button = {identifier:4, clientX:box.x+box.w/2, clientY:box.y+box.h/2};
  const contact = (identifier, pointerType='touch') => ({identifier, pointerType, clientX:180,clientY:310});
  const emit = (event, ...changedTouches) => listeners.get('Touch'+event)({changedTouches});
  for (const [accepted, ignored] of [
    [[contact(1),contact(2)],contact(3)], [[contact(1,'mouse')],contact(3)], [[contact(1)],contact(3,'pen')]
  ]) {
    assert.equal(emit('Start', ...accepted),true);
    assert.equal(emit('Start', ignored),false);
    emit('End', ...accepted);
    assert.equal(game.getState().interacting,false);
    emit('Start',menuTouch); emit('End',menuTouch);
    emit('Start',button);
    assert.equal(game.getState().pressed,'turn');
    emit('End',button);
    assert.deepEqual(calls.at(-1),['turn',Math.PI]);
    const handled = calls.length;
    emit('Move',ignored);
    emit('End',ignored);
    assert.equal(calls.length,handled);
  }
  game.dispose();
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
  const {wx,modals,listeners,labels,storage} = mockWx(), calls = [], engines = [];
  storage.set('squish-club-learned-hold','yes');
  const game = createWechatGame({wx, canvas:{}, getWindowInfo:() => info}, async (_, options) => {
    engines.push(options);
    return mockStage(options,calls);
  }, null);
  await game.started;
  const changedTouches = [{identifier:7,clientX:180,clientY:330}];
  listeners.get('TouchStart')({changedTouches});
  assertCompact(labels);
  engines[0].onError(new TypeError('texImage2D: invalid source'), {fatal:true});
  assert.equal(modals[0].showCancel,false,'the native retry must stay available even if the canvas can no longer draw');
  assert.ok(labels.includes('重新加载'));
  assert.equal(game.getState().mode,'error');
  modals[0].success({confirm:true});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(engines.length,2);
  assert.deepEqual(calls.slice(-2),[['dispose'],['toy','berry']]);
  assert.equal(game.getState().mode,'ready');
  assertCompact(labels);
  game.dispose();
});

test('两个顶部贴纸避开胶囊，商品、底部把手和操作均落在安全区', () => {
  for (const [w,h,top,bottom] of [[320,568,20,568],[390,760,46,729],[375,812,44,778],[680,375,8,354]]) {
    const safeArea = {top,bottom,left:3,right:w-3};
    const capsule = {left:w-99,right:w-7,top:top+1,bottom:top+33};
    const l = hudLayout({windowWidth:w,windowHeight:h,safeArea},capsule,'fruit',true);
    for (const b of [l.soundToggle,l.shareToggle]) {
      assert.ok(b.y >= top && b.y+b.h <= l.playArea.top);
      assert.ok(b.x+b.w <= capsule.left || b.y >= capsule.bottom);
    }
    assert.ok(l.menuToggle.y >= l.tray.y && l.menuToggle.y > h/2);
    assert.deepEqual(l.bar.map(b => b.id), ['turn','reset','haptic']);
    for (const b of [l.menuToggle,l.soundToggle,l.shareToggle,...l.bar,...l.cards,...l.collections,...l.coatings]) {
      assert.ok(Math.min(b.w,b.h) >= 44, b.id+' touch area');
      assert.ok(b.x >= safeArea.left && b.x+b.w <= safeArea.right && b.y+b.h <= bottom, b.id+' safe area');
    }
    assert.ok(l.gauge.x+l.gauge.w < w*.2 && l.gauge.h > l.gauge.w*3);
    assert.ok(l.playArea.bottom-l.playArea.top >= 125);
  }
  const partialCapsule = {windowWidth:390,windowHeight:756,screenHeight:844,statusBarHeight:47,safeArea:{top:44,bottom:810}};
  const l = hudLayout(partialCapsule,{bottom:99});
  assert.ok(l.soundToggle.y >= 47);
  assert.ok(l.tray.y+l.tray.h <= 756-34);
  assert.ok(hudLayout(info,{left:24,top:10,bottom:110},'fruit',true).soundToggle.y >= 110);
});

test('左侧进度不拦截触摸，连续碎片只更新进度参数，收架后仍可直接分享', () => {
  const {wx} = mockWx();
  const hud = createHud({wx,getWindowInfo:()=>info},()=>{});
  const layout = hudLayout(info,menu,'fruit',true);
  const state = {toy:'peach',collection:'fruit',coating:'default',mode:'ready',phase:'idle',presses:3,
    guide:'done',menuOpen:true,canShare:true,visible:true,percent:77,canVibrate:true,sound:true};
  const hit = b=>hud.hit(b.x+b.w/2,b.y+b.h/2);
  for (const menuOpen of [true,false]) {
    hud.update({...state,menuOpen});
    assert.equal(hit(layout.gauge),undefined);
    assert.equal(hit(layout.shareToggle),'share');
    assert.equal(hit(layout.soundToggle),'sound');
    assert.equal(hit(layout.menuToggle),'menu');
  }
  const {version} = hud.overlay;
  hud.update({...state,menuOpen:false,percent:73});
  assert.equal(hud.overlay.version,version);
  assert.equal(hud.overlay.remaining,.73);
  assert.ok(hud.overlay.progressBox);
  hud.update({...state,menuOpen:false,canShare:false});
  assert.equal(hit(layout.shareToggle),undefined);
  hud.dispose();
});

test('重进时只采用喇叭的选择，旧版配乐设置不能覆盖静音或开启状态', async () => {
  for (const [sound, oldMusic] of [['off','on'], ['on','off']]) {
    const {wx,storage,listeners,clips,labels} = mockWx();
    storage.set('squish-club-sound',sound);
    storage.set('squish-club-music',oldMusic);
    let events;
    const game = createWechatGame({wx,canvas:{},getWindowInfo:()=>info}, async (_, options) => {
      events = options;
      return mockStage(options,[]);
    }, null);
    try {
      await game.started;
      assert.ok(labels.includes(sound === 'on' ? '声音开' : '声音关'));
      assert.ok(!labels.some(label => /^音乐[开关]$/.test(label)));
      listeners.get('TouchStart')({changedTouches:[{identifier:1,clientX:187,clientY:350}]});
      assert.equal(clips.length, 0);
      events.onSound('tap',.4,0,'touch');
      events.onState({broken:1,presses:2,phase:'soft',heldPeel:true});
      assert.deepEqual(clips.map(clip => clip.src), sound === 'on' ? ['audio/peach-tap-0.wav', 'audio/last-flake.wav'] : []);
    } finally { game.dispose(); }
  }
});

test('WeChat fallback selects native local clips by force and stops every voice on hide', () => {
  const {wx,clips,vibration} = mockWx();
  let clock = 0;
  const feedback = createWechatFeedback(wx,() => clock);
  feedback.unlock();
  feedback.play('crack',.94,-1,'matcha','touch');
  feedback.play('crack',.2,0,'matcha','touch');
  assert.deepEqual(clips.map(clip => clip.src), ['audio/matcha-crack-2.wav']);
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
  assert.equal(clips.length, 0);
  feedback.dispose();
});


test('browsing fruit preserves the toy and the applied shell survives retry, late loads and reset', async () => {
  const {wx, listeners, storage} = mockWx();
  storage.set('squish-club-learned-hold','yes');
  const calls = [], requests = [], sounds = [];
  let opts;
  const feedback = createWechatFeedback(wx);
  feedback.play = (...args) => sounds.push(args);
  const game = createWechatGame({wx, canvas:{}, getWindowInfo:() => info}, async (_, options) => {
    opts = options;
    return {...mockStage(options, calls), setCoating(id) {
      return new Promise((resolve,reject) => requests.push({id,resolve,reject}));
    }};
  }, null, feedback);
  await game.started;
  function click(id) {
    const l = hudLayout(info, menu, game.getState().collection);
    const b = [...l.cards,...l.collections,...l.coatings,...l.bar].find(b => b.id === id);
    assert.ok(b, id);
    const changedTouches = [{identifier:0,clientX:b.x + b.w/2,clientY:b.y + b.h/2}];
    listeners.get('TouchStart')({changedTouches});
    listeners.get('TouchEnd')({changedTouches});
  }
  opts.onState({broken:.42, presses:5});
  click('fruit');
  assert.deepEqual(hudLayout(info, menu, 'fruit').cards.map(b => b.id), ['mandarin','peach','strawberry']);
  assert.deepEqual(calls, [['toy','berry']]);
  assert.equal(game.getState().presses,5);
  click('sugar');
  click('chocolate');
  requests[1].resolve(true);
  await Promise.resolve();
  requests[0].resolve(false);
  await Promise.resolve();
  assert.equal(game.getState().coating,'chocolate');
  opts.onSound('crack',1,0,'touch');
  assert.equal(sounds.at(-1)[3], 'chocolate');
  opts.onSound('rub',.6,.5,'touch');
  assert.equal(sounds.at(-1)[3], 'berry');
  assert.equal(game.getState().percent,58);
  click('sugar');
  requests[2].reject(new Error('missing image'));
  await Promise.resolve();
  assert.equal(game.getState().mode,'ready');
  assert.equal(game.getState().coating,'chocolate');
  assert.ok(game.getState().coatingError);
  click('sugar');
  requests[3].resolve(true);
  await Promise.resolve();
  click('reset');
  await Promise.resolve();
  assert.equal(game.getState().coating,'sugar');
  click('chocolate');
  click('peach');
  requests[4].reject(new Error('old failure'));
  await Promise.resolve();
  assert.equal(game.getState().toy,'peach');
  assert.equal(game.getState().coating,'default');
  assert.equal(game.getState().coatingError,'');
  click('dessert');
  assert.equal(game.getState().toy,'peach');
  game.dispose();
});

test('快速捏合时预裂不能吞掉断壳的重震和脆响，双指同时碎只响一次', () => {
  const {wx, clips, vibration} = mockWx();
  let time = 0;
  const feedback = createWechatFeedback(wx, () => time);
  feedback.unlock();
  try {
    feedback.play('crack',.22,-.5,'peach','touch');
    time = 14;
    feedback.play('crack',.91,.5,'peach','touch');
    feedback.play('crack',.91,-.5,'peach','touch');
    assert.deepEqual(clips.map(c => c.src), ['audio/peach-crack-0.wav','audio/peach-crack-2.wav']);
    assert.deepEqual(vibration,['medium','heavy']);
  } finally { feedback.dispose(); }
});
