import {toyMusicWavs} from './music-audio.mjs';
import {mkdir, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gestureSamples, levels} from '../src/sound.js';
import {coatings} from '../src/coatings.js';
import {pickSoundProfile} from '../src/shell-audio.js';
import {toys} from '../src/toys.js';

// Older WeChat audio backends play short, local WAVs from the same synthesis as the web game.
export async function writeWechatAudio(outputDir) {
  const dir = join(outputDir, 'audio'), sampleRate = 16000;
  await mkdir(dir, {recursive: true});
  await rm(join(dir, 'music-box.wav'), {force: true});
  for (const [name, wav] of toyMusicWavs()) await writeFile(join(dir, name + '.wav'), wav);
  let seed = 0x834a15d1;
  function random(min, max) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return min + (max - min) * (seed / 0x100000000);
  }
  for (const kind of Object.keys(levels)) {
    const profiles = new Set(toys.flatMap(toy => coatings.map(shell => pickSoundProfile(toy.id, shell.id, kind))));
    for (const id of profiles) {
      for (let tier = 0; tier < (kind === 'crack' ? 3 : 1); tier++) {
        const samples = gestureSamples(sampleRate, kind, tier, id, random);
        const bytes = samples.length * 2, wav = Buffer.alloc(44 + bytes);
        wav.write('RIFF', 0);
        wav.writeUInt32LE(36 + bytes, 4);
        wav.write('WAVEfmt ', 8);
        wav.writeUInt32LE(16, 16);
        wav.writeUInt16LE(1, 20);
        wav.writeUInt16LE(1, 22);
        wav.writeUInt32LE(sampleRate, 24);
        wav.writeUInt32LE(sampleRate * 2, 28);
        wav.writeUInt16LE(2, 32);
        wav.writeUInt16LE(16, 34);
        wav.write('data', 36);
        wav.writeUInt32LE(bytes, 40);
        for (let i = 0; i < samples.length; i++) {
          wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
        }
        await writeFile(join(dir, id + '-' + kind + '-' + tier + '.wav'), wav);
      }
    }
  }
}
