import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Raycaster, Texture, Vector2, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createStage } from '../src/stage.js';
import { hudLayout } from '../src/wechat/hud.js';

const finger = (x = 195, y = 404, id = 1) => ({
  clientX: x, clientY: y, pointerId: id, pointerType: 'touch', isPrimary: id === 1, button: 0
});

async function openStage(t, toy = 'berry', loadCoatingImage = async path => ({path, width:512, height:512}), info = {windowWidth:390,windowHeight:760}, overlay) {
  let time = 0, nextId = 0, frames = 0, state, model, camera;
  const callbacks = new Map(), sounds = [], cracks = [], interactions = [];
  let elapsed = 0;
  if (toy === 'peach') t.mock.timers.enable({apis:['setTimeout']});
  let appliedCoating = 'default', coatingImage;
  t.mock.method(performance, 'now', () => time);
  globalThis.requestAnimationFrame = callback => { callbacks.set(++nextId, callback); return nextId; };
  globalThis.cancelAnimationFrame = id => callbacks.delete(id);
  const stage = await createStage({}, {
    host: { getWindowInfo: () => ({ ...info, pixelRatio: 2 }) }, overlay,
    loadCoatingImage,
    createRenderer: () => ({ setCoating(profile, image) { appliedCoating = profile.id; coatingImage = image; }, deviceLost: () => false, setPixelRatio() {}, setSize() {}, dispose() {}, render(_scene, view) { camera = view; frames++; } }),
    async loadModel(id) {
      const bytes = await readFile(new URL('../public/models/' + id + '.glb', import.meta.url));
      const input = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const loader = new GLTFLoader().register(() => ({ name: 'test-texture', loadTexture: async () => new Texture() }));
      model = (await loader.parseAsync(input, '')).scene;
      return model;
    },
    onInteractionChange: active => interactions.push(active),
    onState: next => { state = next; }, onSound(kind, strength) { sounds.push(kind); if (kind === 'crack') cracks.push(strength); }
  });
  t.after(() => { stage.dispose(); delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame; });
  function advance(ms, hz = 60) {
    const start = time;
    for (let i = 1; i * 1000 / hz <= ms + 1e-7; i++) {
      time = start + i * 1000 / hz;
      if (toy === 'peach') {
        const next = Math.floor(time);
        t.mock.timers.tick(next - elapsed);
        elapsed = next;
      }
      const batch = [...callbacks.values()];
      callbacks.clear();
      for (const callback of batch) callback(time);
    }
    time = start + ms;
  }
  await stage.setToy(toy);
  advance(100);
  const volume = model.getObjectByName('Core_Body').geometry.getAttribute('fillVolume').array;
  let shellCount = 0;
  model.traverse(node => { if (/^Shell_/.test(node.name) && !/^Shell_/.test(node.parent?.name)) shellCount++; });
  return { stage, advance, sounds, cracks, volume, model, camera, interactions, get frames() { return frames; },
    get coating() { return appliedCoating; }, get coatingImage() { return coatingImage; }, get state() { return state; },
    get broken() { return Math.round(state.broken * shellCount); } };
}

test('quick taps stay light, a clean short press releases one chip, and cancellations never finish a press', async t => {
  const h = await openStage(t);
  h.stage.pointerDown(finger()); h.advance(50); h.stage.pointerUp(finger());
  assert.equal(h.broken, 0);
  assert.equal(Math.min(...h.volume), 0);
  h.stage.pointerDown(finger()); h.advance(180); h.stage.pointerCancel({pointerId: 1});
  h.stage.pointerDown(finger()); h.advance(180); h.stage.pointerUp(finger(2, 2));
  assert.equal(h.broken, 0);
  assert.ok(!h.sounds.includes('crack'));
  h.stage.pointerDown(finger()); h.advance(180); h.stage.pointerUp(finger());
  assert.equal(h.broken, 1);
  assert.equal(h.state.heldPeel, false);
  assert.ok(h.sounds.includes('crack'));
});

test('the same hold releases the same chips at 15, 60 and 120 Hz', async t => {
  const h = await openStage(t);
  const chips = [];
  for (const hz of [15, 60, 120]) {
    h.stage.reset(); h.advance(100);
    h.stage.pointerDown(finger()); h.advance(1160, hz); h.stage.pointerUp(finger());
    assert.equal(h.state.heldPeel, true);
    chips.push(h.broken);
  }
  assert.ok(chips[0] > 2 && chips[0] < 54);
  assert.deepEqual(chips, [chips[0], chips[0], chips[0]]);
  t.diagnostic(`1160ms hold at 15, 60 and 120 Hz released ${chips.join(', ')} chips`);
});

test('short pressure follows touch duration even when the last frame precedes touchend', async t => {
  const h = await openStage(t);
  const depths = [];
  for (const hz of [15, 60, 120]) {
    h.stage.reset(); h.advance(100);
    h.stage.pointerDown(finger()); h.advance(180, hz); h.stage.pointerUp(finger());
    assert.equal(h.broken, 1);
    depths.push(-Math.min(...h.volume));
  }
  assert.ok(Math.min(...depths) > 0.025);
  assert.ok(Math.max(...depths) - Math.min(...depths) < 0.001);
  t.diagnostic(`180ms short press peak material displacement at 15, 60 and 120 Hz: ${depths.map(n => n.toFixed(5)).join(', ')}`);
});

test('a saturated hold sleeps, a final finger stroke leaves a new dent, and release preserves it', async t => {
  const h = await openStage(t);
  h.stage.pointerDown(finger()); h.advance(4000);
  const settled = h.volume.slice(), frames = h.frames;
  h.advance(1000);
  assert.equal(h.frames, frames);
  assert.deepEqual(h.volume, settled);
  // Some phones only deliver the new position on touchend, between two paints.
  h.stage.pointerUp(finger(215, 410)); h.advance(100);
  assert.notDeepEqual(h.volume, settled);
  const dent = h.volume.slice();
  h.advance(2000);
  assert.deepEqual(h.volume, dent);
  h.stage.reset();
  assert.equal(Math.min(...h.volume), 0);
});

test('a soft stroke that turns back between paints still leaves a mark along its path', async t => {
  const h = await openStage(t);
  h.stage.pointerDown(finger()); h.advance(4000);
  const before = h.volume.slice();
  h.stage.pointerMove(finger(215, 410));
  h.stage.pointerMove(finger());
  h.stage.pointerUp(finger());
  assert.ok(h.volume.some((value, i) => Math.abs(value - before[i]) > 0.01));
});

test('long squeezes stay on the struck side and cannot break or dent the other filling', async t => {
  const h = await openStage(t, 'matcha');
  const chips = [];
  h.model.traverse(node => { if (node.isMesh && /^Shell_/.test(node.name)) chips.push(node); });
  const ray = new Raycaster();
  for (const { point, shell, otherCore } of [
    { point: [-0.14, 1.65, 0.23], shell: /^Shell_Parasol_/, otherCore: 'Core_Body' },
    { point: [0, 0.45, 0.88], shell: /^Shell_\d+$/, otherCore: 'Core_Parasol' }
  ]) {
    h.stage.reset(); h.advance(100);
    const ndc = h.model.localToWorld(new Vector3(...point)).project(h.camera);
    ray.setFromCamera(new Vector2(ndc.x, ndc.y), h.camera);
    const hits = ray.intersectObjects(chips.filter(chip => shell.test(chip.name)), false);
    const first = hits[0].object, far = hits.at(-1).object;
    assert.notEqual(first.name, far.name);
    const touch = finger((ndc.x + 1) * 195, (1 - ndc.y) * 380);
    h.stage.pointerDown(touch); h.advance(3200); h.stage.pointerUp(touch);
    const detached = h.model.parent.parent.children.filter(node => chips.includes(node));
    assert.ok(detached.length > 1);
    assert.equal(detached[0].name, first.name);
    assert.ok(detached.every(chip => shell.test(chip.name)));
    assert.ok(!detached.includes(far));
    const other = h.model.getObjectByName(otherCore).geometry.attributes.fillVolume.array;
    assert.ok(other.every(value => value === 0), otherCore);
    const intact = h.model.getObjectByName(otherCore.replace('Core_', 'Coating_'));
    for (let node = intact; node; node = node.parent) assert.ok(node.visible, intact.name + ' stays intact');
    t.diagnostic(`At ${point} the first of ${detached.length} chips was ${first.name}; ${far.name} stayed in place`);
  }
});

test('a stationary press on the thin brim releases its chip even when the brim bends away from the finger', async t => {
  const h = await openStage(t, 'matcha');
  for (const x of [187, 200]) {
    h.stage.reset(); h.advance(100);
    const touch = finger(x, 271);
    const chip = h.model.getObjectByName('Shell_Parasol_000');
    h.stage.pointerDown(touch); h.advance(180);
    h.stage.pointerMove(touch);
    h.stage.pointerUp(touch);
    assert.equal(chip.parent?.type, 'Scene');
    assert.ok(h.broken >= 1 && h.broken <= 2);
  }
  h.stage.reset(); h.advance(100);
  h.stage.pointerDown(finger(187, 271)); h.advance(180); h.stage.pointerUp(finger(187, 250));
  assert.equal(h.broken, 0);
});

test('a protruding ear can be pressed without dropping a distant chip, while a muzzle peels its supporting chip', async t => {
  const h = await openStage(t, 'custard');
  const chips = [], visible = [], ray = new Raycaster();
  h.model.traverse(node => {
    if (!node.isMesh) return;
    if (node.name.startsWith('Shell_')) chips.push(node);
    else visible.push(node);
  });
  for (const [x, y, feature] of [[109, 281, 'LoafEar'], [145, 381, 'BluntMuzzle']]) {
    h.stage.reset(); h.advance(100);
    ray.setFromCamera(new Vector2(x / 195 - 1, 1 - y / 380), h.camera);
    assert.ok(ray.intersectObjects(visible)[0].object.name.startsWith('Feature_' + feature));
    const chip = ray.intersectObjects(chips)[0]?.object;
    assert.equal(Boolean(chip), feature === 'BluntMuzzle');
    h.stage.pointerDown(finger(x, y)); h.advance(180); h.stage.pointerUp(finger(x, y));
    if (chip) assert.equal(chip.parent?.type, 'Scene');
    else assert.equal(h.broken, 0);
  }
});

test('outer details come away on their own chip and return to their exact pose on reset', async t => {
  const h = await openStage(t, 'custard');
  const muzzle = h.model.getObjectByName('Feature_BluntMuzzle');
  const chip = h.model.getObjectByName(muzzle.userData.shellAnchor);
  assert.ok(chip);
  const parent = muzzle.parent, pose = muzzle.matrix.clone();
  h.stage.pointerDown(finger()); h.advance(3200); h.stage.pointerUp(finger());
  assert.equal(chip.parent?.type, 'Scene');
  assert.ok(muzzle.parent === chip, 'the old muzzle must leave the new filling');
  await h.stage.setCoating('chocolate');
  assert.ok(muzzle.parent === chip);
  h.stage.reset(); h.advance(100);
  assert.ok(muzzle.parent === parent);
  assert.ok(muzzle.matrix.equals(pose));
});

test('swapping a coating keeps chips, dents and orientation and changes the next fracture cadence', async t => {
  const h = await openStage(t);
  h.stage.pointerDown(finger()); h.advance(3200); h.stage.pointerUp(finger()); h.advance(700);
  h.stage.rotateBy(.6, .3); h.advance(900);
  const volume = h.volume.slice();
  const rotation = h.model.parent.quaternion.clone();
  const status = {...h.state};
  assert.ok(status.broken > 0 && status.presses === 1 && Math.min(...volume) < 0);
  for (const id of ['chocolate', 'sugar', 'default']) {
    assert.equal(await h.stage.setCoating(id), true);
    h.advance(700);
    assert.equal(h.coating, id);
    assert.deepEqual(h.state, status);
    assert.deepEqual(h.volume, volume);
    assert.ok(h.model.parent.quaternion.equals(rotation));
  }
  const count = {};
  for (const id of ['default', 'sugar', 'chocolate']) {
    await h.stage.setCoating(id);
    h.stage.reset(); h.advance(100);
    assert.equal(h.coating, id);
    h.stage.pointerDown(finger()); h.advance(1000); h.stage.pointerUp(finger());
    count[id] = h.broken;
  }
  assert.ok(count.sugar > count.default && count.default > count.chocolate);
  t.diagnostic('1 second hold: ' + JSON.stringify(count));
});

test('switching between peach and another toy uses each printed coating and reuses its own image', async t => {
  const paths = [];
  const h = await openStage(t, 'berry', async path => {
    paths.push(path);
    return {path, width:512, height:512};
  });
  for (const toy of ['peach', 'strawberry', 'mandarin', 'custard', 'peach']) {
    await h.stage.setToy(toy);
    for (const coating of ['sugar', 'chocolate']) {
      await h.stage.setCoating(coating);
      const prefix = toy === 'custard' ? '' : toy + '-';
      assert.equal(h.coatingImage.path, 'art/' + prefix + coating + '.jpg');
    }
  }
  assert.deepEqual(paths, ['art/peach-sugar.jpg', 'art/peach-chocolate.jpg', 'art/strawberry-sugar.jpg', 'art/strawberry-chocolate.jpg', 'art/mandarin-sugar.jpg', 'art/mandarin-chocolate.jpg', 'art/sugar.jpg', 'art/chocolate.jpg']);
});

test('late or failed coating loads leave the active toy and its current shell untouched', async t => {
  const loads = new Map();
  const h = await openStage(t, 'berry', path => {
    const job = Promise.withResolvers();
    loads.set(path, job);
    return job.promise;
  });
  const image = {width:512, height:512};
  const sugar = h.stage.setCoating('sugar');
  const cocoa = h.stage.setCoating('chocolate');
  h.stage.reset();
  loads.get('art/chocolate.jpg').resolve(image);
  assert.equal(await cocoa, true);
  loads.get('art/sugar.jpg').reject(new Error('outdated request'));
  assert.equal(await sugar, false);
  assert.equal(h.coating, 'chocolate');
  const retry = h.stage.setCoating('sugar');
  loads.get('art/sugar.jpg').reject(new Error('missing image'));
  await assert.rejects(retry, /missing image/);
  assert.equal(h.coating, 'chocolate');
  const obsolete = h.stage.setCoating('sugar');
  await h.stage.setToy('berry');
  loads.get('art/sugar.jpg').resolve(image);
  assert.equal(await obsolete, false);
  assert.equal(h.coating, 'default');
  assert.equal(h.state.broken, 0);
});

test('disposing with an outstanding coating image does not apply it to a retired renderer', async t => {
  const pending = Promise.withResolvers();
  const h = await openStage(t, 'berry', () => pending.promise);
  const changing = h.stage.setCoating('sugar');
  h.stage.dispose();
  pending.resolve({width:512, height:512});
  assert.equal(await changing, false);
  assert.equal(h.coating, 'default');
});

test('the strawberry and its leaves stay between the tickets when rotated on a short phone', async t => {
  const info = {windowWidth:320,windowHeight:568,safeArea:{top:20,bottom:568}};
  const {playArea} = hudLayout(info,{bottom:52});
  const h = await openStage(t,'strawberry',undefined,info,{playArea});
  const point = new Vector3();
  for (const [yaw,pitch] of [[0,0],[0,Math.PI/2],[Math.PI/2,Math.PI/3]]) {
    h.stage.rotateBy(yaw,pitch);
    h.advance(1200);
    let highest = Infinity, lowest = -Infinity;
    h.model.traverseVisible(node => {
      if (!node.isMesh) return;
      const vertices = node.geometry.attributes.position;
      for (let i=0; i<vertices.count; i++) {
        point.fromBufferAttribute(vertices,i).applyMatrix4(node.matrixWorld).project(h.camera);
        const y = (1 - point.y) * info.windowHeight / 2;
        highest = Math.min(highest,y);
        lowest = Math.max(lowest,y);
      }
    });
    assert.ok(lowest - highest > 100,'the fruit stays large enough to squeeze');
    assert.ok(highest >= playArea.top && lowest <= playArea.bottom,
      'fruit occupies rows '+highest.toFixed(0)+'–'+lowest.toFixed(0));
  }
});


test('inward two-finger motion peels and dents both contact sites in one squeeze', async t => {
  const h = await openStage(t);
  const start = [finger(125, 404), finger(265, 404, 2)];
  const end = [finger(155, 404), finger(235, 404, 2)];
  const core = h.model.getObjectByName('Core_Body');
  const ray = new Raycaster();
  const shell = [];
  h.model.traverse(node => { if (node.isMesh && /^Shell_/.test(node.name)) shell.push(node); });
  const sites = start.map(({clientX, clientY}) => {
    ray.setFromCamera(new Vector2(clientX / 195 - 1, 1 - clientY / 380), h.camera);
    const hit = ray.intersectObject(core)[0];
    return {vertices: [hit.face.a, hit.face.b, hit.face.c], chip: ray.intersectObjects(shell)[0].object};
  });
  const projection = h.camera.projectionMatrix.clone(), rotation = h.model.parent.quaternion.clone();
  const depths = [];
  for (const close of [false, true]) {
    h.stage.reset(); h.advance(100);
    start.forEach(h.stage.pointerDown);
    if (close) end.forEach(h.stage.pointerMove);
    h.advance(60);
    (close ? end : start).forEach(h.stage.pointerUp);
    assert.equal(h.state.heldPeel, false, 'a 60ms pinch should not complete the long-press lesson');
    h.advance(1200);
    depths.push(sites.map(({vertices}) => -Math.min(...vertices.map(i => h.volume[i]))));
    assert.equal(h.state.presses, 1);
    if (close) {
      assert.notEqual(sites[0].chip, sites[1].chip);
      assert.ok(sites.every(({chip}) => chip.parent?.type === 'Scene'), 'both struck chips peeled');
    } else assert.equal(h.broken, 0);
    assert.deepEqual(h.camera.projectionMatrix, projection);
    assert.ok(h.model.parent.quaternion.equals(rotation));
  }
  assert.ok(depths[1].every((value, i) => value > depths[0][i] + 0.05), JSON.stringify(depths));
  t.diagnostic('60 ms two-finger contact depth, resting / closing: ' + JSON.stringify(depths));
  const released = h.volume.slice(); h.advance(2000);
  assert.deepEqual(h.volume, released);
  assert.deepEqual(h.interactions, [true, false, true, false]);
});

test('two touches can close in from outside the silhouette and continue with the remaining finger', async t => {
  const h = await openStage(t);
  h.stage.pointerDown(finger(15, 404)); h.stage.pointerDown(finger(375, 404, 2));
  h.stage.pointerMove(finger(125, 404)); h.stage.pointerMove(finger(265, 404, 2));
  h.stage.pointerMove(finger(160, 404)); h.stage.pointerMove(finger(230, 404, 2));
  h.stage.pointerUp(finger(160, 404)); h.stage.pointerCancel({pointerId:1});
  h.advance(60);
  assert.deepEqual(h.interactions, [true]);
  assert.equal(h.state.presses, 1);
  const before = h.volume.slice();
  h.stage.pointerMove(finger(224, 385, 2)); h.advance(1100);
  assert.notDeepEqual(h.volume, before);
  h.stage.pointerUp(finger(224, 385, 2));
  assert.equal(h.state.pressure, 0);
  assert.deepEqual(h.interactions, [true, false]);
});

test('a quick pinch from outside registers when the phone only samples each finger once', async t => {
  const h = await openStage(t);
  h.stage.pointerDown(finger(15, 404)); h.stage.pointerDown(finger(375, 404, 2));
  const end = [finger(155, 404), finger(235, 404, 2)];
  end.forEach(h.stage.pointerMove); end.forEach(h.stage.pointerUp);
  assert.ok(h.broken >= 2);
  assert.ok(Math.min(...h.volume) < -0.05);
});

test('nearby touches and two fingers moving together do not generate pinch pressure', async t => {
  const h = await openStage(t);
  for (const [a, b] of [[125, 265], [191, 199]]) {
    h.stage.reset(); h.advance(100);
    h.stage.pointerDown(finger(a, 404)); h.stage.pointerDown(finger(b, 404, 2));
    h.stage.pointerMove(finger(a + 12, 404)); h.stage.pointerMove(finger(b + 12, 404, 2));
    h.advance(50);
    h.stage.pointerUp(finger(a + 12, 404)); h.stage.pointerUp(finger(b + 12, 404, 2));
    assert.equal(h.broken, 0);
    assert.equal(Math.min(...h.volume), 0);
  }
});

test('activity covers rotation, keyboard and partial cancellation and clears on hide or reset', async t => {
  const h = await openStage(t);
  h.stage.pointerDown(finger(5, 5)); h.stage.pointerUp(finger(15, 15));
  h.stage.pressCenter(); h.stage.release('keyboard');
  h.stage.pointerDown(finger(125, 404)); h.stage.pointerDown(finger(265, 404, 2));
  h.stage.pointerCancel({pointerId:1});
  assert.deepEqual(h.interactions, [true, false, true, false, true]);
  h.stage.setVisible(false);
  h.stage.pointerUp(finger(265, 404, 2));
  h.stage.pressCenter();
  assert.equal(h.state.pressure, 0);
  h.stage.setVisible(true);
  h.stage.pointerDown(finger()); h.stage.pointerMove(finger(2, 2));
  assert.equal(h.interactions.at(-1), true);
  h.stage.reset(); h.stage.pointerUp(finger(2, 2));
  assert.deepEqual(h.interactions, [true, false, true, false, true, false, true, false]);
});

test('leaving the toy drops both pinch contacts and the remaining outside finger stays idle', async t => {
  const h = await openStage(t);
  h.stage.pointerDown(finger(125,404)); h.stage.pointerDown(finger(265,404,2));
  h.stage.pointerMove(finger(5,404)); h.stage.pointerMove(finger(385,404,2));
  h.advance(1000);
  assert.equal(h.state.pressure, 0);
  assert.equal(h.broken, 0);
  assert.equal(Math.min(...h.volume), 0);
  h.stage.pointerUp(finger(5,404)); h.advance(1000);
  assert.equal(h.broken, 0);
  assert.deepEqual(h.interactions, [true]);
  h.stage.pointerUp(finger(385,404,2));
  assert.deepEqual(h.interactions, [true, false]);
});

test('two fingers sliding together press the newly touched chips', async t => {
  const h = await openStage(t);
  const shell = [], ray = new Raycaster();
  h.model.traverse(node => { if (node.isMesh && /^Shell_/.test(node.name)) shell.push(node); });
  function chipAt(p) {
    ray.setFromCamera(new Vector2(p.clientX / 195 - 1, 1 - p.clientY / 380), h.camera);
    return ray.intersectObjects(shell)[0].object;
  }
  const start = [finger(135, 385), finger(255, 385, 2)];
  const finish = [finger(135, 440), finger(255, 440, 2)];
  const oldChips = start.map(chipAt), newChips = finish.map(chipAt);
  assert.equal(new Set([...oldChips, ...newChips]).size, 4);
  start.forEach(h.stage.pointerDown); finish.forEach(h.stage.pointerMove);
  h.advance(180); finish.forEach(h.stage.pointerUp);
  assert.ok(newChips.every(chip => chip.parent?.type === 'Scene'));
  assert.ok(oldChips.every(chip => chip.parent?.type !== 'Scene'));
});

test('a returning pinch takes a fresh contact and does not count a second press', async t => {
  const h = await openStage(t);
  const start = [finger(125,404), finger(265,404,2)];
  const pressure = [];
  for (const delay of [0, 1100]) {
    h.stage.reset(); h.advance(100);
    start.forEach(h.stage.pointerDown);
    h.stage.pointerMove(finger(5,404)); h.stage.pointerMove(finger(385,404,2));
    h.advance(delay);
    h.stage.pointerMove(finger(118,404)); h.stage.pointerMove(finger(272,404,2));
    h.advance(20);
    pressure.push(h.state.pressure);
    h.stage.pointerMove(finger(157,404)); h.stage.pointerMove(finger(233,404,2));
    h.advance(30);
    assert.ok(h.broken >= 2);
    assert.equal(h.state.presses, 1);
  }
  assert.ok(pressure[0] < 1 && Math.abs(pressure[0] - pressure[1]) < 0.001,
    'time in empty space changed the returning grip: ' + pressure);
});

test('pointerDown identifies accepted stage pointers', async t => {
  const h = await openStage(t);
  assert.equal(h.stage.pointerDown(finger()), true);
  assert.equal(h.stage.pointerDown(finger()), false);
  assert.equal(h.stage.pointerDown({...finger(265,404,2), pointerType:'pen', isPrimary:true}), false);
  assert.equal(h.stage.pointerDown(finger(265,404,2)), true);
  assert.equal(h.stage.pointerDown(finger(240,404,3)), false);
});

test('an outside touchend abandons only its own chip while the other side finishes', async t => {
  const h = await openStage(t);
  const shell = [], ray = new Raycaster();
  h.model.traverse(node => { if (node.isMesh && /^Shell_/.test(node.name)) shell.push(node); });
  const start = [finger(125,404), finger(265,404,2)];
  const chips = start.map(({clientX, clientY}) => {
    ray.setFromCamera(new Vector2(clientX / 195 - 1, 1 - clientY / 380), h.camera);
    return ray.intersectObjects(shell)[0].object;
  });
  start.forEach(h.stage.pointerDown); h.advance(150);
  h.stage.pointerUp(finger(5,404));
  assert.deepEqual(h.interactions, [true]);
  h.advance(80); h.stage.pointerUp(start[1]);
  assert.notEqual(chips[0].parent?.type, 'Scene');
  assert.equal(chips[1].parent?.type, 'Scene');
  assert.deepEqual(h.interactions, [true, false]);
});

test('a resting finger keeps its contact on a thin brim across tiny movements as the other finger leaves', async t => {
  const h = await openStage(t, 'matcha');
  h.stage.pointerDown(finger(187,271)); h.stage.pointerDown(finger(195,445,2));
  h.advance(150);
  h.stage.pointerMove(finger(188,270)); h.stage.pointerMove(finger(380,445,2)); h.advance(30);
  h.stage.pointerUp(finger(380,445,2)); h.stage.pointerUp(finger(188,270));
  const dropped = h.model.parent.parent.getObjectByName('Shell_Parasol_000');
  assert.equal(dropped.parent?.type, 'Scene');
  assert.deepEqual(h.interactions, [true,false]);
});

test('replacing a finger while both are outside keeps the current gesture count', async t => {
  const h = await openStage(t);
  h.stage.pointerDown(finger(125,404)); h.stage.pointerDown(finger(265,404,2));
  h.stage.pointerMove(finger(5,404)); h.stage.pointerMove(finger(385,404,2));
  h.stage.pointerUp(finger(385,404,2)); h.stage.pointerDown(finger(265,404,3));
  h.stage.pointerMove(finger(125,404)); h.advance(100);
  assert.equal(h.state.presses, 1);
});

test('parallel motion reported only at pointerup does not crush the toy in either release order', async t => {
  const h = await openStage(t);
  for (const order of [[0,1],[1,0]]) {
    h.stage.reset();
    h.advance(100);
    const start = [finger(130,404), finger(230,404,2)];
    const end = [finger(160,404), finger(260,404,2)];
    start.forEach(h.stage.pointerDown);
    h.advance(33);
    for (const i of order) h.stage.pointerUp(end[i]);
    assert.equal(h.broken,0);
    assert.equal(Math.min(...h.volume),0);
  }
});

test('奶桃在接缝处短按松手，也只掀起一片', async t => {
  const h = await openStage(t, 'peach');
  for (const coating of ['default', 'sugar', 'chocolate']) {
    await h.stage.setCoating(coating);
    h.stage.reset();
    h.advance(100);
    const p = finger(220, 310);
    h.stage.pointerDown(p);
    h.advance(180);
    h.stage.pointerUp(p);
    h.advance(800);
    assert.equal(h.broken, 1, coating);
  }
});

test('奶桃掰开时只有指尖一小簇碎屑，壳片落地后暂停重绘，换新取消清理', async t => {
  const h = await openStage(t, 'peach');
  const p = finger(162,367);
  const scene = h.model.parent.parent;
  h.stage.pointerDown(p);
  h.advance(180);
  h.stage.pointerUp(p);
  h.advance(190);
  const crumbs = scene.getObjectByName('ShellSplinters');
  assert.ok(crumbs?.visible);
  h.advance(670);
  assert.ok(!crumbs.visible);
  const paused = h.frames;
  h.advance(380);
  assert.equal(h.frames, paused);
  h.advance(710);
  assert.ok(h.frames > paused, '到时间再收走桌上的壳片');
  h.stage.pointerDown(finger(245,343));
  h.advance(180);
  h.stage.pointerUp(finger(245,343));
  h.advance(850);
  h.stage.reset();
  h.advance(100);
  const reset = h.frames;
  h.advance(1600);
  assert.equal(h.frames, reset);
  assert.equal(h.broken,0);
});

test('奶桃先掀一片壳，松手即停，连碎速度随材质变化', async t => {
  const h = await openStage(t, 'peach');
  const counts = {};
  for (const [id, first] of [['default',490],['sugar',370],['chocolate',620]]) {
    await h.stage.setCoating(id);
    h.stage.reset(); h.advance(100);
    const p = finger(162,367);
    h.stage.pointerDown(p); h.advance(first-20);
    assert.equal(h.broken,0);
    h.advance(45);
    assert.equal(h.broken,1,'触点的第一片先单独翻起');
    const flake = h.model.parent.parent.children.find(n=>n.name.startsWith('Shell_'));
    const angle = flake.quaternion.clone();
    h.advance(80);
    assert.ok(angle.angleTo(flake.quaternion) > .16, '壳片从一侧翘起');
    h.advance(1000-first-105); h.stage.pointerUp(p);
    counts[id] = h.broken;
    h.advance(850);
    assert.equal(h.broken,counts[id]);
  }
  assert.ok(counts.sugar > counts.default && counts.default > counts.chocolate);
  assert.ok(counts.default <= 4, '单指一秒时仍有足够的外壳藏住彩蛋');
  t.diagnostic(JSON.stringify(counts));
});

test('奶桃的软芯标记了尾巴和耳尖，每片壳都有独立的断面', async t => {
  const h=await openStage(t,'peach');
  const core=h.model.getObjectByName('Core_Body');
  const fox=core.geometry.getAttribute('_fox');
  assert.ok(fox && fox.count===core.geometry.attributes.position.count);
  const values=Array.from({length:fox.count},(_,i)=>fox.getX(i));
  assert.ok(values.includes(1) && Math.min(...values)<-.8);
  for(const part of h.model.children.filter(n=>/^Shell_/.test(n.name))) {
    const cuts=part.geometry.getAttribute('_cut');
    assert.ok(cuts && [0,1,2].every(v=>Array.from({length:cuts.count},(_,i)=>cuts.getX(i)).includes(v)));
  }
});

test('奶桃正反各连剥一次能清掉悬边，只有尾巴唤醒小睡狐，揉痕比表情保留更久', async t => {
  const h=await openStage(t,'peach');
  const core=h.model.getObjectByName('Core_Body');
  const hold = (p,ms=3100) => {
    h.stage.pointerDown(p); h.advance(ms); h.stage.pointerUp(p); h.advance(1800);
  };
  hold(finger(164,386));
  assert.ok(h.broken>14 && h.broken<40);
  h.stage.rotateBy(Math.PI); h.advance(1000);
  hold(finger(195,376));
  assert.equal(h.broken,54);
  h.stage.faceFront(); h.advance(900);
  const {fox}=core.material.userData;
  assert.equal(fox.wink,false);
  const ray=new Raycaster();
  function locate(tail) {
    for (let y=455;y>=276;y-=9) for (let x=195;x<=271;x+=8) {
      ray.setFromCamera(new Vector2(x/195-1,1-y/380),h.camera);
      const hit=ray.intersectObject(core,false)[0];
      if(hit && (core.geometry.attributes._fox.getX(hit.face.a)===1)===tail)return finger(x,y);
    }
    assert.fail('应能点到小睡狐的脸和卷尾');
  }
  hold(locate(false),150);
  const p=locate(true);
  h.stage.pointerDown(p);h.advance(210);
  assert.ok(fox.ear>.34 && !fox.wink);
  h.stage.pointerUp(p);h.advance(130);
  assert.equal(fox.wink,true);
  const imprint=h.volume.slice();
  h.advance(500); // the filling settles before the expression fades
  const awakeFrames = h.frames;
  h.advance(450);
  assert.equal(h.frames, awakeFrames, '保持睁眼时不需要持续重绘');
  assert.equal(fox.wink,true);
  h.advance(750);
  assert.equal(fox.wink,false);
  assert.deepEqual(h.volume,imprint);
  const stopped=h.frames;h.advance(500);assert.equal(h.frames,stopped);
  const again=locate(true);
  h.stage.pointerDown(again);h.advance(120);h.stage.pointerCancel(again);h.advance(100);
  assert.equal(fox.wink,false);
  h.stage.reset();h.advance(200);
  assert.equal(fox.ear,0);
  assert.equal(h.broken,0);
});

function peakShift(from, to) {
  let peak = 0;
  for (let i = 0; i < from.length; i += 3) {
    peak = Math.max(peak, (from[i] - to[i])**2 + (from[i+1] - to[i+1])**2 + (from[i+2] - to[i+2])**2);
  }
  return Math.sqrt(peak);
}

test('松手后果冻软芯越过指印再轻晃回来，形变不再累加，静止后停帧', async t => {
  const h = await openStage(t);
  const {position, normal} = h.model.getObjectByName('Core_Body').geometry.attributes;
  h.stage.pointerDown(finger()); h.advance(4000); h.stage.pointerUp(finger()); h.advance(1200);
  const count = h.broken;
  for (const hz of [15, 60, 120]) {
    h.stage.pointerDown(finger()); h.advance(1200, hz);
    const held = position.array.slice();
    h.stage.pointerUp(finger());
    const dent = h.volume.slice();
    h.advance(134, hz);
    const crest = position.array.slice(), tilted = normal.array.slice();
    h.advance(600, hz);
    const still = position.array.slice(), frames = h.frames;
    let dot = 0;
    for (let i = 0; i < held.length; i++) dot += (held[i] - still[i]) * (crest[i] - still[i]);
    assert.ok(peakShift(held, still) > .05 && peakShift(crest, still) > .015 && dot < 0, '松手应有反向余波');
    assert.ok(peakShift(tilted, normal.array) > .04, '法线应随波面倾斜');
    h.advance(1200, hz);
    assert.equal(h.frames, frames);
    assert.equal(h.broken, count);
    assert.deepEqual(h.volume, dent);
    assert.deepEqual(position.array, still);
  }
});

test('切后台或取消揉捏立即停住软芯，保留刚才的永久指印', async t => {
  const h = await openStage(t);
  const {position} = h.model.getObjectByName('Core_Body').geometry.attributes;
  h.stage.pointerDown(finger()); h.advance(4000); h.stage.pointerUp(finger()); h.advance(1200);
  for (const cancel of [() => h.stage.pointerCancel(finger()), () => h.stage.setVisible(false)]) {
    h.stage.pointerDown(finger()); h.advance(500);
    h.stage.pointerMove(finger(224,407)); h.advance(50);
    const moving = position.array.slice(), dent = h.volume.slice();
    cancel(); h.advance(50);
    const still = position.array.slice();
    assert.ok(peakShift(moving, still) > .035);
    h.stage.setVisible(true); h.advance(1000);
    assert.deepEqual(position.array, still);
    assert.deepEqual(h.volume, dent);
  }
});

test('壳片真正断开比预裂更脆，三个材质和低帧率都能听到第一次断裂', async t => {
  const h = await openStage(t, 'peach');
  for (const [kind,delay] of [['default',490],['sugar',370],['chocolate',620]]) {
    await h.stage.setCoating(kind);
    for (const hz of [15,60]) {
      h.stage.reset(); h.advance(100); h.cracks.length = 0;
      const p = finger(162,367);
      h.stage.pointerDown(p); h.advance(delay+70,hz);
      assert.equal(h.broken,1);
      assert.ok(h.cracks[0] < .4 && h.cracks.at(-1) >= .72, kind+' '+hz+' Hz '+h.cracks);
      h.stage.pointerUp(p);
    }
  }
  h.stage.reset(); h.advance(100); h.cracks.length = 0;
  h.stage.pointerDown(finger()); h.advance(180); h.stage.pointerUp(finger());
  assert.equal(h.broken,1);
  assert.ok(h.cracks.at(-1) >= .45, '短按实际掰下一片也应有断裂感');
});

test('水果首裂和接下来的连碎共用一组飞屑，松手后收净，重置不留碎屑', async t => {
  const h = await openStage(t, 'strawberry');
  const scene = h.model.parent.parent;
  h.stage.pointerDown(finger()); h.advance(430);
  assert.ok(!scene.getObjectByName('ShellSplinters')?.visible);
  h.advance(150);
  const mesh = scene.getObjectByName('ShellSplinters');
  assert.ok(mesh?.visible);
  const tint = mesh.geometry.attributes.color, version = tint.version;
  h.advance(600);
  assert.ok(mesh.visible && tint.version > version);
  assert.equal(scene.children.filter(n => n.name === 'ShellSplinters').length,1);
  h.stage.pointerUp(finger()); h.advance(800);
  assert.ok(!mesh.visible);
  h.stage.reset(); h.advance(80);
  h.stage.pointerDown(finger()); h.advance(550);
  assert.equal(scene.getObjectByName('ShellSplinters'),mesh);
  assert.ok(mesh.visible);
  h.stage.reset(); h.advance(80);
  assert.ok(!mesh.visible);
});
