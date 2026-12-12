import {toys} from '../src/toys.js';
import {lastFlakeSamples, revealTone} from '../src/sound.js';

const rate = 16000;
export function toyMusicWavs() {
  function wav(samples) {
    const count = samples.length;
    const data = Buffer.alloc(44 + count*2);
    data.write('RIFF'); data.writeUInt32LE(data.length-8,4); data.write('WAVEfmt ',8);
    data.writeUInt32LE(16,16); data.writeUInt16LE(1,20); data.writeUInt16LE(1,22);
    data.writeUInt32LE(rate,24); data.writeUInt32LE(rate*2,28); data.writeUInt16LE(2,32); data.writeUInt16LE(16,34);
    data.write('data',36); data.writeUInt32LE(count*2,40);
    samples.forEach((v,i) => data.writeInt16LE(Math.round(Math.max(-1,Math.min(1,v))*32767),44+i*2));
    return data;
  }
  return new Map(toys.map(({id}) => [revealTone(id).file, wav(lastFlakeSamples(rate, id))]));
}
