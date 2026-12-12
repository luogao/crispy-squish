const random = (min, max) => min + Math.random() * (max - min);
const tau = Math.PI * 2;
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
export const levels = {tap: 0.46, crack: 0.63, soft: 0.55, rub: 0.38, release: 0.25};
const intervals = {tap: 0.036, crack: 0.048, soft: 0.095, rub: 0.079, release: 0.060};
const materials = {
  berry:   {shellPitch: 1.03, corePitch: 1.00, grain: 0.84},
  custard: {shellPitch: 0.88, corePitch: 0.83, grain: 0.62},
  matcha:  {shellPitch: 1.13, corePitch: 0.94, grain: 1.15},
  mandarin: {shellPitch: 0.97, corePitch: 0.92, grain: 0.78},
  peach: {shellPitch: 0.91, corePitch: 0.80, grain: 0.57},
  strawberry: {shellPitch: 1.11, corePitch: 1.05, grain: 1.02},
  sugar: {shellPitch: 1.58, corePitch: 1, grain: 1.42},
  chocolate: {shellPitch: 0.65, corePitch: 1, grain: 0.48},
};

// WebAudio and native WAVs share one timing rule. A weak stress tick may
// precede an actual break by less than one frame of a fast pinch. Only a
// second break, not that tick, should suppress another full-strength snap.
export function takeGesture(last, now, kind, force) {
  const score = kind === 'crack' && force < .40;
  if (now - (last.get(kind) ?? -Infinity) < intervals[kind]) return -1;
  if (score && now - (last.get('score') ?? -Infinity) < intervals.crack) return -1;
  last.set(score ? 'score' : kind, now);
  return kind !== 'crack' || score ? 0 : force < .72 ? 1 : 2;
}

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
  // A short, low bite under the bright edge, then an uneven double snap.
  // The harder sugar shell breaks closer together than soft cocoa.
  const brittle = Math.min(1.3, material.grain);
  shellImpulse(samples, rate, 0, .92, random(1100, 1480)*pitch, 1.03, .0038, random);
  shellImpulse(samples, rate, .003, .54, random(470, 670)*pitch, .38, .0064, random);
  let onset = .013 + .006*(1.3-brittle);
  for (let i=0; i<=tier; i++) {
    shellImpulse(samples, rate, onset, (.77-.14*i), random(970, 1880)*pitch, .96, .0042, random);
    onset += random(.009,.021);
  }
  // A handful of increasingly small splinters, within one pre-mixed voice.
  const flakes = tier * 2 + 2;
  for (let i = 0; i < flakes; i++) {
    const size = (1 - i / flakes) * random(.25,.46) * (.48 + .53*brittle);
    shellImpulse(samples, rate, onset, size, random(1650, 2450)*pitch, .83, .0029, random);
    onset += random(.009,.016);
  }
  // Preserve some headroom for the stereo mix and the 16-bit fallback.
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    samples[i] = v / Math.sqrt(1 + v*v);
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

// The browser plays these samples directly. The mini game ships the same notes as local WAVs.
export function musicBoxSamples(rate, duration, notes) {
  const samples = new Float32Array(Math.ceil(duration * rate));
  for (const [onset, hz, decay] of notes) {
    const offset = Math.round(onset * rate);
    const count = Math.min(samples.length - offset, Math.ceil(decay * 6 * rate));
    for (let i = 0; i < count; i++) {
      const t = i / rate, phase = tau * hz * t;
      samples[offset+i] += .5 * (1-Math.exp(-t/.009)) * Math.exp(-t/decay) *
        (Math.sin(phase) + .16*Math.sin(phase*2)*Math.exp(-t/.13));
    }
  }
  return samples;
}

// [onset, pitch in Hz, decay] for the small object discovered inside each toy.
const revealTones = {
  berry:       {file:'last-flake-berry',      duration:.50, notes:[[0,1318.51,.038],[.105,1760,.061]]},
  custard:     {file:'last-flake-custard',    duration:.49, notes:[[0,392,.052],[.17,523.25,.045]]},
  matcha:      {file:'last-flake-matcha',     duration:.55, notes:[[0,1046.50,.082]]},
  mandarin:    {file:'last-flake-mandarin',   duration:.81, notes:[[0,349.23,.095],[.16,261.63,.105]]},
  peach:       {file:'last-flake',            duration:.90, notes:[[0,523.25,.10],[.12,659.25,.11],[.24,783.99,.13]]},
  strawberry:  {file:'last-flake-strawberry', duration:.61, notes:[[0,587.33,.038],[.082,698.46,.036],[.20,987.77,.065]]}
};
export function revealTone(toy) {
  return Object.prototype.hasOwnProperty.call(revealTones, toy) ? revealTones[toy] : revealTones.peach;
}

export function lastFlakeSamples(rate, toy) {
  const {duration, notes} = revealTone(toy);
  return musicBoxSamples(rate, duration, notes);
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
    if (voices.size >= 8) return;
    const tier = takeGesture(last, context.currentTime, kind, force);
    if (tier < 0) return;
    const flavor = Object.hasOwn(materials, toy) ? toy : 'berry';
    const key = [flavor, kind, tier, Math.floor(Math.random() * 2)].join('/');
    if (!takes.has(key)) takes.set(key, makeGesture(context, kind, tier, flavor));

    playBuffer(takes.get(key), levels[kind] * (0.39 + force * 0.61), random(0.94, 1.06), pan);
    if (touch) {
      touch.heard = true;
      touch.result = null;
    }
  }

  function playBuffer(buffer, volume, rate, pan) {
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    gain.gain.value = volume;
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
    source.start(context.currentTime);
    wasRunning = true;
  }

  function finish(toy) {
    if (!enabled || disposed || hidden() || context?.state !== 'running') return;
    const key = revealTone(toy).file;
    if (!takes.has(key)) {
      const rate = Math.min(context.sampleRate, 16000);
      const samples = lastFlakeSamples(rate, toy);
      const buffer = context.createBuffer(1, samples.length, rate);
      buffer.getChannelData(0).set(samples);
      takes.set(key, buffer);
    }
    playBuffer(takes.get(key), .32, 1, 0);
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

  return {unlock, beginTouch, endTouch, setEnabled, play, finish, stop, dispose};
}
