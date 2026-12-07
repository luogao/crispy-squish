import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPlasticBody } from '../src/plastic.js';

const front = new THREE.Vector3(0, 0, 1);
const side = new THREE.Vector3(1, 0, 0);

function sphere() {
  return new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.MeshBasicMaterial());
}

function radius(mesh, direction) {
  const ray = new THREE.Raycaster(direction.clone().multiplyScalar(3), direction.clone().negate());
  return ray.intersectObject(mesh)[0].point.dot(direction);
}

function enclosedVolume(mesh) {
  const { position } = mesh.geometry.attributes;
  const indices = mesh.geometry.index;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let sum = 0;
  for (let i = 0; i < indices.count; i += 3) {
    a.fromBufferAttribute(position, indices.getX(i));
    b.fromBufferAttribute(position, indices.getX(i + 1));
    c.fromBufferAttribute(position, indices.getX(i + 2));
    sum += a.dot(b.cross(c)) / 6;
  }
  return Math.abs(sum);
}

test('displaced filling raises a rim, favors the stroke direction and retains its enclosed volume', () => {
  const core = sphere();
  core.updateMatrixWorld();
  const shape = createPlasticBody([{ node: core, kind: 'core' }], new THREE.Vector3());
  const originalVolume = enclosedVolume(core);
  const left = new THREE.Vector3(-Math.sin(0.8), 0, Math.cos(0.8));
  const right = new THREE.Vector3(-left.x, 0, left.z);
  const originalRim = radius(core, right);
  const previous = new THREE.Vector3(-0.20, 0, 0.98);
  shape.press(front, 0.85, previous);
  const rightRim = radius(core, right), leftRim = radius(core, left);
  assert.ok(radius(core, front) < 0.85, 'a fingertip sinks into the filling');
  assert.ok(leftRim > originalRim + 0.01, 'even the trailing edge rises');
  assert.ok(rightRim > leftRim + 0.012, 'dragging pushes more filling ahead of the finger');
  assert.ok(Math.abs(enclosedVolume(core) / originalVolume - 1) < 0.003);
  for (let i = 0; i < 24; i++) shape.press(i % 2 ? front : side, 0.7);
  assert.ok(Math.abs(enclosedVolume(core) / originalVolume - 1) < 0.009, 'many presses retain volume');
  const rest = core.geometry.attributes.position.array.slice();
  shape.press(front, 0);
  assert.deepEqual(core.geometry.attributes.position.array, rest);
  shape.reset();
  assert.equal(enclosedVolume(core), originalVolume);
});

test('repeated pressure deepens the hit mesh, preserves distant dents and saturates', () => {
  const model = new THREE.Group();
  const core = sphere();
  model.add(core);
  model.updateMatrixWorld(true);
  const shape = createPlasticBody([{ node: core }], new THREE.Vector3());
  const pristine = radius(core, front);
  shape.press(front, 0.7);
  const once = radius(core, front);
  assert.ok(once < pristine - 0.12);

  shape.press(side, 0.7);
  assert.equal(radius(core, front), once);
  assert.ok(radius(core, side) < pristine - 0.12);
  shape.press(front, 0.7);
  assert.ok(radius(core, front) < once - 0.06);
  for (let i = 0; i < 40; i++) shape.press(front, 0.7);
  assert.ok(radius(core, front) > 0.45);

  shape.reset();
  assert.equal(radius(core, front), pristine);
  assert.equal(radius(core, side), pristine);
});

test('shell meshes follow before peeling and stop changing once their branch is detached', () => {
  const model = new THREE.Group(), patch = new THREE.Group();
  const chip = sphere(), core = sphere();
  patch.add(chip);
  model.add(core, patch);
  model.updateMatrixWorld(true);
  const shape = createPlasticBody([{ node: chip, anchor: patch }, { node: core }], new THREE.Vector3());
  shape.press(front, 0.4);
  const peeled = radius(chip, front);
  assert.equal(peeled, radius(core, front));
  model.remove(patch);
  shape.press(front, 0.7);
  assert.equal(radius(chip, front), peeled);
  assert.ok(radius(core, front) < peeled - 0.06);
  shape.reset();
  assert.equal(radius(chip, front), 1);
});

test('a ray into a rotated mesh recovers the material coordinates beneath an old dent', () => {
  const model = new THREE.Group(), core = sphere();
  core.position.set(-0.06, 0.13, 0.35);
  core.rotation.set(0.14, 0.56, -0.12);
  core.scale.set(1.14, 0.87, 0.91);
  model.add(core);
  model.updateMatrixWorld(true);
  const shape = createPlasticBody([{ node: core }], core.position);
  const ray = new THREE.Raycaster(core.position.clone().addScaledVector(front, 3), front.clone().negate());
  const before = ray.intersectObject(core)[0];
  shape.press(before.point, 0.9);
  const after = ray.intersectObject(core)[0];
  const { a, b, c } = after.face;
  const restPoint = THREE.Triangle.getInterpolatedAttribute(core.geometry.attributes.restPoint, a, b, c,
    after.barycoord, new THREE.Vector3());
  assert.ok(after.distance > before.distance + 0.15);
  assert.ok(restPoint.distanceTo(before.point) < 0.002);
  const normal = core.geometry.attributes.normal;
  for (let i = 0; i < normal.count; i++) assert.ok(Math.abs(new THREE.Vector3().fromBufferAttribute(normal, i).length() - 1) < 1e-5);
});
