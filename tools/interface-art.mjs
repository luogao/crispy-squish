import {coatings} from '../src/coatings.js';
import {readFile} from 'node:fs/promises';

export const interfaceArt = [
  'art/milkbar-portrait.jpg', 'art/milk-paw.png', 'art/shell-swatches.jpg',
  'art/sticker-speaker.png', 'art/sticker-share.png', 'art/sticker-tag.png', 'art/zakkashelf.png'
];

export const webInterfaceArt = [...interfaceArt, 'art/milkbar-landscape.jpg'];

export const coatingArt = coatings.flatMap(coating => coating.path ? [coating.path, ...Object.values(coating.toyPaths ?? {})] : []);

export async function inlineArt(path) {
  const mime = path.endsWith('.png') ? 'image/png' : 'image/jpeg';
  const encoded = await readFile(new URL('../public/' + path, import.meta.url), 'base64');
  return 'data:' + mime + ';base64,' + encoded;
}
