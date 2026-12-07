import {toys} from '../toys.js';
import {createHud} from './hud.js';
import {createWechatFeedback} from './feedback.js';

export function createWechatGame(host, makeStage, loadModel, feedback = createWechatFeedback(host.wx, host.now || Date.now)) {
  const wx = host.wx;
  let stage, building, finger, revision = 0, visible = true, disposed = false, needsEngine = false;
  const hud = createHud(host, () => stage?.requestRender());
  const unbind = [];

  function preference(key) {
    try { return wx.getStorageSync?.('squish-club-' + key) !== 'off'; } catch { return true; }
  }
  const state = {toy: toys[0].id, mode: 'loading', percent: 100, presses: 0, pressed: null,
    sound: preference('sound'), haptic: preference('haptics'), canVibrate: feedback.haptics.supported};
  feedback.setSound(state.sound);
  feedback.haptics.setEnabled(state.haptic);
  function render() { if (!disposed) hud.update(state); }
  function showError(error, {fatal = false} = {}) {
    if (disposed) return;
    state.mode = 'error';
    needsEngine = fatal || !stage || /webgl|context|上下文/i.test(String(error));
    if (needsEngine) {
      console.error('捏捏舞台启动或绘制失败', error);
      wx.showModal?.({title: '游戏画面未能打开', content: '点重试重新打开玩具。\n' + String(error?.message || error).slice(0, 160), confirmText: '重试', showCancel: false,
        success: result => { if (!disposed && state.mode === 'error' && result.confirm) select(state.toy); }});
    }
    render();
  }
  function stopTouch() {
    finger = null;
    setPressed(null);
    stage?.cancel();
    feedback.stop();
  }
  function setPressed(value) {
    if (state.pressed !== value) { state.pressed = value; render(); }
  }
  async function select(id, reset = false) {
    const run = ++revision;
    stopTouch();
    if (needsEngine) {
      needsEngine = false;
      stage?.dispose();
      stage = building = null;
    }
    Object.assign(state, {toy: id, mode: 'loading', percent: 100, presses: 0});
    render();
    try {
      if (!building) {
        building = makeStage(host.canvas, {loadModel, host, overlay: hud.overlay,
          onReady() { state.mode = 'ready'; render(); },
          onState({broken, presses}) {
            state.percent = Math.round((1 - broken) * 100);
            state.presses = presses;
            render();
          },
          onError: showError, onCancel: feedback.stop,
          onSound(kind, force, pan, source) { if (visible) feedback.play(kind, force, pan, state.toy, source); },
        }).then(created => {
          if (disposed) { created.dispose(); return; }
          stage = created;
          if (!visible) stage.setVisible(false);
          stage.requestRender();
          return stage;
        });
      }
      await building;
      if (disposed || run !== revision) return;
      if (reset) await stage.reset();
      else await stage.setToy(id);
    } catch (err) {
      if (run === revision && state.mode !== 'error') showError(err);
    }
  }

  function action(id) {
    if (id === 'sound' || id === 'haptic') {
      if (id === 'haptic' && !state.canVibrate) return;
      state[id] = !state[id];
      if (id === 'sound') {
        feedback.setSound(state.sound);
        if (state.sound) { feedback.unlock(); feedback.play('tap', .48, 0, state.toy, 'ui'); }
      } else {
        feedback.haptics.setEnabled(state.haptic);
        if (state.haptic) feedback.haptics.play('tap', .5, 'touch');
      }
      try { wx.setStorageSync?.('squish-club-' + (id === 'haptic' ? 'haptics' : id), state[id] ? 'on' : 'off'); } catch { /* Keep this session's choice. */ }
      render();
    } else if (id === 'retry') select(state.toy);
    else if (id === 'turn' && state.mode === 'ready') { stopTouch(); stage.rotateBy(Math.PI); }
    else if (id === 'reset' && state.mode === 'ready') select(state.toy, true);
    else if (toys.some(t => t.id === id) && (state.toy !== id || state.mode === 'error')) select(id);
  }

  function pointer(touch) {
    return {pointerId: touch.identifier, clientX: touch.clientX ?? touch.x, clientY: touch.clientY ?? touch.y,
      pointerType: 'touch', isPrimary: true, button: 0, preventDefault() {}};
  }
  function findTouch(e) { return finger && e.changedTouches?.find(t => t.identifier === finger.id); }
  function listen(name, fn) {
    const handler = e => { if (!disposed) fn(e); };
    wx['on' + name]?.(handler);
    unbind.push(() => wx['off' + name]?.(handler));
  }
  listen('TouchStart', e => {
    if (!visible || finger || !e.changedTouches?.length) return;
    const p = pointer(e.changedTouches[0]), id = hud.hit(p.clientX, p.clientY);
    if (!id && state.mode !== 'ready') return;
    finger = {id: p.pointerId, button: id, x: p.clientX, y: p.clientY, moved: false};
    if (!id) { feedback.beginTouch?.(); feedback.haptics.beginTouch(); }
    feedback.unlock();
    if (id) setPressed(id);
    else stage.pointerDown(p);
  });
  listen('TouchMove', e => {
    const touch = findTouch(e);
    if (!touch) return;
    const p = pointer(touch);
    if (!finger.button) stage.pointerMove(p);
    else if (Math.hypot(p.clientX - finger.x, p.clientY - finger.y) > 12 || hud.hit(p.clientX, p.clientY) !== finger.button) {
      finger.moved = true;
      setPressed(null);
    }
  });
  listen('TouchEnd', e => {
    const touch = findTouch(e);
    if (!touch) return;
    const p = pointer(touch), previous = finger;
    finger = null;
    setPressed(null);
    if (!previous.button) { stage.pointerUp(p); feedback.endTouch?.(); feedback.haptics.endTouch(); }
    else if (!previous.moved && hud.hit(p.clientX, p.clientY) === previous.button) action(previous.button);
  });
  listen('TouchCancel', e => {
    if (!finger) return;
    const touch = findTouch(e);
    if (e.changedTouches?.length && !touch) return;
    if (!finger.button) stage.pointerCancel({pointerId: finger.id});
    finger = null;
    setPressed(null);
    feedback.stop();
  });
  listen('Hide', () => { visible = false; finger = null; stage?.setVisible(false); setPressed(null); feedback.stop(); });
  listen('Show', () => { visible = true; hud.resize(); stage?.resize(); stage?.setVisible(true); });
  listen('WindowResize', () => { stopTouch(); hud.resize(); stage?.resize(); });
  listen('AudioInterruptionBegin', () => feedback.stop());
  const started = select(state.toy);
  return {started, getState: () => ({...state, visible}), dispose() {
    if (disposed) return;
    disposed = true;
    revision++;
    unbind.forEach(remove => remove());
    stage?.dispose();
    feedback.dispose();
    hud.dispose();
  }};
}
