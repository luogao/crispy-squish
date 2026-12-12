import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createToyMusic} from './toy-music.js';
import {createHaptics} from './haptics.js';
import {createSound} from './sound.js';
import {createStage} from './stage.js';
import {createWechatGame} from './wechat/controller.js';

const canvas = document.getElementById('game-canvas');
const modal = document.getElementById('game-error');
modal.addEventListener('cancel', event => event.preventDefault());
const loader = new GLTFLoader();
const models = new Map();

async function loadModel(id) {
  if (!models.has(id)) {
    const encoded = document.getElementById('model-' + id).textContent.trim();
    models.set(id, Uint8Array.from(atob(encoded), char => char.charCodeAt(0)).buffer);
  }
  return (await loader.parseAsync(models.get(id), '')).scene;
}

// The shared HUD assigns package-relative paths to real image objects.
function createImage() {
  const image = new Image();
  Object.defineProperty(image, 'src', {
    get: () => image.getAttribute('src'),
    set(path) {
      const asset = document.getElementById(path);
      const data = asset?.textContent.trim();
      if (data) image.setAttribute('src', data);
      else queueMicrotask(() => image.dispatchEvent(new Event('error')));
    }
  });
  return image;
}

function getWindowInfo() {
  const windowWidth = canvas.clientWidth, windowHeight = canvas.clientHeight;
  const style = getComputedStyle(canvas);
  const inset = edge => parseFloat(style.getPropertyValue('--safe-' + edge)) || 0;
  return {windowWidth, windowHeight, pixelRatio: window.devicePixelRatio,
    safeArea: {left: inset('left'), top: inset('top'), right: windowWidth - inset('right'),
      bottom: windowHeight - inset('bottom')}};
}

const shareSheet = document.getElementById('preview-share');
const receive = document.getElementById('receive-toy');
let sharedQuery = '';
shareSheet.addEventListener('close', () => { canvas.focus({preventScroll:true}); });
receive.addEventListener('click', () => {
  const target = new URL(location.href);
  target.hash = new URLSearchParams(sharedQuery).toString();
  history.replaceState(null, '', target);
  location.reload();
});
function openShareCard(card) {
  sharedQuery = card.query;
  const thumb = document.getElementById(card.imageUrl);
  const image = shareSheet.querySelector('.share-toy');
  image.src = thumb.textContent.trim();
  shareSheet.querySelector('.share-stamp').src = document.getElementById('art/sticker-share.png').textContent.trim();
  shareSheet.querySelector('h2').textContent = card.title;
  shareSheet.showModal();
}

const hostApi = {
  getLaunchOptionsSync: () => ({query:Object.fromEntries(new URLSearchParams(location.hash.slice(1)))}),
  shareAppMessage: openShareCard,
  createCanvas: () => document.createElement('canvas'),
  createImage,
  getStorageSync: key => localStorage.getItem(key),
  setStorageSync: (key, value) => localStorage.setItem(key, value),
  showModal({title, content, confirmText, success}) {
    modal.querySelector('h1').textContent = title;
    modal.querySelector('p').textContent = content;
    modal.querySelector('button').textContent = confirmText;
    modal.onclose = () => { if (modal.returnValue === 'retry') success?.({confirm: true}); };
    modal.returnValue = '';
    if (!modal.open) modal.showModal();
  }
};

const touchCapable = navigator.maxTouchPoints > 0 || matchMedia('(any-pointer: coarse)').matches;
const haptics = createHaptics(touchCapable && typeof navigator.vibrate === 'function'
  ? pattern => (pattern && navigator.userActivation?.hasBeenActive === false ? false : navigator.vibrate(pattern))
  : null);
const sound = createSound();
const music = createToyMusic(() => {
  const player = new Audio();
  return {
    set src(path) { player.src = document.getElementById(path).textContent.trim(); },
    set loop(value) { player.loop = value; },
    set volume(value) { player.volume = value; },
    onEnded(fn) { player.onended = fn; }, onError(fn) { player.onerror = fn; },
    play() { player.play().catch(() => player.onerror?.()); },
    stop() { player.pause(); },
    destroy() { player.onended = player.onerror = null; player.removeAttribute('src'); player.load(); }
  };
});
const feedback = {
  haptics, finish: music.finish,
  unlock() { music.unlock(); return sound.unlock(); },
  setSound(value) { sound.setEnabled(value); music.setSound(value); },
  beginTouch: sound.beginTouch, endTouch: sound.endTouch,
  play(kind, strength, pan, toy, source) {
    sound.play(kind, strength, pan, toy);
    haptics.play(kind, strength, source);
  },
  stop() { sound.stop(); haptics.stop(); music.stop(); },
  dispose() { sound.dispose(); haptics.stop(); music.dispose(); }
};

const listeners = new Map();
for (const name of ['TouchStart', 'TouchMove', 'TouchEnd', 'TouchCancel', 'WindowResize', 'Hide', 'Show']) {
  const group = new Set();
  listeners.set(name, group);
  hostApi['on' + name] = fn => group.add(fn);
  hostApi['off' + name] = fn => group.delete(fn);
}
function emit(name, event) {
  let handled = false;
  for (const fn of listeners.get(name)) if (fn(event)) handled = true;
  return handled;
}

const pointers = new Set();
function changed(event) {
  const rect = canvas.getBoundingClientRect();
  return {changedTouches: [{identifier: event.pointerId, pointerType: event.pointerType, isPrimary: event.isPrimary,
    clientX: event.clientX - rect.left, clientY: event.clientY - rect.top}]};
}
function cancelPointers() {
  if (!pointers.size) return;
  const ids = [...pointers];
  pointers.clear();
  emit('TouchCancel', {changedTouches: ids.map(identifier => ({identifier}))});
  for (const id of ids) {
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
}
canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointers.has(event.pointerId)) return;
  if (!emit('TouchStart', changed(event))) return;
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  pointers.add(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (pointers.has(event.pointerId)) emit('TouchMove', changed(event));
});
canvas.addEventListener('pointerup', event => {
  if (pointers.delete(event.pointerId)) emit('TouchEnd', changed(event));
});
for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (pointers.delete(event.pointerId)) emit('TouchCancel', changed(event));
  });
}
window.addEventListener('blur', () => { cancelPointers(); feedback.stop(); });

function setVisible(visible) {
  if (!visible) cancelPointers();
  emit(visible ? 'Show' : 'Hide');
}
document.addEventListener('visibilitychange', () => setVisible(!document.hidden));
window.addEventListener('pagehide', () => setVisible(false));
window.addEventListener('pageshow', () => setVisible(!document.hidden));
new ResizeObserver(() => {
  cancelPointers();
  emit('WindowResize');
}).observe(canvas);

// Only the injected host speaks the controller's platform interface. The
// renderer, image decoding, audio, and input all run in the real browser.
createWechatGame({canvas, wx: hostApi, getWindowInfo}, createStage, loadModel, feedback);
if (document.hidden) setVisible(false);
