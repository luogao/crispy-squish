import { Vector4 } from 'three';

export function peelCount(grip, due) {
  if (!grip.peeled) return 1;
  const step = Math.round((due - grip.coating.firstPeel) / grip.coating.interval);
  return grip.coating.cascade[step] ?? 4;
}

export function peachFeedback(core, shell, reducedMotion) {
  const touches = [new Vector4(0,0,0,0),new Vector4(0,0,0,0)];
  const fox = {ear:0, wink:false};
  core.material.userData.fox = fox;
  shell.material.userData.peachTouches = touches;
  let until = 0;
  return {
    get sleepAt() { return fox.wink ? until : Infinity; },
    release(now) { until = now + 1.25; },
    clear() {
      until = 0;
      fox.wink = false;
      fox.ear = 0;
      for (const touch of touches) touch.w = 0;
    },
    update(grips, now, dt) {
      let index = 0, bend = 0;
      for (const grip of grips.values()) {
        if (grip.tail) bend = Math.max(bend, Math.min(1,.33 + grip.force));
        if (grip.onSoft || grip.peeled) continue;
        const p = grip.contact;
        touches[index++].set(p.x,p.y,p.z, .23 + grip.force*.26);
      }
      while (index < touches.length) touches[index++].w = 0;
      if (bend) until = 0;
      fox.wink = now < until;
      if (!reducedMotion) {
        fox.ear += (bend-fox.ear) * (1 - Math.exp(-24*dt));
        if (Math.abs(fox.ear-bend) < .003) fox.ear = bend;
      }
      return !reducedMotion && fox.ear !== bend;
    }
  };
}
