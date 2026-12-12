export function browserStageHost(canvas) {
  return {
    bounds: () => canvas.getBoundingClientRect(),
    getWindowInfo: () => ({ pixelRatio: window.devicePixelRatio }),
    bind({ down, move, lift, cancelledPointer, setVisible, blur, onResize }) {
      canvas.style.touchAction = 'none';
      const listeners = new AbortController();
      const listen = (target, type, fn, options) => target.addEventListener(type, fn, { signal: listeners.signal, ...options });
      listen(canvas, 'pointerdown', down);
      // Only the canvas starts a gesture. Finish each pointer even if it leaves
      // the table or capture is unavailable. The stage owns the accepted IDs.
      listen(window, 'pointermove', move, {capture:true});
      listen(window, 'pointerup', lift, {capture:true});
      listen(window, 'pointercancel', cancelledPointer, {capture:true});
      listen(canvas, 'lostpointercapture', cancelledPointer);
      // Safari also exposes a native gesture on a pinch. Keep document zoom
      // available everywhere else on the page.
      for (const type of ['gesturestart', 'gesturechange']) {
        listen(canvas, type, event => event.preventDefault(), {passive:false});
      }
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
