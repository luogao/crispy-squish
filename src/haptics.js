// Vibration API sets pulse duration in milliseconds. Motor amplitude is device-controlled.
export function createHaptics(vibrate, clock = () => performance.now()) {
  const supported = typeof vibrate === 'function';
  let enabled = true;
  let lastPulse = -Infinity, lastSnap = -Infinity;
  let activeUntil = 0;
  let tracking = false;
  let felt = false;
  let missed = null;

  function beginTouch() {
    tracking = true;
    felt = false;
    missed = null;
  }

  function endTouch() {
    const result = tracking && !felt ? missed : null;
    tracking = false;
    missed = null;
    if (enabled && result) send(result.pattern, clock());
  }

  function send(pattern, now) {
    try {
      if (vibrate(pattern) === false) return false;
      activeUntil = now + (Array.isArray(pattern) ? pattern.reduce((a,b) => a+b,0) : pattern);
      return true;
    } catch { return false; }
  }

  function stop() {
    tracking = false;
    missed = null;
    if (supported && activeUntil > clock()) {
      try { vibrate(0); } catch { /* A device may revoke vibration in the background. */ }
    }
    activeUntil = 0;
    lastPulse = lastSnap = -Infinity;
  }

  function play(kind, strength, source) {
    if (!supported || !enabled || (source !== 'touch' && source !== 'pen')) return;
    const now = clock();
    const force = Number.isFinite(strength) ? Math.max(0, Math.min(1, strength)) : 0.5;
    const snap = kind === 'crack' && force >= .45;
    if (now - (snap ? lastSnap : lastPulse) < (kind === 'rub' ? 165 : 48)) return;
    let pattern;
    switch (kind) {
      case 'tap': pattern = 9; break;
      case 'crack': pattern = force < 0.45 ? 16 : [Math.round(15 + 10 * force), 20, Math.round(8 + 6 * force)]; break;
      case 'soft': pattern = 7; break;
      case 'rub': pattern = Math.round(5 + 5 * force); break;
      default: return;
    }
    if (snap) lastSnap = now;
    lastPulse = now;
    if (send(pattern, now)) {
      felt = true;
      missed = null;
    } else if (tracking && !felt && (kind === 'tap' || kind === 'soft' || kind === 'crack')) {
      // Some browsers grant the very first activation on touch-up. Keep one result for this finger only.
      const rank = kind === 'crack' ? 1 + force : 0;
      if (!missed || rank > missed.rank) missed = {rank, pattern};
    }
  }

  function setEnabled(value) {
    enabled = Boolean(value);
    if (!enabled) stop();
  }
  return { supported, setEnabled, beginTouch, endTouch, play, stop };
}
