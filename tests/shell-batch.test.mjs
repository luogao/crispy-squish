import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, Group, Matrix3, Mesh, MeshStandardMaterial } from 'three';
import { canBatchShell, groupShells, makeShellBatch, shellsPerDraw } from '../src/shell-batch.js';

function chip(material) {
  const geometry = new BoxGeometry();
  geometry.clearGroups();
  return new Mesh(geometry, material);
}

test('shell batches stay within the shader palette and keep separate material sections', () => {
  const body = new MeshStandardMaterial(), parasol = body.clone();
  body.userData.kind = parasol.userData.kind = 'shell';
  const pieces = Array.from({length: 54}, () => chip(body));
  const roof = chip(parasol);
  assert.ok(pieces.every(canBatchShell));
  const groups = groupShells([...pieces, roof]);
  assert.deepEqual(groups.map(g => g.length), [12, 12, 12, 12, 6, 1]);
  assert.ok(groups.every(g => g.length <= shellsPerDraw));
  assert.deepEqual(groups.at(-1), [roof]);
  roof.geometry.addGroup(0, 3, 0);
  assert.equal(canBatchShell(roof), false);
});

test('a batched chip reveals its existing dent, follows its detached pose and resets in place', () => {
  const rig = new Group(), scene = new Group(), material = new MeshStandardMaterial();
  scene.add(rig);
  rig.scale.set(1.1, .73, 1.18);
  rig.rotation.y = .4;
  const pieces = [chip(material), chip(material), chip(material)];
  pieces.forEach((node, i) => { node.position.x = i * .3; rig.add(node); });
  scene.updateMatrixWorld();
  const batch = makeShellBatch(pieces);
  const geometry = batch.proxy.geometry;
  const [first, flying, last] = batch.members;
  const source = flying.node.geometry.attributes.position;
  const original = source.getX(0);
  const merged = geometry.attributes.position;
  const indices = geometry.index;
  first.visibleFrame = 1;
  source.setX(0, original * .5);
  source.needsUpdate = true;
  assert.ok(batch.update(1));
  assert.equal(merged.getX(flying.start), original, 'invisible vertices do not upload');
  assert.deepEqual(geometry.drawRange, {start:0, count:first.indexEnd});

  scene.attach(flying.node);
  flying.node.rotation.z += .8;
  scene.updateMatrixWorld();
  flying.visibleFrame = last.visibleFrame = 2;
  assert.ok(batch.update(2));
  assert.equal(batch.poses[15], 0);
  assert.equal(merged.getX(flying.start), original * .5);
  assert.deepEqual(merged.updateRanges, [{start: flying.start * 3, count: source.array.length}]);
  assert.deepEqual(Array.from(batch.poses.slice(16, 32)), Array.from(Float32Array.from(flying.node.matrixWorld.elements)));
  const expected = new Matrix3().getNormalMatrix(flying.node.matrixWorld);
  assert.deepEqual(Array.from(batch.normals.slice(9, 18)), Array.from(Float32Array.from(expected.elements)));
  assert.deepEqual(geometry.drawRange, {start:flying.indexStart, count:last.indexEnd - flying.indexStart});

  rig.add(flying.node);
  source.setX(0, original);
  source.needsUpdate = true;
  merged.clearUpdateRanges();
  assert.equal(batch.update(3), false);
  first.visibleFrame = flying.visibleFrame = 4;
  assert.ok(batch.update(4));
  assert.equal(merged.getX(flying.start), original);
  assert.equal(geometry.index, indices, 'detaching and resetting reuse the index buffer');
  const unchanged = merged.version;
  batch.update(4);
  assert.equal(merged.version, unchanged, 'rigid flight does not upload geometry');
});

test('separated dents skip stationary chips while neighboring dents share an upload', () => {
  const material = new MeshStandardMaterial();
  const batch = makeShellBatch(Array.from({length: 4}, () => chip(material)));
  const {position, normal} = batch.proxy.geometry.attributes;
  const count = batch.members[0].node.geometry.attributes.position.array.length;
  for (const member of batch.members) member.visibleFrame = 1;
  for (const i of [0, 2]) batch.members[i].node.geometry.attributes.position.needsUpdate = true;
  for (const i of [1, 2]) batch.members[i].node.geometry.attributes.normal.needsUpdate = true;
  batch.update(1);
  assert.deepEqual(position.updateRanges, [{start: 0, count}, {start: 2 * count, count}]);
  assert.deepEqual(normal.updateRanges, [{start: count, count: 2 * count}]);
});
