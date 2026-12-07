import test from 'node:test';
import assert from 'node:assert/strict';
import { createHaptics } from '../src/haptics.js';

test('敲击、初裂、碎片和揉芯发出可区分的短震，静音之外可独立停止', () => {
  const calls = [];
  let now = 1000;
  const motor = createHaptics(pattern => { calls.push(pattern); return true; }, () => now);
  const play = (kind, strength, source='touch') => { now += 230; motor.play(kind, strength, source); };
  play('tap', .6, 'mouse');
  play('crack', .8, 'keyboard');
  assert.deepEqual(calls, []);
  play('tap', .6);
  play('crack', .24);
  play('crack', .9);
  play('soft', .45);
  play('rub', .9);
  assert.equal(calls.length, 5);
  assert.ok(calls[0] < calls[1]);
  assert.ok(Array.isArray(calls[2]) && calls[2].length === 3);
  assert.ok(calls[3] < calls[1] && calls[4] < calls[1]);
  motor.play('rub', .9, 'touch');
  assert.equal(calls.length, 5);
  motor.setEnabled(false);
  assert.equal(calls.at(-1), 0);
  play('crack', 1);
  assert.equal(calls.length, 6);
  motor.setEnabled(true);
  play('tap', .5, 'pen');
  motor.stop();
  assert.equal(calls.at(-1), 0);
});

test('系统拒绝振动不会打断玩具或补播陈旧的反馈', () => {
  const unavailable = createHaptics(null);
  assert.equal(unavailable.supported, false);
  assert.doesNotThrow(() => unavailable.play('crack',1,'touch'));
  let attempts = 0;
  const rejected = createHaptics(() => { attempts++; throw Error('policy'); });
  assert.doesNotThrow(() => rejected.play('crack',1,'touch'));
  rejected.stop();
  assert.equal(attempts,1);
});

test('需要首次抬手授权时只结算当前有效触摸的一次结果', () => {
  let time = 1000, unlocked = false;
  const felt = [];
  const motor = createHaptics(p => { if (!unlocked) return false; felt.push(p); return true; }, () => time);
  motor.beginTouch();
  for (const [kind,force] of [['tap',.6],['crack',.24],['crack',.9]]) {
    time += 230;
    motor.play(kind,force,'touch');
  }
  unlocked = true;
  motor.endTouch();
  motor.endTouch();
  assert.equal(felt.length,1);
  assert.ok(Array.isArray(felt[0]));
  time += 200;
  motor.beginTouch();
  motor.play('tap',.4,'touch');
  motor.endTouch();
  assert.deepEqual(felt.slice(1),[9]);
  unlocked = false;
  time += 200;
  motor.beginTouch();
  motor.play('crack',.9,'touch');
  motor.stop();
  unlocked = true;
  motor.endTouch();
  assert.equal(felt.length,2);
});
