import {createToyMusic} from '../toy-music.js';
import {gestureSamples, levels, takeGesture} from '../sound.js';
import {createHaptics} from '../haptics.js';

export function createWechatFeedback(wx, now = Date.now) {
  const music = createToyMusic(() => wx.createInnerAudioContext?.());
  const voices = new Set(), samples = new Map(), last = new Map();
  let context, attempted = false, synthSupported = true, sound = true;
  const haptics = createHaptics(wx.vibrateShort ? pattern => {
    if (pattern) wx.vibrateShort({type: Array.isArray(pattern) ? 'heavy' : pattern >= 16 ? 'medium' : 'light'});
    return true;
  } : null, now);

  function unlock() {
    if (!sound) return;
    music.unlock();
    if (!attempted) {
      attempted = true;
      try { context = wx.createWebAudioContext?.(); } catch { /* Use packaged samples. */ }
    }
    if (context?.state === 'suspended') {
      try { context.resume?.()?.catch?.(() => {}); } catch { /* Play this touch through InnerAudio. */ }
    }
  }

  function voice(stop, release, maxMs) {
    let active = true;
    const finish = (interrupt = false) => {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      voices.delete(finish);
      try { if (interrupt) stop(); } catch { /* Already interrupted. */ }
      try { release(); } catch { /* Native context was released by the system. */ }
    };
    // Some clients omit the ended event when the OS interrupts playback.
    const timer = setTimeout(() => finish(true), maxMs);
    voices.add(finish);
    return finish;
  }

  // WeChat supports multichannel AudioBuffer across more clients than StereoPanner.
  // Keep one positioned take per sound. Sources already playing retain their own buffer.
  function positionedBuffer(key, kind, tier, toy, pan) {
    const rate = Math.min(context.sampleRate, 32000);
    if (!samples.has(key)) samples.set(key, {mono: gestureSamples(rate, kind, tier, toy)});
    const take = samples.get(key);
    const position = Math.round(Math.max(-1, Math.min(1, pan || 0)) * 8) / 8;
    if (take.pan === position) return take.buffer;
    const angle = (1 + .76 * position) * Math.PI / 4;
    const buffer = context.createBuffer(2, take.mono.length, rate);
    const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
    const l = Math.cos(angle), r = Math.sin(angle);
    for (let i = 0; i < take.mono.length; i++) {
      left[i] = take.mono[i] * l;
      right[i] = take.mono[i] * r;
    }
    take.buffer = buffer;
    take.pan = position;
    return buffer;
  }

  function synthesize(key, kind, tier, toy, volume, pan) {
    if (!context || !synthSupported || context.state === 'suspended' || context.state === 'closed') return false;
    let source, gain, end;
    const clean = () => { source?.disconnect?.(); gain?.disconnect?.(); };
    try {
      source = context.createBufferSource();
      gain = context.createGain();
      source.buffer = positionedBuffer(key, kind, tier, toy, pan);
      gain.gain.value = volume;
      source.connect(gain);
      gain.connect(context.destination);
      end = voice(() => source.stop(), clean, 650);
      source.onended = () => end();
      source.start(0);
      return true;
    } catch {
      synthSupported = false;
      if (end) end();
      else { try { clean(); } catch { /* Partially created graph. */ } }
      return false;
    }
  }

  function playFile(key, volume) {
    let end;
    try {
      const clip = wx.createInnerAudioContext?.();
      if (!clip) return;
      end = voice(() => clip.stop(), () => clip.destroy(), 1400);
      clip.onEnded(() => end());
      clip.onError(() => end());
      clip.volume = volume;
      clip.src = 'audio/' + key + '.wav';
      clip.play();
    } catch { end?.(); }
  }

  function play(kind, strength, pan, toy, source) {
    haptics.play(kind, strength, source);
    if (!sound || !Object.prototype.hasOwnProperty.call(levels, kind) || voices.size >= 8) return;
    const force = Number.isFinite(strength) ? Math.max(0, Math.min(1, strength)) : .6;
    const tier = takeGesture(last, now() / 1000, kind, force);
    if (tier < 0) return;
    const key = [toy, kind, tier].join('-'), volume = .78 * levels[kind] * (.39 + .61 * force);
    if (!synthesize(key, kind, tier, toy, volume, pan)) playFile(key, volume);
  }

  function silence() {
    for (const finish of [...voices]) { try { finish(true); } catch { /* Already interrupted. */ } }
    last.clear();
  }
  function stop() { silence(); haptics.stop(); music.stop(); }
  return {play, unlock, stop, haptics, finish: music.finish, setSound(value) { sound = value; music.setSound(value); if (!sound) silence(); },
    dispose() {
      stop();
      music.dispose();
      samples.clear();
      try { context?.close?.()?.catch?.(() => {}); } catch { /* The system already closed it. */ }
    }};
}
