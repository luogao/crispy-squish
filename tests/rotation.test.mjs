import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Mesh, OrthographicCamera, Quaternion, Raycaster, SphereGeometry, Vector3 } from 'three';
import { poseAboutCenter, turnInView } from '../src/rotation.js';
import { castToyRay } from '../src/stage.js';

test('vertical and diagonal turns cross both poles and complete a full revolution', () => {
  const camera = new OrthographicCamera();
  camera.position.set(1.22, 1.82, 8.05);
  camera.lookAt(0, 0, 0);
  const front = new Vector3(0, 0, 1).applyQuaternion(camera.quaternion);
  const bottom = new Vector3(0, -1, 0).applyQuaternion(camera.quaternion);
  const orientation = new Quaternion();
  turnInView(orientation, camera.quaternion, 0, -Math.PI / 2);
  assert.ok(bottom.clone().applyQuaternion(orientation).distanceTo(front) < 1e-10);
  turnInView(orientation, camera.quaternion, 0, -Math.PI);
  assert.ok(bottom.clone().negate().applyQuaternion(orientation).distanceTo(front) < 1e-10);
  turnInView(orientation, camera.quaternion, 0, -Math.PI / 2);
  assert.ok(orientation.angleTo(new Quaternion()) < 1e-7);
  for (let i = 0; i < 120; i++) {
    const angle = Math.PI * 2 / (120 * Math.SQRT2);
    turnInView(orientation, camera.quaternion, angle, angle);
  }
  assert.ok(orientation.angleTo(new Quaternion()) < 1e-7);
});

test('the twice-flipped squeezed toy returns to its orientation, centre and material coordinates', () => {
  const rig = new Group(), view = new Quaternion();
  const center = new Vector3(.03, 1.14, -.01);
  const finger = new Vector3(.6, .8, .4);
  turnInView(rig.quaternion, view, .7, -.35);
  poseAboutCenter(rig, center, .88);
  const originalOrientation = rig.quaternion.clone();
  const originalCenter = rig.localToWorld(center.clone());
  const originalFinger = rig.localToWorld(finger.clone());
  for (let i = 0; i < 2; i++) {
    turnInView(rig.quaternion, view, Math.PI, 0);
    poseAboutCenter(rig, center, .88);
    assert.ok(rig.localToWorld(center.clone()).distanceTo(originalCenter) < 1e-10);
    assert.ok(Math.abs(rig.matrixWorld.determinant() - 1) < 1e-10);
  }
  assert.ok(rig.quaternion.angleTo(originalOrientation) < 1e-7);
  assert.ok(rig.worldToLocal(originalFinger).distanceTo(finger) < 1e-10);
});

test('turning the toy to its top selects the visible ear in front of the shell', () => {
  const model = new Group();
  const shell = new Mesh(new SphereGeometry(1));
  const ear = new Mesh(new SphereGeometry(0.25));
  ear.position.y = 1.15;
  const detached = new Mesh(new SphereGeometry(.4));
  detached.position.y = 1.9;
  model.add(shell, ear);
  model.rotation.x = Math.PI / 2;
  model.updateMatrixWorld(true);
  const actor = {model, pickable:[
    {node:shell, kind:'shell'}, {node:ear, kind:'feature'}, {node:detached, kind:'shell'},
  ]};
  const ray = new Raycaster(new Vector3(0,0,3), new Vector3(0,0,-1));
  const targets = [], results = [];
  assert.equal(castToyRay(ray, actor, targets, results).object, ear);
  ear.visible = false;
  assert.equal(castToyRay(ray, actor, targets, results).object, shell);
});
