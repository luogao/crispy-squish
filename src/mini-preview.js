import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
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
      if (asset) image.setAttribute('src', asset.textContent.trim());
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

const hostApi = {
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
let pointerType;
const feedback = {
  haptics, unlock: sound.unlock, setSound: sound.setEnabled,
  beginTouch: sound.beginTouch, endTouch: sound.endTouch,
  play(kind, strength, pan, toy, source) {
    sound.play(kind, strength, pan, toy);
    haptics.play(kind, strength, source === 'touch' ? pointerType : source);
  },
  stop() { sound.stop(); haptics.stop(); },
  dispose() { sound.dispose(); haptics.stop(); }
};

const listeners = new Map();
for (const name of ['TouchStart', 'TouchMove', 'TouchEnd', 'TouchCancel', 'WindowResize', 'Hide', 'Show']) {
  const group = new Set();
  listeners.set(name, group);
  hostApi['on' + name] = fn => group.add(fn);
  hostApi['off' + name] = fn => group.delete(fn);
}
function emit(name, event) {
  for (const fn of listeners.get(name)) fn(event);
}

let pointer = null;
function changed(event) {
  const rect = canvas.getBoundingClientRect();
  return {changedTouches: [{identifier: event.pointerId, clientX: event.clientX - rect.left,
    clientY: event.clientY - rect.top}]};
}
function cancelPointer() {
  if (pointer === null) return;
  const id = pointer;
  pointer = null;
  emit('TouchCancel', {changedTouches: [{identifier: id}]});
  if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}
canvas.addEventListener('pointerdown', event => {
  if (pointer !== null || !event.isPrimary || event.button !== 0) return;
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  pointer = event.pointerId;
  pointerType = event.pointerType;
  emit('TouchStart', changed(event));
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer) emit('TouchMove', changed(event));
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer) return;
  pointer = null;
  emit('TouchEnd', changed(event));
});
for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => { if (event.pointerId === pointer) cancelPointer(); });
}
window.addEventListener('blur', () => { cancelPointer(); feedback.stop(); });

function setVisible(visible) {
  if (!visible) cancelPointer();
  emit(visible ? 'Show' : 'Hide');
}
document.addEventListener('visibilitychange', () => setVisible(!document.hidden));
window.addEventListener('pagehide', () => setVisible(false));
window.addEventListener('pageshow', () => setVisible(!document.hidden));
new ResizeObserver(() => {
  cancelPointer();
  emit('WindowResize');
}).observe(canvas);

// Only the injected host speaks the controller's platform interface. The
// renderer, image decoding, audio, and input all run in the real browser.
createWechatGame({canvas, wx: hostApi, getWindowInfo}, createStage, loadModel, feedback);
if (document.hidden) setVisible(false);
