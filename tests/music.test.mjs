import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, writeFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {toys} from '../src/toys.js';
import {lastFlakeSamples} from '../src/sound.js';
import {toyMusicWavs} from '../tools/music-audio.mjs';
import {createToyMusic} from '../src/toy-music.js';
import {writeWechatAudio} from '../tools/build-wechat-audio.mjs';

function recordMusic() {
  const clips = [], music = createToyMusic(() => {
    const clip = {played:0, stopped:0, destroyed:0,
      play() { this.played++; }, stop() { this.stopped++; }, destroy() { this.destroyed++; },
      onEnded(fn) { this.end = fn; }, onError(fn) { this.error = fn; }};
    clips.push(clip);
    return clip;
  });
  return {music, clips};
}

test('首次触摸保持安静，揭晓才播放对应玩具的一次性提示音', () => {
  const {music, clips} = recordMusic();
  music.finish('peach');
  assert.equal(clips.length, 0);
  music.unlock();
  music.unlock();
  assert.equal(clips.length, 0);
  music.finish('strawberry');
  music.finish('strawberry');
  assert.deepEqual(clips.map(clip => [clip.src, clip.loop, clip.played]), [
    ['audio/last-flake-strawberry.wav', false, 1],
  ]);

  music.setSound(false);
  music.unlock();
  music.finish('peach');
  assert.equal(clips.length, 1);
  for (const clip of clips) {
    assert.equal(clip.stopped, 1);
    assert.equal(clip.destroyed, 1);
  }
  music.setSound(true);
  music.unlock();
  assert.equal(clips.length, 1);
  music.finish('peach');
  assert.deepEqual(clips.slice(1).map(clip => clip.src), ['audio/last-flake.wav']);
  clips[1].end();
  assert.equal(clips[1].destroyed, 1);
  music.dispose();
});

test('切后台停止彩蛋音，回来后需再次揭晓才发声', () => {
  const {music, clips} = recordMusic();
  music.unlock();
  music.finish('berry');
  music.stop();
  music.finish('peach');
  assert.equal(clips.length, 1);
  assert.equal(clips[0].stopped, 1);
  music.unlock();
  assert.equal(clips.length, 1);
  music.finish('peach');
  assert.equal(clips.length, 2);
  assert.equal(clips[1].src, 'audio/last-flake.wav');
  music.dispose();
  music.unlock();
  music.finish('peach');
  assert.equal(clips[1].destroyed, 1);
  assert.equal(clips.length, 2);
});

test('每款彩蛋的微信 WAV 都与网页音序逐样本相符，并保留奶桃原完成音', () => {
  const wavs = toyMusicWavs(), hashes = new Set();
  assert.equal(wavs.size, toys.length);
  for (const {id} of toys) {
    const name = id === 'peach' ? 'last-flake' : 'last-flake-' + id;
    const wav = wavs.get(name);
    assert.ok(wav, name + ' 要同时可供微信打包与离线内嵌');
    const pcm = lastFlakeSamples(16000, id);
    assert.equal(wav.length, 44 + pcm.length * 2);
    assert.ok(pcm.length <= 16000, '彩蛋音应在一秒内结束');
    assert.ok(pcm.some(v => v > .1));
    for (let i = 0; i < pcm.length; i++) {
      assert.ok(wav.readInt16LE(44 + 2*i) === Math.round(pcm[i]*32767));
    }
    const hash = createHash('sha256').update(wav).digest('hex');
    hashes.add(hash);
    if (id === 'peach') assert.equal(hash, '61b161c6c62b8342e86102260a721a2e528f1bbc336566ab4bf968043e34bc8a');
  }
  assert.equal(hashes.size, toys.length, '每只软芯有自己的声音');
});

test('原地重建微信音频时删除旧背景配乐并写入捏压和彩蛋音效', async () => {
  const project = await mkdtemp(join(tmpdir(), 'squish-wechat-audio-'));
  try {
    const audio = join(project, 'audio');
    await mkdir(audio);
    await writeFile(join(audio, 'music-box.wav'), 'previous build');
    await writeWechatAudio(project);
    const files = await readdir(audio);
    assert.ok(!files.includes('music-box.wav'));
    assert.ok(files.includes('matcha-crack-2.wav'));
    for (const name of toyMusicWavs().keys()) assert.ok(files.includes(name + '.wav'));
  } finally {
    await rm(project, {recursive: true, force: true});
  }
});
