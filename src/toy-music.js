import {revealTone} from './sound.js';

export function createToyMusic(createClip) {
  let sound = true, active = false, disposed = false;
  const playing = new Map();
  function release(id, clip) {
    if (!clip || playing.get(id) !== clip) return;
    playing.delete(id);
    try { clip.stop(); } catch { /* Already ended on this client. */ }
    try { clip.destroy(); } catch { /* Interrupted by the system. */ }
  }
  function finish(toy) {
    const id = revealTone(toy).file;
    if (disposed || !active || !sound || playing.has(id)) return;
    let clip;
    try {
      clip = createClip();
      if (!clip) return;
      playing.set(id, clip);
      clip.onEnded(() => release(id, clip));
      clip.onError(() => release(id, clip));
      clip.src = 'audio/' + id + '.wav';
      clip.loop = false;
      clip.volume = .32;
      clip.play();
    } catch { release(id, clip); }
  }
  function stop() {
    active = false;
    for (const [id, clip] of playing) release(id, clip);
  }
  return {
    unlock() { active = sound && !disposed; },
    finish,
    setSound(on) { sound = on; if (!on) stop(); },
    stop,
    dispose() { disposed = true; stop(); }
  };
}
