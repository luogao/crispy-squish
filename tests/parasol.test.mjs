import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Box3, Raycaster, Texture, Triangle, Vector2, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createStage } from '../src/stage.js';
import { createPlasticBody } from '../src/plastic.js';

test('the rain frog parasol opens at the finger and its exposed filling holds a dent', async t => {
  const size = { windowWidth: 390, windowHeight: 760, pixelRatio: 1 };
  const bytes = await readFile(new URL('../public/models/matcha.glb', import.meta.url));
  const loader = new GLTFLoader().register(() => ({ name: 'mock-image', loadTexture: async () => new Texture() }));
  const { scene: model } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  const core = model.getObjectByName('Core_Parasol');
  assert.ok(core?.isMesh, 'a peeled mushroom must have its own compressible filling');
  let ms = 0, id = 0, camera;
  const frames = new Map(), sounds = [];
  t.mock.method(performance, 'now', () => ms);
  globalThis.requestAnimationFrame = cb => { frames.set(++id, cb); return id; };
  globalThis.cancelAnimationFrame = key => frames.delete(key);
  const stage = await createStage({}, {
    host: { getWindowInfo: () => size },
    createRenderer: () => ({
      setSize() {}, setPixelRatio() {}, dispose() {},
      render(_scene, view) { camera = view; }
    }),
    loadModel: async () => model, onSound: kind => sounds.push(kind)
  });
  t.after(() => { stage.dispose(); delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame; });
  await stage.setToy('matcha');
  function aim(point) {
    const ndc = point.clone().project(camera);
    return {
      clientX: (ndc.x + 1) * size.windowWidth / 2,
      clientY: (1 - ndc.y) * size.windowHeight / 2,
      pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0
    };
  }
  function cast(event, objects) {
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(event.clientX / size.windowWidth * 2 - 1,
      1 - event.clientY / size.windowHeight * 2), camera);
    return ray.intersectObjects(objects, false)[0];
  }
  function advance(amount) {
    const end = ms + amount;
    while (ms < end) {
      ms = Math.min(end, ms + 1000 / 60);
      const batch = [...frames.values()];
      frames.clear();
      for (const cb of batch) cb(ms);
    }
  }

  const meshes = [];
  model.traverse(node => { if (node.isMesh) meshes.push(node); });
  const visible = () => meshes.filter(node => {
    for (let p = node; p; p = p.parent) {
      if (!p.visible) return false;
      if (p === model) return true;
    }
    return false;
  });
  const chips = meshes.filter(n => n.name.startsWith('Shell_'));
  // At the very tip of the brim the intact and fractured silhouettes must end
  // at the same pixel. Inside the brim the same ray must also sample the same texel.
  stage.rotateBy(0, 1.34);
  advance(700);
  const intact = model.getObjectByName('Coating_Parasol');
  const parasolChips = chips.filter(n => n.name.startsWith('Shell_Parasol_'));
  for (const [x, y] of [[174, 427], [244, 368]]) {
    const event = {clientX: x, clientY: y};
    const whole = cast(event, [intact]), chip = cast(event, parasolChips);
    assert.equal(Boolean(whole), Boolean(chip), `parasol outline differs at ${x},${y}`);
    if (x === 244) assert.ok(whole, 'the inside point must hit the cap');
    if (whole) {
      assert.ok(Math.abs(whole.distance - chip.distance) < 0.00001);
      assert.ok(whole.uv.distanceTo(chip.uv) < 0.00001);
    }
  }
  const filling = core.geometry.getAttribute('fillVolume');
  for (const view of [
    { name: 'front', pitch: 0, aim: new Vector3(-0.14, 1.65, 0.23) },
    { name: 'top', pitch: 1.34, aim: new Vector3(-0.14, 1.88, -0.25) },
    // At the sloped brim an underside chip's center is closer than the struck top face.
    { name: 'sloped brim', pitch: 1.34, aim: new Vector3(0.44831, 1.83456, -0.16264) }
  ]) {
    stage.reset();
    stage.rotateBy(0, view.pitch);
    advance(700);
    const finger = aim(model.localToWorld(view.aim.clone()));
    assert.equal(cast(finger, visible()).object.name, 'Coating_Parasol', view.name);
    const chip = cast(finger, chips).object;
    assert.match(chip.name, /^Shell_Parasol_/, view.name);
    // Track the filling triangle underneath the finger through the press and flattening.
    const coreHit = cast(finger, [core]);
    const underFinger = () => {
      const attr = core.geometry.getAttribute('position');
      const { a, b, c } = coreHit.face;
      const local = Triangle.getInterpolatedAttribute(attr, a, b, c, coreHit.barycoord, new Vector3());
      return core.localToWorld(local);
    };
    stage.pointerDown(finger); advance(180); stage.pointerUp(finger); advance(650);
    assert.equal(chip.parent?.type, 'Scene', view.name + ' must release the touched cap fragment');
    const soft = aim(underFinger());
    assert.equal(cast(soft, visible())?.object.uuid, core.uuid, view.name + ' must expose this parcel of filling');
    const before = filling.array.slice(); sounds.length = 0;
    stage.pointerDown(soft); advance(350); stage.pointerUp(soft); advance(60);
    assert.ok(sounds.includes('soft'), view.name);
    assert.ok(filling.array.some((v, i) => v < before[i] - 0.05), view.name + ' cap must dent');
    const dent = filling.array.slice();
    advance(2000);
    assert.deepEqual(filling.array, dent);
  }
});

// Read the actual exported, deformable surfaces along the stalk through both joints.
test('the lotus stalk stays embedded in both fillings after they are squeezed', async () => {
  const bytes = await readFile(new URL('../public/models/matcha.glb', import.meta.url));
  const loader = new GLTFLoader().register(() => ({name:'mock-image',loadTexture:async () => new Texture()}));
  const {scene} = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
  scene.updateMatrixWorld(true);
  const meshes = ['Core_Body','Core_Stem','Core_Parasol'].map(name => scene.getObjectByName(name));
  assert.ok(meshes.every(mesh => mesh?.isMesh));
  const centers = meshes.map(mesh => new Box3().setFromObject(mesh,true).getCenter(new Vector3()));
  const bodies = meshes.map((node,i) => createPlasticBody([{node,kind:'core'}],centers[i]));
  const up = new Vector3(0,1,0), down = new Vector3(0,-1,0);
  function checkJoints() {
    const ray = new Raycaster();
    const intervals = meshes.map(mesh => {
      ray.set(new Vector3(-.075,-1,-.18),up);
      const bottom = ray.intersectObject(mesh)[0].point.y;
      ray.set(new Vector3(-.075,3,-.18),down);
      return [bottom,ray.intersectObject(mesh)[0].point.y];
    });
    const [body,stem,cap] = intervals;
    assert.ok(stem[0] < body[1] && stem[1] > cap[0],JSON.stringify(intervals));
    assert.ok(stem[1] < cap[1],'tip of stalk remains inside the canopy');
  }
  checkJoints();
  for (const [i,offset] of [[0,up],[2,down],[1,up],[1,down]]) {
    for (let j=0;j<6;j++) bodies[i].press(centers[i].clone().add(offset),.55);
    checkJoints();
  }
});
