import {toys} from '../toys.js';
import {coatings} from '../coatings.js';
import {loadCoatingImage} from '../coating-image.js';
import {pickSoundProfile} from '../shell-audio.js';
import {createWechatShare} from './share.js';
import {createHud} from './hud.js';
import {createWechatFeedback} from './feedback.js';

export function createWechatGame(host, makeStage, loadModel, feedback = createWechatFeedback(host.wx, host.now || Date.now)) {
  const wx = host.wx;
  const stageFingers = new Map();
  let stage, building, buttonFinger, revision = 0, disposed = false, needsEngine = false;
  let coatingRequest = 0, revealOnRelease = false;
  const hud = createHud(host, () => stage?.requestRender());
  const unbind = [];

  function stored(key) {
    try { return wx.getStorageSync?.('squish-club-' + key); } catch { return undefined; }
  }
  function remember(key, value) {
    try { wx.setStorageSync?.('squish-club-' + key, value); } catch { /* Session state still applies. */ }
  }
  const learned = stored('learned-hold') === 'yes';
  const firstToy = learned ? toys[0] : toys.find(toy => toy.id === 'peach');
  const state = {toy: firstToy.id, collection: firstToy.collection, coating: 'default', pendingCoating: null, coatingError: '',
    mode: 'loading', phase: 'idle', percent: 100, presses: 0, pressed: null, interacting: false, menuOpen: true,
    guide: learned ? 'done' : 'ready', visible: true, shareHint: false, completed: false,
    sound: stored('sound') !== 'off', haptic: stored('haptics') !== 'off', canVibrate: feedback.haptics.supported};
  const share = createWechatShare(wx, () => state.toy, () => state.coating);
  state.canShare = share.supported;
  let shareHintSeen = stored('seen-completion-share') === 'yes';
  let guideTimer, guideDue;
  function clearGuideTimer() {
    clearTimeout(guideTimer);
    guideTimer = undefined;
  }
  function resumeGuide() {
    if (state.guide !== 'wait' || !state.visible || guideTimer !== undefined) return;
    const remaining = guideDue - Date.now();
    if (remaining <= 0) { state.guide = 'hold'; render(); return; }
    guideTimer = setTimeout(() => {
      guideTimer = undefined;
      if (!disposed && state.visible && state.guide === 'wait') { state.guide = 'hold'; render(); }
    }, remaining);
  }
  function restartGuide() {
    clearGuideTimer();
    if (state.guide !== 'done') state.guide = 'ready';
  }
  feedback.setSound(state.sound);
  feedback.haptics.setEnabled(state.haptic);
  function render() { if (!disposed) hud.update(state); }
  function showError(error, {fatal = false} = {}) {
    if (disposed) return;
    restartGuide();
    state.mode = 'error';
    if (stageFingers.size || buttonFinger) stopTouch();
    needsEngine = fatal || !stage || /webgl|context|上下文/i.test(String(error));
    if (needsEngine) {
      console.error('捏捏舞台启动或绘制失败', error);
      wx.showModal?.({title: '游戏画面未能打开', content: '点重试重新打开玩具。\n' + String(error?.message || error).slice(0, 160), confirmText: '重试', showCancel: false,
        success: result => { if (!disposed && state.mode === 'error' && result.confirm) select(state.toy); }});
    }
    render();
  }
  function stopTouch() {
    revealOnRelease = false;
    stageFingers.clear();
    buttonFinger = null;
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
    restartGuide();
    if (needsEngine) {
      needsEngine = false;
      stage?.dispose();
      stage = building = null;
      reset = false;
    }
    if (!reset) {
      coatingRequest++;
      Object.assign(state, {coating: 'default', pendingCoating: null, coatingError: ''});
    }
    Object.assign(state, {toy: id, mode: 'loading', phase: 'idle', percent: 100, presses: 0, shareHint: false, completed:false});
    render();
    try {
      if (!building) {
        building = makeStage(host.canvas, {loadModel, host, overlay: hud.overlay,
          reducedMotion: host.reducedMotion ?? globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches,
          loadCoatingImage: path => loadCoatingImage(() => wx.createImage(), path),
          onReady() { state.mode = 'ready'; render(); },
          onState({broken, presses, phase = 'idle', heldPeel}) {
            if (state.mode !== 'ready' || disposed) return;
            if (heldPeel && state.guide !== 'done') {
              clearGuideTimer();
              state.guide = 'done';
              remember('learned-hold', 'yes');
            } else if (state.guide === 'ready' && state.visible && presses > 0 && phase !== 'idle') {
              // Only a grip on the mesh increments presses. Empty-space rotation does not.
              state.guide = 'wait';
              guideDue = Date.now() + 1000;
              resumeGuide();
            }
            if (broken === 1 && !state.completed) {
              state.completed = true;
              revealOnRelease = state.visible && stageFingers.size > 0;
              if (state.visible) feedback.finish?.(state.toy);
              if (state.canShare && !shareHintSeen) {
                state.shareHint = shareHintSeen = true;
                remember('seen-completion-share', 'yes');
              }
            }
            state.phase = phase;
            state.percent = Math.round((1 - broken) * 100);
            state.presses = presses;
            render();
          },
          onInteractionChange(active) {
            if (active) {
              state.menuOpen = false;
              feedback.beginTouch?.();
              feedback.haptics.beginTouch();
              feedback.unlock();
            }
            state.interacting = active;
            render();
          },
          onError: showError, onCancel: feedback.stop,
          onSound(kind, force, pan, source) { if (state.visible) feedback.play(kind, force, pan, pickSoundProfile(state.toy, state.coating, kind), source); },
        }).then(created => {
          if (disposed) { created.dispose(); return; }
          stage = created;
          if (!state.visible) stage.setVisible(false);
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

  async function chooseCoating(id) {
    if (state.mode !== 'ready' || id === state.pendingCoating) return;
    if (id === state.coating && !state.pendingCoating) {
      state.coatingError = '';
      render();
      return;
    }
    const run = ++coatingRequest;
    state.pendingCoating = id;
    state.coatingError = '';
    render();
    try {
      const applied = await stage.setCoating(id);
      if (run !== coatingRequest) return;
      if (applied) state.coating = id;
    } catch {
      if (run !== coatingRequest) return;
      state.coatingError = '外壳加载失败，点选材质重试';
    }
    state.pendingCoating = null;
    render();
  }

  function action(id) {
    if (id === 'menu') {
      state.menuOpen = !state.menuOpen;
      render();
    } else if (id === 'share' && state.mode === 'ready' && state.canShare) {
      state.shareHint = false;
      if (!share.open()) wx.showToast?.({title:'暂时无法打开分享', icon:'none'});
      render();
    } else if (id === 'sound' || id === 'haptic') {
      if (id === 'haptic' && !state.canVibrate) return;
      state[id] = !state[id];
      if (id === 'sound') {
        feedback.setSound(state.sound);
        if (state.sound) { feedback.unlock(); feedback.play('tap', .48, 0, pickSoundProfile(state.toy, state.coating, 'tap'), 'ui'); }
      } else {
        feedback.haptics.setEnabled(state.haptic);
        if (state.haptic) feedback.haptics.play('tap', .5, 'touch');
      }
      remember(id === 'haptic' ? 'haptics' : id, state[id] ? 'on' : 'off');
      render();
    } else if (id === 'dessert' || id === 'fruit') {
      state.collection = id;
      render();
    } else if (coatings.some(c => c.id === id)) chooseCoating(id);
    else if (id === 'retry') select(state.toy);
    else if (id === 'turn' && state.mode === 'ready') { stopTouch(); stage.rotateBy(Math.PI); }
    else if (id === 'reset' && state.mode === 'ready') select(state.toy, true);
    else if (toys.some(t => t.id === id) && (state.toy !== id || state.mode === 'error')) select(id);
  }

  function pointer(touch) {
    return {pointerId: touch.identifier, clientX: touch.clientX ?? touch.x, clientY: touch.clientY ?? touch.y,
      pointerType: touch.pointerType || 'touch', isPrimary: touch.isPrimary ?? stageFingers.get(touch.identifier) ?? !stageFingers.size,
      button: 0, preventDefault() {}};
  }
  function listen(name, fn) {
    const handler = e => { if (!disposed) return fn(e); };
    wx['on' + name]?.(handler);
    unbind.push(() => wx['off' + name]?.(handler));
  }
  listen('TouchStart', e => {
    if (!state.visible || buttonFinger) return false;
    let accepted = false;
    for (const touch of e.changedTouches || []) {
      if (stageFingers.has(touch.identifier)) continue;
      const p = pointer(touch);
      const button = !stageFingers.size && hud.hit(p.clientX, p.clientY);
      if (button) {
        buttonFinger = {id:p.pointerId, button, x:p.clientX, y:p.clientY, moved:false};
        if (button !== 'sound') feedback.unlock();
        setPressed(button);
        return true;
      }
      if (state.mode === 'ready' && stage.pointerDown(p)) {
        stageFingers.set(p.pointerId, p.isPrimary);
        accepted = true;
      }
    }
    return accepted;
  });
  listen('TouchMove', e => {
    for (const touch of e.changedTouches || []) {
      const p = pointer(touch);
      if (stageFingers.has(p.pointerId)) stage.pointerMove(p);
      else if (buttonFinger?.id === p.pointerId &&
        (Math.hypot(p.clientX - buttonFinger.x, p.clientY - buttonFinger.y) > 12 ||
         hud.hit(p.clientX, p.clientY) !== buttonFinger.button)) {
        buttonFinger.moved = true;
        setPressed(null);
      }
    }
  });
  function finishTouches(e, cancelled) {
    if (cancelled && state.guide === 'wait') {
      // OS cancellation releases the grip, but the first contact was real.
      clearGuideTimer();
      resumeGuide();
    }
    if (cancelled && !e.changedTouches?.length) { stopTouch(); return; }
    // WeChat can report the last movement of both fingers in one touchend.
    // Give the stage that full sample before asking it to settle either grip.
    const touches = e.changedTouches || [];
    if (!cancelled && stageFingers.size === 2) {
      const pair = touches.filter(touch => stageFingers.has(touch.identifier));
      if (pair.length === 2) pair.forEach(touch => stage.pointerMove(pointer(touch)));
    }
    for (const touch of touches) {
      const p = pointer(touch);
      if (stageFingers.has(p.pointerId)) {
        if (cancelled) {
          revealOnRelease = false;
          stage.pointerCancel(p);
        } else stage.pointerUp(p);
        // A final touchend sample can detach the last chip in pointerUp.
        stageFingers.delete(p.pointerId);
        if (!stageFingers.size) {
          if (cancelled) feedback.stop();
          else {
            feedback.endTouch?.();
            feedback.haptics.endTouch();
            if (revealOnRelease) {
              revealOnRelease = false;
              stage.faceFront();
            }
          }
        }
      } else if (buttonFinger?.id === p.pointerId) {
        const {button, moved} = buttonFinger;
        buttonFinger = null;
        setPressed(null);
        if (!cancelled && !moved && hud.hit(p.clientX, p.clientY) === button) action(button);
      }
    }
  }
  listen('TouchEnd', e => finishTouches(e, false));
  listen('TouchCancel', e => finishTouches(e, true));
  listen('Hide', () => {
    state.visible = false;
    clearGuideTimer();
    share.onHide(); stopTouch(); stage?.setVisible(false); render();
  });
  listen('Show', options => {
    state.visible = true;
    resumeGuide();
    render();
    hud.resize();
    stage?.resize();
    stage?.setVisible(true);
    const entry = share.onShow(options);
    if (!entry) return;
    const coating = entry.coating || 'default';
    const sameToy = entry.id === state.toy && state.mode === 'ready';
    if (sameToy && coating === state.coating && !state.pendingCoating) return;
    if (entry.sameCard && state.mode === 'ready' && state.presses > 0) {
      // A host can replay the entry card on resume even after the player chose another toy or shell.
      const current = revision, toy = toys.find(item => item.id === entry.id);
      wx.showModal?.({title:'打开好友分享的' + toy.name + '？', content:sameToy ? '可换回好友的外壳，保留当前指印。' : '换玩具会清除手上这只的指印。',
        cancelText:'接着捏', confirmText:'打开同款', success(result) {
          if (result.confirm && !disposed && state.visible && current === revision) selectShared(entry.id,coating);
        }});
    } else {
      selectShared(entry.id,coating);
    }
  });
  listen('WindowResize', () => { stopTouch(); hud.resize(); stage?.resize(); });
  listen('AudioInterruptionBegin', stopTouch);
  async function selectShared(id, coating = 'default') {
    if (id === state.toy && state.mode === 'ready') {
      await chooseCoating(coating);
      return;
    }
    state.collection = toys.find(toy => toy.id === id).collection;
    const selected = select(id);
    const run = revision, shellRun = coatingRequest;
    await selected;
    if (!disposed && run === revision && shellRun === coatingRequest && coating !== 'default') await chooseCoating(coating);
  }
  const started = share.initialToyId ? selectShared(share.initialToyId, share.initialCoating) : select(state.toy);
  return {started, getState: () => ({...state}), dispose() {
    if (disposed) return;
    disposed = true;
    clearGuideTimer();
    revision++;
    coatingRequest++;
    unbind.forEach(remove => remove());
    share.dispose();
    stage?.dispose();
    feedback.dispose();
    hud.dispose();
  }};
}
