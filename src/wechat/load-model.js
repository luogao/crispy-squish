import { LoadingManager, Texture } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { toys } from '../toys.js';

const toyIds = toys.map(toy => toy.id);

function readFile(fs, filePath) {
  return new Promise((resolve, reject) => fs.readFile({
    filePath, success: result => resolve(result.data), fail: reject
  }));
}

async function modelBytes(wx, id, path) {
  const fs = wx.getFileSystemManager();
  // Previously mounted subpackages can be read immediately, including while offline.
  try {
    return await readFile(fs, path);
  } catch (error) {
    if (/permission|denied|EACCES/i.test(error?.errMsg || error?.message)) throw error;
  }
  await new Promise((resolve, reject) => wx.loadSubpackage({ name: id, success: resolve, fail: reject }));
  return readFile(fs, path);
}

export function createWechatModelLoader(wx) {
  const bytesByToy = new Map();
  return async function loadModel(id) {
    if (!toyIds.includes(id)) throw new Error('未知玩具 ' + id);
    const dir = 'toys/' + id + '/';
    const bytes = bytesByToy.get(id) || modelBytes(wx, id, dir + 'toy.bin');
    bytesByToy.set(id, bytes);
    try {
      const manager = new LoadingManager();
      let imageError;
      manager.addHandler(/\.(png|jpe?g)$/i, {
        load(path, resolve, _progress, reject) {
          const image = wx.createImage();
          image.onload = () => {
            const texture = new Texture(image);
            texture.needsUpdate = true;
            resolve(texture);
          };
          image.onerror = () => {
            imageError = new Error('无法打开玩具贴图 ' + path);
            reject(imageError);
          };
          image.src = path;
        }
      });
      // The stage permanently modifies vertex data, so every toy needs a fresh geometry.
      const result = await new GLTFLoader(manager).parseAsync(await bytes, dir);
      if (imageError) throw imageError; // GLTFLoader itself tolerates missing images.
      return result.scene;
    } catch (error) {
      if (bytesByToy.get(id) === bytes) bytesByToy.delete(id);
      throw error instanceof Error ? error : new Error(error?.errMsg || '无法打开玩具 ' + id);
    }
  };
}
