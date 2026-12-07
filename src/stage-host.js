export function browserStageHost(canvas) {
  return {
    bounds: () => canvas.getBoundingClientRect(),
    getWindowInfo: () => ({ pixelRatio: window.devicePixelRatio }),
    bind({ down, move, lift, cancelledPointer, setVisible, blur, onResize }) {
      canvas.style.touchAction = 'none';
      const listeners = new AbortController();
      const listen = (target, type, fn) => target.addEventListener(type, fn, { signal: listeners.signal });
      listen(canvas, 'pointerdown', down);
      listen(canvas, 'pointermove', move);
      listen(canvas, 'pointerup', lift);
      listen(canvas, 'pointercancel', cancelledPointer);
      listen(canvas, 'lostpointercapture', cancelledPointer);
      listen(document, 'visibilitychange', () => setVisible(!document.hidden));
      listen(window, 'blur', blur);
      const observer = new ResizeObserver(onResize);
      observer.observe(canvas);
      return () => {
        listeners.abort();
        observer.disconnect();
      };
    }
  };
}
