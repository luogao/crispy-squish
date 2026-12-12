import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createStage } from './stage.js';
import { createSound } from './sound.js';
import { createHaptics } from './haptics.js';
import { icon } from './icons.js';

import { toys, revealLabel } from './toys.js';
import { coatings } from './coatings.js';
import { loadWebCoatingImage } from './coating-image.js';
import { pickSoundProfile } from './shell-audio.js';

const turnKeys = {
  ArrowLeft: [-0.26, 0], ArrowRight: [0.26, 0],
  ArrowUp: [0, -0.26], ArrowDown: [0, 0.26],
};
const $ = (id) => document.getElementById(id);
const canvas = $('toy-canvas');
const frame = $('stage-frame');
const panel = $('toy-panel');
const modal = $('howto');
const chrome = document.querySelectorAll('[data-play-chrome]');
const menu = $('play-menu');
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
const contacts = new Map();
let touchSession = false;
let hapticChoice = null;
const loader = new GLTFLoader();
const models = new Map();
let stage;
let createPending;
let failedRenderer = false;
let chosen = toys[0];
let collection = chosen.collection;
let coating = 'default';
let pendingCoating = null;
let coatingRequest = 0;
let ready = false;
let expanded = false;
let interacting = false;
let controlsHidden = false;
let guide = 'tap';
let hintTimer;
let completed = false, revealOnRelease = false;
try { if (localStorage.getItem('squish-web-learned') === 'yes') guide = 'done'; } catch { /* Keep this session's progress. */ }

let enabled = true;
let keyDown = false;
let revision = 0;

for (const el of document.querySelectorAll('[data-icon]')) el.outerHTML = icon(el.dataset.icon);
const thumbUrl = (id) => $('thumb-' + id)?.textContent.trim() || './thumbs/' + id + '.webp';
document.querySelector('link[rel="icon"]').href = thumbUrl(toys[0].id);
function showShelf() {
  for (const button of $('collections').children) {
    button.setAttribute('aria-pressed', String(button.dataset.collection === collection));
  }
  $('toy-cards').innerHTML = toys.filter(t => t.collection === collection).map(t => `
  <button class="card" type="button" data-id="${t.id}" aria-pressed="${t === chosen}" aria-label="选择${t.name}">
    <img alt="" src="${thumbUrl(t.id)}">
    <strong>${t.name}</strong>
  </button>`).join('');
}
showShelf();
$('collections').addEventListener('click', event => {
  const button = event.target.closest('[data-collection]');
  if (!button || collection === button.dataset.collection) return;
  collection = button.dataset.collection;
  showShelf();
});

const coatingButtons = coatings.map(c => {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.coating = c.id;
  const swatch = document.createElement('i');
  swatch.setAttribute('aria-hidden', 'true');
  if (c.path) {
    const url = document.getElementById(c.path)?.textContent.trim() || './' + c.path;
    swatch.style.backgroundImage = 'url("' + url + '")';
  }
  button.append(swatch, c.name);
  $('coating-options').append(button);
  return button;
});
function showCoating(message = '') {
  const selected = coatings.find(c => c.id === coating);
  $('flavor').textContent = coating === 'default' ? chosen.flavor : selected.name + ' × ' + chosen.flavor.split(' × ')[1];
  panel.style.setProperty('--shell', coating === 'default' ? chosen.shell : coating === 'sugar' ? '#f0ce96' : '#754733');
  for (const button of coatingButtons) {
    button.disabled = !ready;
    button.setAttribute('aria-pressed', String(button.dataset.coating === coating));
    button.setAttribute('aria-busy', String(button.dataset.coating === pendingCoating));
  }
  const status = $('coating-status');
  status.hidden = !message;
  status.textContent = message;
}
async function chooseCoating(id) {
  if (!ready || id === pendingCoating) return;
  if (id === coating && !pendingCoating) { showCoating(); return; }
  const run = ++coatingRequest;
  pendingCoating = id;
  showCoating('正在换壳…');
  try {
    const applied = await stage.setCoating(id);
    if (run !== coatingRequest) return;
    if (applied) coating = id;
    pendingCoating = null;
    showCoating();
  } catch {
    if (run !== coatingRequest) return;
    pendingCoating = null;
    showCoating('外壳加载失败，点选材质重试');
  }
}
$('coating-options').addEventListener('click', event => {
  const button = event.target.closest('[data-coating]');
  if (button) chooseCoating(button.dataset.coating);
});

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

function updateLabel(id, text) {
  const element = $(id);
  if (element.textContent !== text) element.textContent = text;
}

function syncGuide() {
  $('guide-paw').hidden = !ready || completed || guide !== 'tap';
  const hint = $('hold-hint');
  hint.hidden = !ready || (!completed && guide !== 'hold');
  updateLabel('hold-hint', completed ? revealLabel(chosen) : '按住捏捏，听它咔嚓！');
}
function showState({ broken, presses, phase, pressure = 0, cracked = false, heldPeel = false }) {
  if (guide !== 'done' && heldPeel) {
    clearTimeout(hintTimer);
    guide = 'done';
    try { localStorage.setItem('squish-web-learned', 'yes'); } catch { /* Still learned for this session. */ }
    syncGuide();
  } else if (guide === 'tap' && presses > 0) {
    guide = 'waiting';
    syncGuide();
    hintTimer = setTimeout(() => { guide = 'hold'; syncGuide(); }, 1000);
  }
  if (ready && broken === 1 && !completed) {
    completed = true;
    revealOnRelease = !document.hidden;
    syncGuide();
    sound.finish(chosen.id);
  }
  const percent = Math.round((1 - broken) * 100);
  updateLabel('press-count', String(presses));
  const integrity = $('integrity'), percentage = percent + '%';
  if (integrity.textContent !== percentage) {
    integrity.textContent = percentage;
    const fill = $('integrity-fill');
    const peeled = 100 - percent;
    fill.style.height = peeled + '%';
    fill.parentElement.setAttribute('aria-valuenow', String(peeled));
    updateLabel('peeled', peeled + '%');
  }
  const firstHint = phase === 'soft' || percent === 0 ? '轻推揉芯' : percent < 100 ? '换处捏壳' : '长按捏壳';
  updateLabel('gesture-first', firstHint);
  const label = phase === 'soft' || percent === 0 ? (pressure > 0 ? '正在揉软芯' : '软芯已露出') : phase === 'crack' ? '脆壳开裂' : phase === 'press' ? '正在按压' : percent < 100 || cracked ? '脆壳已裂' : '外壳完好';
  const state = percent === 0 ? 'soft' : percent < 100 || cracked ? 'crack' : phase;
  if (frame.dataset.state !== state) frame.dataset.state = state;
  if (ready) updateLabel('stage-status-text', label);
}

function showError(error) {
  ready = false;
  syncGuide();
  $('share').disabled = true;
  const revealRetry = controlsHidden;
  if (revealRetry) setControlsHidden(false);
  showCoating();
  $('reset').disabled = true;
  $('turn-toy').disabled = true;
  $('stage-status-text').textContent = '加载失败';
  $('stage-message').hidden = false;
  const msg = /webgl|context|renderer/iu.test(String(error)) ? '此浏览器无法启动 3D，请开启硬件加速或换个浏览器。' : '玩具没能加载，请重新试试。';
  $('stage-message').firstElementChild.textContent = msg;
  $('retry').hidden = false;
  if (revealRetry) $('retry').focus();
}

function clearFeedback() {
  revealOnRelease = false;
  sound.stop();
  haptics.stop();
  echoAnimation?.cancel();
  // A finger can slide off the toy while it is still down on the canvas.
  // Discard its missed tap, but keep the session available for a second finger.
  if (interacting && touchSession) {
    sound.beginTouch();
    haptics.beginTouch();
  } else {
    touchSession = false;
    contacts.clear();
  }
}
function syncChrome() {
  document.body.classList.toggle('interacting', interacting);
  document.body.classList.toggle('controls-hidden', controlsHidden);
  for (const element of chrome) element.inert = controlsHidden;
}
function setControlsHidden(hidden) {
  if (controlsHidden === hidden) return;
  controlsHidden = hidden;
  if (hidden && interacting && document.activeElement !== canvas) canvas.focus({preventScroll:true});
  menu.textContent = hidden ? '打开货架' : '收起货架';
  menu.setAttribute('aria-expanded', String(!hidden));
  syncChrome();
}
let pullStart = null;
let ignoreClick = false;
menu.addEventListener('pointerdown', e => {
  if (interacting || e.button !== 0 || !e.isPrimary) return;
  ignoreClick = false;
  pullStart = e.clientY;
  menu.setPointerCapture(e.pointerId);
});
menu.addEventListener('pointerup', e => {
  if (pullStart === null || !e.isPrimary) return;
  const distance = e.clientY - pullStart;
  pullStart = null;
  if (Math.abs(distance) < 18) return;
  ignoreClick = true;
  setControlsHidden(distance > 0);
});
menu.addEventListener('pointercancel', () => { pullStart = null; });
menu.addEventListener('click', e => {
  if (e.detail && ignoreClick) { ignoreClick = false; return; }
  if (interacting) return;
  setControlsHidden(!controlsHidden);
  menu.focus({preventScroll:true});
});
function rememberContact(event) {
  contacts.set(event.pointerId, {x:event.clientX, y:event.clientY, type:event.pointerType});
}
function revealFront() {
  if (revealOnRelease) {
    revealOnRelease = false;
    stage?.faceFront();
  }
}
function interactionChanged(active, event) {
  interacting = active;
  if (active && event?.pointerType) canvas.classList.add('pointer-focus');
  if (active && !controlsHidden) setControlsHidden(true);
  else syncChrome();
  if (active) {
    if (event?.pointerType === 'touch' || event?.pointerType === 'pen') {
      touchSession = true;
      rememberContact(event);
      sound.beginTouch();
      haptics.beginTouch();
    }
    if (enabled) sound.unlock();
  } else {
    keyDown = false;
    if (event?.type === 'pointerup') revealFront();
    if (touchSession && event) {
      sound.endTouch();
      haptics.endTouch();
    } else if (touchSession) clearFeedback();
    touchSession = false;
    contacts.clear();
  }
}
// The stage opens/closes the feedback session. Track both fingertips here
// only to place the crack flash between the fingers of a pinch.
function trackSecondTouch(e) {
  if (e.pointerType === 'touch' && e.button === 0 && contacts.size === 1 &&
      contacts.values().next().value.type === 'touch') rememberContact(e);
}
canvas.addEventListener('pointerdown', trackSecondTouch, {capture:true});
$('table-surface').addEventListener('pointerdown', e => {
  trackSecondTouch(e);
  stage?.pointerDown(e);
});
window.addEventListener('pointermove', e => {
  if (contacts.has(e.pointerId)) rememberContact(e);
}, {capture:true});
window.addEventListener('pointercancel', () => { revealOnRelease = false; });
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  window.addEventListener(type, e => contacts.delete(e.pointerId));
}
function feedback(kind, strength, pan, source) {
  if (document.hidden) return;
  sound.play(kind, strength, pan, pickSoundProfile(chosen.id, coating, kind));
  haptics.play(kind, strength, source);
  if (kind !== 'crack' || !contacts.size || reducedMotion.matches || (source !== 'touch' && source !== 'pen')) return;
  const [first, second = first] = contacts.values();
  const x = (first.x + second.x) / 2;
  const y = (first.y + second.y) / 2;
  const box = canvas.getBoundingClientRect();
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return;
  echo.style.left = (canvas.offsetLeft + x - box.left) + 'px';
  echo.style.top = (canvas.offsetTop + y - box.top) + 'px';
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
      loadCoatingImage: loadWebCoatingImage,
      reducedMotion: reducedMotion.matches,
      onReady() {
        ready = true;
        $('share').disabled = false;
        syncGuide();
        showCoating(pendingCoating ? '正在换壳…' : '');
        $('reset').disabled = false;
        $('turn-toy').disabled = false;
        $('stage-message').hidden = true;
        $('stage-status-text').textContent = '外壳完好';
      },
      onState: showState,
      onSound: feedback,
      onCancel: clearFeedback,
      onInteractionChange: interactionChanged,
      onError(error, {fatal = false} = {}) {
        if (fatal) failedRenderer = true;
        showError(error);
      },
    }).catch((e) => { createPending = null; throw e; });
  }
  return createPending;
}

async function selectToy(toy, refresh = false, shell = 'default') {
  const run = ++revision;
  if (failedRenderer) {
    stage?.dispose();
    stage = createPending = null;
    failedRenderer = false;
    refresh = false;
  }
  keyDown = false;
  ready = false;
  completed = revealOnRelease = false;
  stage?.cancel();
  $('share').disabled = true;
  syncGuide();
  chosen = toy;
  $('toy-name').textContent = toy.name;
  $('toy-en').textContent = toy.en;
  if (!refresh) {
    coatingRequest++;
    coating = 'default';
    pendingCoating = null;
  }
  showCoating(pendingCoating ? '正在换壳…' : '');
  panel.style.setProperty('--original-shell',toy.shell);
  panel.style.setProperty('--core',toy.core);
  frame.dataset.toy = toy.id;
  canvas.setAttribute('aria-label', toy.name + '，可双指对捏。按住空格揉捏，四个方向键可翻看各面');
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
    if (run !== revision || !ready) return;
    if (!refresh && shell !== 'default') await chooseCoating(shell);
    if (run === revision) $('announcer').textContent = '拿到一只新的' + toy.name;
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
  hapticButton.innerHTML = icon(on ? 'vibrate' : 'vibrate-off') + '<span>震动</span>';
}
syncHaptics();
reducedMotion.addEventListener('change', syncHaptics);
hapticButton.addEventListener('click', e => {
  hapticChoice = hapticButton.getAttribute('aria-pressed') === 'true' ? 'off' : 'on';
  syncHaptics();
  if (e.pointerType) haptics.play('tap', .5, e.pointerType);
  try { localStorage.setItem('squish-club-haptics', hapticChoice); } catch { /* This visit still remembers the choice. */ }
});
canvas.addEventListener('keydown', (e) => {
  if (!ready) return;
  if (Object.hasOwn(turnKeys, e.key)) {
    e.preventDefault();
    if (!interacting) {
      setControlsHidden(true);
      stage.rotateBy(...turnKeys[e.key]);
    }
    return;
  }
  if (e.code !== 'Space' && e.key !== 'Enter') return;
  e.preventDefault();
  if (interacting || keyDown || e.repeat) return;
  keyDown = true;
  stage.pressCenter();
});
function releaseKey() {
  if (keyDown) { keyDown = false; stage?.release('keyboard'); revealFront(); }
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
  if (enabled) sound.unlock();
  selectToy(toys.find(t => t.id === card.dataset.id));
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
  syncChrome();
  $('expand').innerHTML = icon(value ? 'shrink' : 'expand') + '<span>' + (value ? '还原' : '放大') + '</span>';
  $('expand').setAttribute('aria-label',value ? '缩小游戏台' : '放大游乐台');
  $('expand').setAttribute('title',value ? '缩小游戏台' : '放大游乐台');
  $('expand').setAttribute('aria-pressed',String(value));
  if (value) canvas.focus({preventScroll:true});
  else (controlsHidden ? menu : $('expand')).focus({preventScroll:true});
}
$('expand').addEventListener('click',() => expand(!expanded));
window.addEventListener('keydown', e => {
  canvas.classList.remove('pointer-focus');
  if (e.key !== 'Escape') return;
  if (interacting) stage?.cancel();
  if (expanded) expand(false);
});
$('help').addEventListener('click',() => modal.showModal());
modal.querySelectorAll('button').forEach(b => b.addEventListener('click',() => modal.close()));
modal.addEventListener('click',e => { if (e.target === modal) { const r=modal.getBoundingClientRect(); if(e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) modal.close(); } });
// The public web build lives on Pages. Local files and development servers offer
// the same card preview, without handing out an address the recipient cannot open.
const publicGame = 'https://luogao.github.io/crispy-squish/';
const shareSheet = $('share-sheet');
let sharedRecipe;
let publicLink;
function openRecipe(toy, shell) {
  collection = toy.collection;
  showShelf();
  return selectToy(toy, false, shell);
}
function sharePreview(note) {
  $('share-thumb').src = thumbUrl(sharedRecipe.toy.id);
  $('share-toy').textContent = sharedRecipe.toy.name;
  $('share-coating').textContent = sharedRecipe.shell.name;
  $('share-note').textContent = note;
  $('copy-link').hidden = !publicLink;
  $('share-url').hidden = true;
  if (!shareSheet.open) shareSheet.showModal();
}
$('share').addEventListener('click', async () => {
  if (!ready) return;
  sharedRecipe = {toy:chosen, shell:coatings.find(c => c.id === coating)};
  const page = new URL(location.href);
  publicLink = null;
  if (page.origin + page.pathname.replace(/index\.html$/, '') === publicGame) {
    publicLink = new URL(publicGame);
    publicLink.searchParams.set('toy', chosen.id);
    publicLink.searchParams.set('coating', coating);
  }
  if (publicLink && navigator.share) {
    try {
      await navigator.share({title:'给你留了' + sharedRecipe.shell.name + '的' + chosen.name, url:publicLink.href});
      return;
    } catch (error) { if (error.name === 'AbortError') return; }
  }
  sharePreview(publicLink ? '好友打开后，会拿到一只完整的同款捏捏。' : '本地分享预览。试试好友打开时拿到的同款捏捏。');
});
$('copy-link').addEventListener('click', async () => {
  if (!publicLink) return;
  try {
    await navigator.clipboard.writeText(publicLink.href);
    $('share-note').textContent = '同款链接已复制。';
  } catch {
    const input = $('share-url');
    input.value = publicLink.href;
    input.hidden = false;
    input.focus();
    input.select();
    $('share-note').textContent = '长按或使用快捷键复制链接。';
  }
});
$('close-share').addEventListener('click', () => shareSheet.close());
$('open-gift').addEventListener('click', () => {
  shareSheet.close();
  setControlsHidden(false);
  openRecipe(sharedRecipe.toy, sharedRecipe.shell.id);
});
const incoming = new URLSearchParams(location.search);
const giftToy = toys.find(toy => toy.id === incoming.get('toy'));
const giftShell = coatings.find(shell => shell.id === incoming.get('coating'));
if (giftToy) openRecipe(giftToy, giftShell?.id || 'default');
else selectToy(chosen);
