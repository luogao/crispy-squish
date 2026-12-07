const random = (min, max) => min + Math.random() * (max - min);
const tau = Math.PI * 2;
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
export const levels = {tap: 0.46, crack: 0.63, soft: 0.55, rub: 0.38, release: 0.25};
export const intervals = {tap: 0.036, crack: 0.048, soft: 0.095, rub: 0.079, release: 0.060};
const materials = {
  berry:   {shellPitch: 1.03, corePitch: 1.00, grain: 0.84},
  custard: {shellPitch: 0.88, corePitch: 0.83, grain: 0.62},
  matcha:  {shellPitch: 1.13, corePitch: 0.94, grain: 1.15},
};

// A thin shell has a very short damped body resonance under the dry noise of its edge.
function shellImpulse(samples, rate, start, amplitude, pitch, grit, decay, random) {
  const offset = Math.round(start * rate);
  const count = Math.min(Math.ceil(decay * 7 * rate), samples.length - offset);
  const edgeCutoff = 1 - Math.exp(-tau * (2500 + grit * 3300) / rate);
  const bodyCutoff = 1 - Math.exp(-tau * 450 / rate);
  let low = 0, edge = 0;
  for (let i = 0; i < count; i++) {
    const t = i / rate;
    const noise = random(-1, 1);
    low += bodyCutoff * (noise - low);
    edge += edgeCutoff * (noise - edge);
    const attack = 1 - Math.exp(-t / 0.00042);
    const snap = (edge - low) * (0.75 + grit) * Math.exp(-t / (decay * 0.72));
    const skin = (0.33 * Math.sin(tau * pitch * t)
      + 0.17 * Math.sin(tau * pitch * 1.73 * t + 0.64)) * Math.exp(-t / decay);
    const body = 0.23 * Math.sin(tau * pitch * 0.34 * t) * Math.exp(-t / (decay * 1.7));
    samples[offset + i] += amplitude * attack * (snap + skin + body);
  }
}

function fracture(samples, rate, tier, material, random) {
  const pitch = material.shellPitch;
  if (tier === 0) {
    shellImpulse(samples, rate, 0, 0.78, random(1450, 1900) * pitch, 0.65, 0.0020, random);
    shellImpulse(samples, rate, random(0.007, 0.013), 0.12, 1540 * pitch, 0.55, 0.0015, random);
    return;
  }
  shellImpulse(samples, rate, 0, 0.92, random(940, 1450) * pitch, 0.92, 0.0045, random);
  let onset = random(0.007, 0.016);
  for (let i = 0; i < tier; i++) {
    shellImpulse(samples, rate, onset, random(0.46, 0.71), random(1000, 1900) * pitch, 0.93, 0.0039, random);
    onset += random(0.010, 0.025);
  }
  // Tiny detached flakes lose energy and settle at uneven intervals.
  const flakes = tier * 2 + 1;
  for (let i = 0; i < flakes; i++) {
    const size = (1 - i / flakes) * random(0.12, 0.32) * material.grain;
    shellImpulse(samples, rate, onset, size, random(1650, 2450) * pitch, 0.75, 0.0027, random);
    onset += random(0.007, 0.022);
  }
}

function softContact(samples, rate, kind, material, random) {
  let phase = 0, low = 0, grains = 0, drag = 0, nextGrain = 0;
  const isRub = kind === 'rub';
  const release = kind === 'release';
  const pitch = random(134, 156) * material.corePitch;
  const lowCut = 1 - Math.exp(-tau * 370 * material.corePitch / rate);
  const gritCut = 1 - Math.exp(-tau * (900 + material.grain * 630) / rate);
  const frictionDecay = Math.exp(-1 / (0.009 * rate));
  for (let i = 0; i < samples.length; i++) {
    const u = i / samples.length;
    const noise = random(-1, 1);
    low += lowCut * (noise - low);
    grains += gritCut * (noise - grains);
    if (i >= nextGrain) {
      drag = random(0.25, 1.0);
      nextGrain += Math.ceil(random(0.005, 0.023) * rate);
    }
    drag *= frictionDecay;
    const envelope = Math.sin(Math.PI * u) ** 1.15 * (1 - 0.52 * u);
    if (isRub) {
      samples[i] = envelope * ((0.3 + 0.85 * drag) * low + (grains - low) * (0.06 + 1.25 * drag) * material.grain);
    } else if (release) {
      // A short dry lift of the fingertip from putty that stays where it was pressed.
      samples[i] = envelope * Math.exp(-u * 1.8) * (low * 1.7 + (grains - low) * (0.5 + drag));
    } else {
      phase += tau * pitch * (1.42 - u * 0.71) / rate;
      const body = Math.sin(phase + 0.34 * Math.sin(1.8 * phase)) * Math.exp(-u * 3.3);
      samples[i] = envelope * (0.82 * low + 0.46 * drag * (grains - low) + body * 0.39);
    }
  }
}

export function gestureSamples(rate, kind, tier, flavor, randomRange = random) {
  const material = materials[flavor] || materials.berry;
  const duration = {tap: 0.038, crack: [0.035, 0.15, 0.22][tier], soft: 0.190, rub: 0.128, release: 0.113}[kind];
  const samples = new Float32Array(Math.ceil(rate * duration));
  if (kind === 'tap') shellImpulse(samples, rate, 0, 0.82, randomRange(870, 1180) * material.shellPitch, 0.23, 0.0036, randomRange);
  else if (kind === 'crack') fracture(samples, rate, tier, material, randomRange);
  else softContact(samples, rate, kind, material, randomRange);
  return samples;
}

function makeGesture(context, kind, tier, flavor) {
  const rate = Math.min(context.sampleRate, 32000);
  const samples = gestureSamples(rate, kind, tier, flavor);
  const buffer = context.createBuffer(1, samples.length, rate);
  buffer.getChannelData(0).set(samples);
  return buffer;
}

export function createSound() {
  let enabled = true, disposed = false;
  let context, master, compressor, pending, resuming, touch;
  let contactDeadline = 0, resumedWithGesture = false, wasRunning = false;
  const voices = new Set();
  const takes = new Map();
  const last = new Map();
  const hidden = () => globalThis.document?.hidden === true;

  function clear(immediate) {
    touch = null;
    pending = null;
    contactDeadline = 0;
    last.clear();
    if (!context) return;
    const now = context.currentTime;
    for (const voice of voices) {
      if (immediate || context.state !== 'running') {
        voice.source.stop(now);
        voice.source.disconnect();
        voice.gain.disconnect();
        voice.panner?.disconnect();
        voices.delete(voice);
      } else if (!voice.fading) {
        voice.fading = true;
        voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
        voice.gain.gain.linearRampToValueAtTime(0, now + 0.004);
        voice.source.stop(now + 0.005);
      }
    }
  }

  function handleVisibility() {
    if (hidden()) clear(true);
  }
  function handleContextChange() {
    const running = context.state === 'running';
    if (!running && (wasRunning || context.state !== 'suspended')) clear(true);
    wasRunning = running;
  }

  function beginTouch() {
    pending = null;
    touch = enabled && !disposed && !hidden() ? {heard: false, result: null} : null;
  }

  function endTouch() {
    if (!touch) return;
    if (!touch.heard && touch.result) {
      // This is a single feedback for lifting the finger. Its expiry starts now.
      pending = {args: touch.result.args, at: performance.now()};
    }
    touch = null;
    return unlock(true);
  }

  function flushPending() {
    if (!context || context.state !== 'running') return;
    const candidate = touch?.result ?? pending;
    pending = null;
    if (candidate && performance.now() - candidate.at < 150) play(...candidate.args);
  }

  function unlock(onLift = false) {
    if (!enabled || disposed || hidden()) return;
    try {
      if (!context) {
        const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!Audio) return;
        context = new Audio({latencyHint: 'interactive'});
        master = context.createGain();
        master.gain.value = 0.78;
        compressor = context.createDynamicsCompressor();
        compressor.threshold.value = -13;
        compressor.knee.value = 6;
        compressor.ratio.value = 7;
        compressor.attack.value = 0.002;
        compressor.release.value = 0.065;
        master.connect(compressor).connect(context.destination);
        wasRunning = context.state === 'running';
        context.addEventListener('statechange', handleContextChange);
        globalThis.document?.addEventListener('visibilitychange', handleVisibility);
      }
      if (context.state === 'running') {
        flushPending();
        return;
      }
      contactDeadline = performance.now() + 150;
      const activated = globalThis.navigator?.userActivation?.isActive === true;
      if (!resuming || onLift === true || (activated && !resumedWithGesture)) {
        // Some browsers authorize sound only in pointerup. Retry inside that event,
        // even while the first resume call is still waiting on browser permission.
        resumedWithGesture = activated;
        const attempt = context.resume().then(flushPending).catch(() => {}).finally(() => {
          if (resuming === attempt) resuming = null;
        });
        resuming = attempt;
      }
      return resuming;
    } catch {
      // Gesture or hardware audio support varies. Interactions can continue silently.
    }
  }

  function play(kind, strength = 0.6, pan = 0, toy = 'berry') {
    if (!enabled || disposed || !context || hidden() || !Object.hasOwn(levels, kind)) return;
    const force = Number.isFinite(strength) ? clamp(strength, 0, 1) : 0.6;
    // The real release can occur just before window's pointerup listener. A
    // newly running device must not let that release mask the still-unheard crack.
    if (kind === 'release' && touch?.result && !touch.heard) return;
    if (context.state !== 'running') {
      const firstContact = kind === 'tap' || kind === 'soft';
      if (touch) {
        const previous = touch.result;
        const strongestCrack = kind === 'crack' && (!previous || previous.args[0] !== 'crack' || force > previous.args[1]);
        if (!touch.heard && ((!previous && firstContact) || strongestCrack)) {
          touch.result = {at: performance.now(), args: [kind, force, pan, toy]};
        }
      } else if (resuming && !pending && performance.now() < contactDeadline && firstContact) {
        pending = {at: performance.now(), args: [kind, force, pan, toy]};
      }
      return;
    }
    const now = context.currentTime;
    if (voices.size >= 8 || now - (last.get(kind) ?? -Infinity) < intervals[kind]) return;
    last.set(kind, now);
    const tier = kind !== 'crack' || force < 0.40 ? 0 : force < 0.72 ? 1 : 2;
    const flavor = Object.hasOwn(materials, toy) ? toy : 'berry';
    const key = [flavor, kind, tier, Math.floor(Math.random() * 2)].join('/');
    if (!takes.has(key)) takes.set(key, makeGesture(context, kind, tier, flavor));

    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = takes.get(key);
    source.playbackRate.value = random(0.94, 1.06);
    gain.gain.value = levels[kind] * (0.39 + force * 0.61);
    source.connect(gain);
    const panner = context.createStereoPanner?.();
    if (panner) {
      // Leave signal in both ears even at the far edge, with phase-safe mono downmix.
      panner.pan.value = Number.isFinite(pan) ? clamp(pan, -1, 1) * 0.76 : 0;
      gain.connect(panner).connect(master);
    } else gain.connect(master);
    const voice = {source, gain, panner, fading: false};
    voices.add(voice);
    source.onended = () => {
      voices.delete(voice);
      source.disconnect();
      gain.disconnect();
      panner?.disconnect();
    };
    source.start(now);
    wasRunning = true;
    if (touch) {
      touch.heard = true;
      touch.result = null;
    }
  }

  function stop() { clear(hidden()); }
  function setEnabled(value) {
    enabled = Boolean(value);
    if (!enabled) clear(true);
    if (master && !disposed) master.gain.value = enabled ? 0.78 : 0;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    clear(true);
    takes.clear();
    if (context) {
      globalThis.document?.removeEventListener('visibilitychange', handleVisibility);
      context.removeEventListener('statechange', handleContextChange);
      master.disconnect();
      compressor.disconnect();
      context.close().catch(() => {});
    }
  }

  return {unlock, beginTouch, endTouch, setEnabled, play, stop, dispose};
}
