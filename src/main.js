import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createStage } from './stage.js';
import { createSound } from './sound.js';
import { createHaptics } from './haptics.js';
import { icon } from './icons.js';

import { toys } from './toys.js';

const turnKeys = {
  ArrowLeft: [-0.26, 0], ArrowRight: [0.26, 0],
  ArrowUp: [0, -0.26], ArrowDown: [0, 0.26],
};
const $ = (id) => document.getElementById(id);
const canvas = $('toy-canvas');
const frame = $('stage-frame');
const panel = $('toy-panel');
const modal = $('howto');
const sound = createSound();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const touchCapable = navigator.maxTouchPoints > 0 || matchMedia('(any-pointer: coarse)').matches;
const canVibrate = touchCapable && typeof navigator.vibrate === 'function';
const haptics = createHaptics(canVibrate ? pattern => {
  if (pattern && navigator.userActivation?.hasBeenActive === false) return false;
  return navigator.vibrate(pattern);
} : null);
const echo = $('crack-echo');
let echoAnimation;
let contact = null;
let hapticChoice = null;
const loader = new GLTFLoader();
const models = new Map();
let stage;
let createPending;
let failedRenderer = false;
let chosen = toys[0];
let ready = false;
let expanded = false;
let enabled = true;
let keyDown = false;
let revision = 0;

for (const el of document.querySelectorAll('[data-icon]')) el.outerHTML = icon(el.dataset.icon);
const number = (i) => String(i + 1).padStart(2, '0');
const thumbUrl = (id) => $('thumb-' + id)?.textContent.trim() || './thumbs/' + id + '.webp';
$('toy-cards').innerHTML = toys.map((t,i) => `
  <button class="card" type="button" data-id="${t.id}" aria-pressed="${i === 0}" aria-label="选择${t.name}" style="--thumb:${t.thumb};--thumb-light:${t.light}">
    <span class="thumb"><img alt="" src="${thumbUrl(t.id)}"></span>
    <span class="card-info"><span class="card-type">NO. ${number(i)}</span><strong>${t.name}</strong><span class="card-sub" lang="en">${t.en}</span></span>
    <span class="pick">${icon('check')}</span>
  </button>`).join('');

async function loadModel(id) {
  if (!models.has(id)) {
    const embedded = $('model-' + id);
    const bytes = embedded
      ? Promise.resolve(Uint8Array.from(atob(embedded.textContent.trim()), (c) => c.charCodeAt(0)).buffer)
      : fetch('./models/' + id + '.glb').then((res) => {
          if (!res.ok) throw new Error('玩具模型读取失败');
          return res.arrayBuffer();
        });
    models.set(id, bytes.catch((error) => { models.delete(id); throw error; }));
  }
  return (await loader.parseAsync(await models.get(id), '')).scene;
}

function showState({ broken, presses, phase, pressure = 0, cracked = false }) {
  const percent = Math.round((1 - broken) * 100);
  $('press-count').textContent = String(presses);
  $('integrity').textContent = percent + '%';
  $('integrity-fill').style.width = percent + '%';
  $('integrity-fill').parentElement.setAttribute('aria-valuenow', String(percent));
  frame.classList.toggle('played', presses > 0);
  const firstHint = percent === 0 ? '按揉软芯' : percent < 100 ? '换处捏壳' : '按住捏壳';
  if ($('gesture-first').textContent !== firstHint) $('gesture-first').textContent = firstHint;
  const label = phase === 'soft' || percent === 0 ? (pressure > 0 ? '正在揉软芯' : '软芯已露出') : phase === 'crack' ? '脆壳开裂' : phase === 'press' ? '正在按压' : percent < 100 || cracked ? '脆壳已裂' : '外壳完好';
  frame.dataset.state = percent === 0 ? 'soft' : percent < 100 || cracked ? 'crack' : phase;
  if (ready) $('stage-status-text').textContent = label;
}

function showError(error) {
  ready = false;
  $('reset').disabled = true;
  $('turn-toy').disabled = true;
  $('stage-status-text').textContent = '加载失败';
  $('stage-message').hidden = false;
  const msg = /webgl|context|renderer/iu.test(String(error)) ? '此浏览器无法启动 3D，请开启硬件加速或换个浏览器。' : '玩具没能加载，请重新试试。';
  $('stage-message').firstElementChild.textContent = msg;
  $('retry').hidden = false;
}

function clearFeedback() {
  sound.stop();
  haptics.stop();
  echoAnimation?.cancel();
  contact = null;
}
canvas.addEventListener('pointerdown', e => {
  if (!ready || contact || !e.isPrimary || (e.pointerType !== 'touch' && e.pointerType !== 'pen')) return;
  contact = {id:e.pointerId, x:e.clientX, y:e.clientY};
  sound.beginTouch();
  haptics.beginTouch();
}, {capture:true});
canvas.addEventListener('pointermove', e => {
  if (contact?.id !== e.pointerId) return;
  contact.x = e.clientX;
  contact.y = e.clientY;
}, {capture:true});
function finishTouch(e) {
  if (contact?.id !== e.pointerId) return;
  contact = null;
  sound.endTouch();
  haptics.endTouch();
}
// Run after the stage handles pointerup. A final move outside cancels the gesture first.
window.addEventListener('pointerup', finishTouch);
for (const type of ['pointercancel','lostpointercapture']) {
  canvas.addEventListener(type, e => {
    if (contact?.id === e.pointerId) clearFeedback();
  });
}
function feedback(kind, strength, pan, source) {
  if (document.hidden) return;
  sound.play(kind, strength, pan, chosen.id);
  haptics.play(kind, strength, source);
  if (kind !== 'crack' || !contact || reducedMotion.matches || (source !== 'touch' && source !== 'pen')) return;
  const box = canvas.getBoundingClientRect();
  if (contact.x < box.left || contact.x > box.right || contact.y < box.top || contact.y > box.bottom) return;
  echo.style.left = (canvas.offsetLeft + contact.x - box.left) + 'px';
  echo.style.top = (canvas.offsetTop + contact.y - box.top) + 'px';
  echoAnimation?.cancel();
  echoAnimation = echo.animate([
    {transform:'scale(.6)',opacity:.72},
    {transform:'scale(' + (1.1 + strength * .6) + ')',opacity:0},
  ],{duration:260,easing:'ease-out'});
}

function getStage() {
  if (!createPending) {
    createPending = createStage(canvas, {
      loadModel,
      reducedMotion: reducedMotion.matches,
      onReady() {
        ready = true;
        $('reset').disabled = false;
        $('turn-toy').disabled = false;
        $('stage-message').hidden = true;
        $('stage-status-text').textContent = '外壳完好';
      },
      onState: showState,
      onSound: feedback,
      onCancel: clearFeedback,
      onError(error, {fatal = false} = {}) {
        if (fatal) failedRenderer = true;
        showError(error);
      },
    }).catch((e) => { createPending = null; throw e; });
  }
  return createPending;
}

async function selectToy(toy, refresh = false) {
  const run = ++revision;
  if (failedRenderer) {
    stage?.dispose();
    stage = createPending = null;
    failedRenderer = false;
    refresh = false;
  }
  const index = toys.indexOf(toy);
  keyDown = false;
  stage?.cancel();
  ready = false;
  chosen = toy;
  $('toy-name').textContent = toy.name;
  $('toy-en').textContent = toy.en;
  $('spec-no').textContent = 'TOY NO. ' + number(index);
  $('flavor').textContent = toy.flavor;
  panel.style.setProperty('--shell',toy.shell);
  panel.style.setProperty('--core',toy.core);
  frame.dataset.toy = toy.id;
  canvas.setAttribute('aria-label', toy.name + '，按住空格揉捏，四个方向键可翻看各面');
  for (const card of $('toy-cards').children) card.setAttribute('aria-pressed', String(card.dataset.id === toy.id));
  $('reset').disabled = true;
  $('turn-toy').disabled = true;
  $('retry').hidden = true;
  $('stage-status-text').textContent = '准备中';
  $('stage-message').firstElementChild.textContent = '正在拆开玩具盒…';
  $('stage-message').hidden = false;
  showState({broken:0,presses:0,phase:'idle'});
  try {
    stage = await getStage();
    if (run !== revision) return;
    if (refresh) await stage.reset();
    else await stage.setToy(toy.id);
    if (run === revision && ready) $('announcer').textContent = '拿到一只新的' + toy.name;
  } catch (e) {
    if (run === revision) showError(e);
  }
}

function syncSound() {
  sound.setEnabled(enabled);
  const button = $('sound');
  button.setAttribute('aria-pressed', String(enabled));
  button.title = enabled ? '关闭声音' : '开启声音';
  button.setAttribute('aria-label', button.title);
  button.innerHTML = icon(enabled ? 'volume' : 'mute') + '<span>' + (enabled ? '声音开启' : '声音已关') + '</span>';
}
try { enabled = localStorage.getItem('squish-club-sound') !== 'off'; } catch { /* File and private modes may disable storage. */ }
syncSound();
$('sound').addEventListener('click', () => {
  enabled = !enabled;
  syncSound();
  if (enabled) { sound.unlock(); sound.play('tap', .48); }
  try { localStorage.setItem('squish-club-sound', enabled ? 'on' : 'off'); } catch { /* Still works for this visit. */ }
});
const hapticButton = $('haptics');
try { hapticChoice = localStorage.getItem('squish-club-haptics'); } catch { /* This visit still has independent toggles. */ }
function syncHaptics() {
  const on = hapticChoice === null ? !reducedMotion.matches : hapticChoice === 'on';
  haptics.setEnabled(on);
  hapticButton.hidden = !haptics.supported;
  hapticButton.setAttribute('aria-pressed', String(on));
  const label = on ? '关闭震动' : '开启震动';
  hapticButton.setAttribute('aria-label', label);
  hapticButton.title = label;
  hapticButton.innerHTML = icon(on ? 'vibrate' : 'vibrate-off') + '<span>' + (on ? '震动开启' : '震动已关') + '</span>';
}
syncHaptics();
reducedMotion.addEventListener('change', syncHaptics);
hapticButton.addEventListener('click', e => {
  hapticChoice = hapticButton.getAttribute('aria-pressed') === 'true' ? 'off' : 'on';
  syncHaptics();
  if (e.pointerType) haptics.play('tap', .5, e.pointerType);
  try { localStorage.setItem('squish-club-haptics', hapticChoice); } catch { /* This visit still remembers the choice. */ }
});
function unlockSound() { if (enabled) sound.unlock(); }
canvas.addEventListener('pointerdown', unlockSound, {capture:true});
// Some touch browsers grant audio activation on release. Card selection can unlock the next squeeze too.
window.addEventListener('pointerup', e => { if (!contact && e.isPrimary) unlockSound(); });
canvas.addEventListener('keydown', (e) => {
  if (!ready) return;
  if (Object.hasOwn(turnKeys, e.key)) {
    e.preventDefault();
    stage.rotateBy(...turnKeys[e.key]);
    return;
  }
  if (e.code !== 'Space' && e.key !== 'Enter') return;
  e.preventDefault();
  if (keyDown || e.repeat) return;
  keyDown = true;
  if (enabled) sound.unlock();
  stage.pressCenter();
});
function releaseKey() {
  if (keyDown) { keyDown = false; stage?.release('keyboard'); }
}
canvas.addEventListener('keyup', e => { if (e.code === 'Space' || e.key === 'Enter') { e.preventDefault(); releaseKey(); } });
function cancelKey() {
  if (keyDown) { keyDown = false; stage?.cancel(); }
}
canvas.addEventListener('blur', cancelKey);
window.addEventListener('blur', cancelKey);
$('toy-cards').addEventListener('click', e => {
  const card = e.target.closest('.card');
  if (!card || (card.dataset.id === chosen.id && ready)) return;
  selectToy(toys.find(t => t.id === card.dataset.id));
  if (frame.getBoundingClientRect().bottom < 140) frame.scrollIntoView({block:'center'});
});
$('turn-toy').addEventListener('click', () => { if (ready) { stage.cancel(); stage.rotateBy(Math.PI); } });
$('reset').addEventListener('click', () => selectToy(chosen,true));
$('retry').addEventListener('click', () => {
  failedRenderer = true;
  selectToy(chosen);
});

function expand(value) {
  expanded = value;
  frame.classList.toggle('expanded',value);
  document.body.classList.toggle('expanded',value);
  document.querySelector('.bar').inert = value;
  document.querySelector('.intro').inert = value;
  panel.inert = value;
  $('shelf').inert = value;
  $('expand').innerHTML = icon(value ? 'shrink' : 'expand');
  $('expand').setAttribute('aria-label',value ? '缩小游戏台' : '放大游乐台');
  $('expand').setAttribute('title',value ? '缩小游戏台' : '放大游乐台');
  $('expand').setAttribute('aria-pressed',String(value));
  if (value) canvas.focus({preventScroll:true});
  else $('expand').focus({preventScroll:true});
}
$('expand').addEventListener('click',() => expand(!expanded));
window.addEventListener('keydown', e => { if (e.key === 'Escape' && expanded) expand(false); });
$('help').addEventListener('click',() => modal.showModal());
modal.querySelectorAll('button').forEach(b => b.addEventListener('click',() => modal.close()));
modal.addEventListener('click',e => { if (e.target === modal) { const r=modal.getBoundingClientRect(); if(e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) modal.close(); } });
function markNav() {
  const section = location.hash === '#shelf' ? 'shelf' : 'play';
  document.querySelectorAll('[data-nav]').forEach(a => {
    a.classList.toggle('active', a.dataset.nav === section);
    if (a.dataset.nav === section) a.setAttribute('aria-current','location');
    else a.removeAttribute('aria-current');
  });
}
window.addEventListener('hashchange',markNav);
markNav();
selectToy(chosen);
