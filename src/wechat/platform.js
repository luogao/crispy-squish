function fill(target, values) {
  for (const [key, value] of Object.entries(values)) {
    if (target[key] === undefined && value !== undefined) target[key] = value;
  }
}

function events() {
  const listeners = new Map();
  return {
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
    dispatchEvent(event) {
      for (const fn of listeners.get(event.type) || []) fn.call(this, event);
    }
  };
}

// GLTFLoader decodes UTF-8 JSON and constructs an AbortController even for local binary data.
class Utf8Decoder {
  decode(input = new Uint8Array()) {
    const bytes = ArrayBuffer.isView(input)
      ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      : new Uint8Array(input);
    let text = '';
    for (const byte of bytes) text += '%' + byte.toString(16).padStart(2, '0');
    return decodeURIComponent(text);
  }
}

class LocalAbortController {
  constructor() { this.signal = { ...events(), aborted: false }; }
  abort() {
    if (this.signal.aborted) return;
    this.signal.aborted = true;
    this.signal.dispatchEvent({ type: 'abort' });
  }
}

export function installWechatEnvironment(wx, gameGlobal, root = globalThis) {
  const canvas = wx.createCanvas();
  let info;
  function getWindowInfo() {
    info = wx.getWindowInfo?.() || wx.getSystemInfoSync();
    return info;
  }
  getWindowInfo();
  const window = root.window || gameGlobal.window || gameGlobal;
  const createImage = function () { return wx.createImage(); };
  const document = {
    ...events(),
    createElement(name) {
      if (name === 'img') return wx.createImage();
      if (name === 'canvas') return wx.createOffscreenCanvas?.({ type: '2d', width: 1, height: 1 }) || wx.createCanvas();
      throw new Error('微信小游戏不支持该元素 ' + name);
    }
  };
  const start = Date.now();
  const performance = root.performance || gameGlobal.performance || { now: () => Date.now() - start };
  const device = wx.getDeviceInfo?.() || info;
  const platform = [device.model, device.system, 'MicroMessenger'].filter(Boolean).join(' ');
  const nativeRaf = gameGlobal.requestAnimationFrame || canvas.requestAnimationFrame?.bind(canvas);
  const nativeCaf = gameGlobal.cancelAnimationFrame || canvas.cancelAnimationFrame?.bind(canvas);
  const globals = {
    window, self: window, globalThis: root,
    document: root.document || gameGlobal.document || document,
    navigator: root.navigator || gameGlobal.navigator || { userAgent: platform, maxTouchPoints: 10 },
    Image: gameGlobal.Image || createImage, TextDecoder: root.TextDecoder || Utf8Decoder,
    AbortController: root.AbortController || LocalAbortController, performance,
    setTimeout, clearTimeout,
    requestAnimationFrame: root.requestAnimationFrame || nativeRaf || (fn => setTimeout(() => fn(performance.now()), 16)),
    cancelAnimationFrame: root.cancelAnimationFrame || nativeCaf || clearTimeout,
    devicePixelRatio: info.pixelRatio || 1
  };
  for (const target of new Set([gameGlobal, root, window])) fill(target, globals);
  fill(window, events());
  fill(canvas, {
    ...events(), style: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: info.windowWidth, height: info.windowHeight,
      right: info.windowWidth, bottom: info.windowHeight })
  });
  if (canvas.clientWidth === undefined) Object.defineProperty(canvas, 'clientWidth', { get: () => info.windowWidth });
  if (canvas.clientHeight === undefined) Object.defineProperty(canvas, 'clientHeight', { get: () => info.windowHeight });
  return { wx, canvas, getWindowInfo };
}
