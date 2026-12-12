import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

test('ASMR gesture synthesis, stereo position, interruption and mute', {timeout: 30_000}, async () => {
  const browser = await chromium.launch({headless: true, channel: 'chromium', args: ['--disable-gpu']});
  try {
    const page = await browser.newPage();
    const source = await readFile(new URL('../src/sound.js', import.meta.url), 'utf8');
    await page.addScriptTag({type: 'module', content: source + '\nglobalThis.makeTestSound = createSound;'});
    await page.waitForFunction(() => typeof globalThis.makeTestSound === 'function');
    const results = await page.evaluate(async () => {
      // The native offline graph renders real sample buffers. Only device activation
      // and the gesture timestamps are supplied by the test.
      async function render(action, initiallySuspended = false) {
        const rate = 48000;
        const graph = new OfflineAudioContext(2, Math.round(rate * 0.55), rate);
        let state = initiallySuspended ? 'suspended' : 'running';
        let at = 0, seed = 1234, sources = 0, buffers = 0;
        const resumes = [];
        const events = new EventTarget();
        const random = Math.random;
        Math.random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
        window.AudioContext = function() {
          return new Proxy(graph, {get(target, key) {
            if (key === 'currentTime') return at;
            if (key === 'state') return state;
            if (key === 'resume') return () => new Promise(resolve => resumes.push(resolve));
            if (key === 'close') return () => Promise.resolve();
            if (key === 'createBufferSource') return () => { sources++; return target.createBufferSource(); };
            if (key === 'createBuffer') return (...args) => { buffers++; return target.createBuffer(...args); };
            if (key === 'addEventListener' || key === 'removeEventListener') return events[key].bind(events);
            const value = Reflect.get(target, key, target);
            return typeof value === 'function' ? value.bind(target) : value;
          }});
        };
        const sound = makeTestSound();
        const ready = sound.unlock();
        try {
          await action(sound, {
            time(t) { at = t; },
            startDevice() { state = 'running'; },
            notifyState() { events.dispatchEvent(new Event('statechange')); },
            async activate() { state = 'running'; for (const resume of resumes) resume(); await ready; },
            interrupt() { state = 'interrupted'; events.dispatchEvent(new Event('statechange')); },
          });
          const signal = await graph.startRendering();
          const left = signal.getChannelData(0), right = signal.getChannelData(1);
          let leftSq = 0, rightSq = 0, monoSq = 0, tailSq = 0, peak = 0;
          for (let i = 0; i < left.length; i++) {
            leftSq += left[i] ** 2;
            rightSq += right[i] ** 2;
            monoSq += ((left[i] + right[i]) / 2) ** 2;
            if (i > rate * 0.067) tailSq += left[i] ** 2 + right[i] ** 2;
            peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
          }
          return {leftSq, rightSq, monoSq, tailSq, peak, sources, buffers};
        } finally {
          sound.dispose();
          Math.random = random;
        }
      }
      const r = {};
      for (const kind of ['tap','crack','soft','rub','release']) {
        r[kind] = await render(s => s.play(kind, 1, -1, 'berry'));
      }
      r.right = await render(s => s.play('crack', 1, 1, 'berry'));
      r.reveal = await render(s => s.finish());
      r.mutedReveal = await render(s => { s.setEnabled(false); s.finish(); });
      r.stoppedReveal = await render((s, env) => { s.finish(); env.time(.040); s.stop(); });
      r.light = await render(s => s.play('crack', 0.24, -1, 'berry'));
      for (const id of ['custard','matcha']) r[id] = await render(s => s.play('rub', 1, -1, id));
      r.mute = await render(s => { s.play('crack', 1); s.setEnabled(false); s.play('rub', 1); });
      r.stop = await render((s, env) => { s.play('crack', 1); env.time(0.040); s.stop(); });
      r.interrupted = await render((s, env) => { s.play('crack',1); env.interrupt(); s.play('rub',1); });
      r.resume = await render(async (s, env) => { for(let i=0;i<30;i++) { s.play('tap'); s.play('crack'); } await env.activate(); }, true);
      r.canceled = await render(async (s, env) => { s.play('tap'); s.stop(); s.play('soft'); await env.activate(); }, true);
      r.expired = await render(async (s, env) => { s.play('tap'); await new Promise(done => setTimeout(done,180)); await env.activate(); }, true);
      r.longTouch = await render(async (s, env) => {
        s.beginTouch(); s.unlock();
        s.play('tap', 0.3, -1);
        s.play('crack', 0.25, -0.5);
        s.play('crack', 1, 1);
        env.notifyState(); // Notification of the initial suspended state.
        await new Promise(done => setTimeout(done,800));
        s.play('crack', 0.5, -1);
        s.play('rub', 1, -1);
        s.play('release', 1, -1);
        s.endTouch();
        await env.activate();
      }, true);
      r.touchCanceled = await render(async (s, env) => {
        s.beginTouch(); s.unlock(); s.play('tap'); s.play('crack',1);
        s.stop(); s.endTouch(); await env.activate();
      }, true);
      r.touchExpired = await render(async (s, env) => {
        s.beginTouch(); s.unlock(); s.play('crack',1); s.endTouch();
        await new Promise(done => setTimeout(done,180)); await env.activate();
      }, true);
      r.touchBlank = await render(async (s, env) => {
        s.beginTouch(); s.unlock(); s.endTouch(); await env.activate();
      }, true);
      r.touchUnlocked = await render(async (s, env) => {
        s.beginTouch(); s.unlock(); s.play('tap'); await env.activate();
        s.play('crack',1); s.play('release'); env.time(0.12); s.endTouch();
      }, true);
      r.touchWakingAtLift = await render(async (s, env) => {
        s.beginTouch(); s.unlock(); s.play('tap'); s.play('crack',1,1);
        env.startDevice(); s.play('release'); s.endTouch(); await env.activate();
      }, true);
      r.touchSoft = await render(async (s, env) => {
        s.beginTouch(); s.unlock(); s.play('soft',1,-1); s.play('rub'); s.play('release');
        s.endTouch(); await env.activate();
      }, true);
      r.pinch = await render((s, env) => {
        s.play('crack', .22);
        env.time(.014);
        s.play('crack', .91);
        s.play('crack', .91);
      });
      r.stress = await render((s, env) => {
        for (let i = 0; i < 90; i++) {
          env.time(i * 0.001);
          for (const kind of ['tap','crack','rub','soft','release']) s.play(kind,1);
        }
      });
      return r;
    });

    for (const kind of ['tap','crack','soft','rub','release']) {
      assert.ok(results[kind].leftSq > 15 * results[kind].rightSq, kind + ' left localization');
      assert.ok(results[kind].monoSq > 0.003, kind + ' survives downmix');
      assert.ok(results[kind].peak < 0.9 && results[kind].peak > 0.012, kind + ' peak');
    }
    assert.ok(results.right.rightSq > 15 * results.right.leftSq);
    assert.ok(results.crack.peak > 2 * results.light.peak);
    assert.ok(results.crack.tailSq > 0.02 && results.light.tailSq === 0);
    assert.notEqual(results.custard.leftSq, results.matcha.leftSq);
    assert.notEqual(results.soft.leftSq, results.rub.leftSq);
    assert.equal(results.reveal.sources, 1);
    assert.ok(results.reveal.peak > .02 && results.reveal.peak < .3);
    assert.equal(results.mutedReveal.sources, 0);
    assert.equal(results.stoppedReveal.tailSq, 0);
    assert.equal(results.mute.peak, 0);
    assert.equal(results.stop.tailSq, 0);
    assert.equal(results.interrupted.peak, 0);
    assert.equal(results.resume.sources, 1);
    assert.equal(results.canceled.sources, 0);
    assert.equal(results.expired.sources, 0);
    assert.equal(results.longTouch.sources, 1);
    assert.equal(results.longTouch.peak, results.right.peak, 'use the strongest crack');
    assert.equal(results.longTouch.rightSq, results.right.rightSq, 'keep its position');
    assert.equal(results.touchCanceled.sources, 0);
    assert.equal(results.touchExpired.sources, 0);
    assert.equal(results.touchBlank.sources, 0);
    assert.equal(results.touchUnlocked.sources, 3, 'one initial tap, one realtime crack and one release');
    assert.equal(results.touchWakingAtLift.sources, 1);
    assert.equal(results.touchWakingAtLift.peak, results.right.peak);
    assert.equal(results.touchSoft.sources, 1);
    assert.equal(results.touchSoft.peak, results.soft.peak, 'soft contact survives the release');
    assert.equal(results.pinch.sources, 2, 'one quiet score and one real snap');
    assert.ok(results.stress.sources <= 8 && results.stress.peak < 0.9);
    console.log('ASMR DSP', JSON.stringify(Object.fromEntries(Object.entries(results).map(([id,r]) => [
      id,{peak: +r.peak.toFixed(3), leftRightDb: +(10*Math.log10(r.leftSq/r.rightSq)).toFixed(1), tail: +r.tailSq.toFixed(3), voices:r.sources},
    ]))));
  } finally { await browser.close(); }
});
