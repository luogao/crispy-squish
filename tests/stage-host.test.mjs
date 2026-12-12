import test from 'node:test';
import assert from 'node:assert/strict';
import {browserStageHost} from '../src/stage-host.js';

test('网页从画布接收两指，离开画布仍转发移动、松开和取消，舞台外保留原生缩放', t => {
  const canvas = Object.assign(new EventTarget(), {style:{}});
  const viewport = new EventTarget();
  globalThis.window = viewport;
  globalThis.document = new EventTarget();
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  t.after(() => { delete globalThis.ResizeObserver; delete globalThis.document; delete globalThis.window; });

  const received = [];
  const record = name => event => received.push([name,event.pointerId,event.isPrimary]);
  const unbind = browserStageHost(canvas).bind({
    down:record('down'), move:record('move'), lift:record('up'), cancelledPointer:record('cancel'),
    setVisible:visible => received.push(['visible',visible]), blur:() => received.push(['blur']), onResize() {},
  });
  function pointer(target, type, id) {
    target.dispatchEvent(Object.assign(new Event(type), {pointerId:id, isPrimary:id===1}));
  }
  pointer(viewport,'pointerdown',3);
  pointer(canvas,'pointerdown',1);
  pointer(canvas,'pointerdown',2);
  pointer(viewport,'pointermove',2);
  pointer(viewport,'pointerup',1);
  pointer(viewport,'pointercancel',2);
  pointer(canvas,'lostpointercapture',2);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  viewport.dispatchEvent(new Event('blur'));
  assert.deepEqual(received, [
    ['down',1,true],['down',2,false],['move',2,false],['up',1,true],['cancel',2,false],
    ['cancel',2,false],['visible',false],['blur'],
  ]);
  assert.equal(canvas.style.touchAction,'none');
  for (const type of ['gesturestart','gesturechange']) {
    assert.equal(canvas.dispatchEvent(new Event(type,{cancelable:true})),false);
    assert.equal(viewport.dispatchEvent(new Event(type,{cancelable:true})),true);
  }
  unbind();
  pointer(viewport,'pointerup',2);
  assert.equal(received.length,8);
});
