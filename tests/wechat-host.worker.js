// A DOM-free test host. Transfer the real WebGL drawing canvas back to the page
// compositor, so screenshots exercise the same game.js that ships to WeChat.
self.onmessage = async ({data}) => {
  const {surface, modules, base} = data;
  const notify = (type, value) => self.postMessage({type, value});
  self.addEventListener('error', event => notify('fault', event.message));
  self.addEventListener('unhandledrejection', event => notify('fault', String(event.reason?.stack || event.reason)));
  const listeners = new Map(), mounted = new Set(), storage = new Map();
  const info = {windowWidth:390, windowHeight:760, pixelRatio:1, screenWidth:390, screenHeight:760,
    platform:'android', system:'Android', language:'zh_CN', version:'8.0', SDKVersion:'3.7.0',
    safeArea:{left:0, top:24, right:390, bottom:740, width:390, height:716}};
  const root = new URL(base);
  async function packaged(file) {
    const path = file.replace(/^\//, '');
    const group = /^toys\/([^/]+)\//.exec(path)?.[1];
    if (group && !mounted.has(group)) throw new Error('Subpackage is not mounted: ' + group);
    const response = await fetch(new URL(path, root));
    if (!response.ok) throw new Error(path + ' ' + response.status);
    return response;
  }
  function wxImage() {
    const canvas = new OffscreenCanvas(1,1);
    let name = '';
    Object.defineProperty(canvas, 'src', {
      get: () => name,
      set(path) {
        name = path;
        packaged(path).then(res => res.blob()).then(blob => createImageBitmap(blob)).then(bitmap => {
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          canvas.getContext('2d').drawImage(bitmap,0,0);
          bitmap.close();
          notify('image', path);
          canvas.onload?.({target:canvas});
        }).catch(error => { notify('imageFailure', String(error)); canvas.onerror?.(error); });
      }
    });
    return canvas;
  }
  const originalText = OffscreenCanvasRenderingContext2D.prototype.fillText;
  OffscreenCanvasRenderingContext2D.prototype.fillText = function(value,...args) {
    if (/^(?:已捏 |脆壳 \d|加载失败|草莓兔兔 ·|布丁小熊 ·|抹茶团子猫 ·)/.test(value)) notify('hud',value);
    return originalText.call(this,value,...args);
  };
  const fs = {readFile({filePath,success,fail}) {
    packaged(filePath).then(res => res.arrayBuffer()).then(data => success({data})).catch(fail);
  }};
  let first = true;
  let lastModal, loseContext;
  const wx = {
    env:{USER_DATA_PATH:'wxfile://test'}, getFileSystemManager: () => fs,
    getWindowInfo: () => info, getSystemInfoSync: () => info, getDeviceInfo: () => info,
    getAppBaseInfo: () => info, getPerformance: () => performance,
    getMenuButtonBoundingClientRect: () => ({top:28, bottom:60, left:285, right:380}),
    createCanvas() { if (first) { first = false; return surface; } return new OffscreenCanvas(1,1); },
    createOffscreenCanvas({width,height}) { return new OffscreenCanvas(width,height); },
    createInnerAudioContext() {
      let ended, error;
      return {
        onEnded(fn) { ended=fn; }, onError(fn) { error=fn; }, stop() {}, destroy() {},
        play() {
          packaged(this.src).then(r=>r.arrayBuffer()).then(data=>{
            if (new DataView(data).getUint32(0)!==0x52494646) throw Error('Missing WAV header');
            notify('clip',this.src); ended?.();
          }).catch(e=>{ notify('fault',String(e)); error?.(e); });
        }
      };
    },
    createImage: wxImage, setStorageSync: (k,v) => storage.set(k,v), getStorageSync:k => storage.get(k),
    vibrateShort(opt) { notify('pulse', opt.type || 'default'); opt.success?.({}); },
    showModal(opt) { lastModal=opt; notify('modal', opt.content); }, showToast(opt) { notify('toast', opt.title); },
    loadSubpackage({name,success}) { mounted.add(name); notify('subpackage',name); queueMicrotask(success); return {}; }
  };
  for (const event of ['TouchStart','TouchMove','TouchEnd','TouchCancel','WindowResize','Hide','Show',
    'AudioInterruptionBegin','AudioInterruptionEnd','MemoryWarning','Error','WebGLContextLost','WebGLContextRestored']) {
    const handlers = new Set();
    listeners.set(event, handlers);
    wx['on'+event] = fn => handlers.add(fn);
    wx['off'+event] = fn => handlers.delete(fn);
  }
  const cache = new Map();
  const require = key => {
    const id = key.replace(/^\.\//,'').replace(/\.js$/,'') + '.js';
    if (cache.has(id)) return cache.get(id).exports;
    if (!Object.hasOwn(modules,id)) throw new Error('Missing packaged module ' + key);
    const module = {exports:{}};
    cache.set(id,module);
    new Function('require','module','exports','window','document','Image',modules[id])(require,module,module.exports,undefined,undefined,undefined);
    return module.exports;
  };
  self.wx = wx;
  self.GameGlobal = self;
  self.onmessage = ({data:{event, point}}) => {
    if (event === 'LoseContext') {
      loseContext = (surface.getContext('webgl2') || surface.getContext('webgl')).getExtension('WEBGL_lose_context');
      loseContext.loseContext();
      return;
    }
    if (event === 'RestoreContext') { loseContext.restoreContext(); return; }
    if (event === 'ConfirmModal') { lastModal?.success?.({confirm:true}); return; }
    const changedTouches = point ? [{identifier:1,clientX:point[0],clientY:point[1],pageX:point[0],pageY:point[1]}] : [];
    for (const fn of listeners.get(event) || []) fn({changedTouches,touches: /Start|Move/.test(event) ? changedTouches : []});
  };
  try { require('./game.js'); } catch (error) { notify('fault', String(error.stack || error)); }
};
