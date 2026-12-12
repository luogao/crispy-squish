import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Mesh, Raycaster, SphereGeometry, Vector3 } from 'three';
import { createPlasticBody } from '../src/plastic.js';
import { createJelly } from '../src/jelly.js';

function setup() {
  const node = new Mesh(new SphereGeometry(1, 64, 32));
  const section = {parts:[{node,kind:'core'}], bounds: new Box3().setFromObject(node), openFraction:1};
  const center = new Vector3();
  createPlasticBody(section.parts,center);
  const jelly = createJelly(section,center);
  const {position,normal,restPoint} = node.geometry.attributes;
  const grips = new Map();
  const reference = new Mesh(node.geometry.clone());
  const sample = point => new Raycaster(point.clone().multiplyScalar(2), point.clone().negate()).intersectObject(reference)[0];
  function finger(id, x) {
    const grip = {id, section, rub:{exposed:true}, contact:new Vector3(x,0,Math.sqrt(1-x*x)), force:1};
    grip.sample = sample(grip.contact);
    grips.set(id,grip);
    jelly.touch(grip,0);
    return grip;
  }
  function at(x, z = Math.sqrt(1-x*x)) {
    const target = new Vector3(x,0,z), p = new Vector3();
    let nearest = 0, distance = Infinity;
    for (let i=0; i<restPoint.count; i++) {
      const d = p.fromBufferAttribute(restPoint,i).distanceToSquared(target);
      if (d < distance) { distance = d; nearest = i; }
    }
    return p.fromBufferAttribute(position,nearest);
  }
  return {jelly, grips, finger, at, normal, position, sample};
}

test('果冻指腹下沉、周围鼓起、背面不动，横揉时随手指流动，停住后拖曳力消退', () => {
  const {jelly,grips,finger,at,normal,position,sample} = setup();
  const rest = position.array.slice(), originalNormals = normal.array.slice();
  const grip = finger(1,0);
  jelly.touch(grip,.4);
  assert.equal(jelly.update(grips,.4), false);
  assert.ok(at(0).z < .9);
  assert.ok(at(.86).length() > 1.02 && at(-.86).length() > 1.02);
  assert.equal(at(0,-1).z, -1);
  grip.contact.set(.28,0,.96);
  grip.sample = sample(grip.contact);
  jelly.touch(grip,.44);
  assert.equal(jelly.update(grips,.44), true);
  const moving = at(.28);
  jelly.touch(grip,1.3);
  assert.equal(jelly.update(grips,1.3), false);
  assert.ok(moving.x - at(.28).x > .08, '横揉应牵动指下填料');
  jelly.clear();
  assert.deepEqual(position.array, rest);
  assert.deepEqual(normal.array, originalNormals);
});

test('双指按出两个落点，取消一指保留另一指，不会把余波永久写入网格', () => {
  const {jelly,grips,finger,at,normal,position} = setup();
  const rest = position.array.slice();
  const left = finger(1,-.63), right = finger(2,.63);
  jelly.touch(left,.4); jelly.touch(right,.4);
  jelly.update(grips,.4);
  assert.ok(at(-.63).length() < .9 && at(.63).length() < .9);
  const n = new Vector3();
  for (let i=0; i<normal.count; i++) assert.ok(Math.abs(n.fromBufferAttribute(normal,i).length()-1) < 1e-5);
  grips.delete(1);
  jelly.update(grips,.45);
  assert.ok(at(-.63).length() > .98 && at(.63).length() < .9);
  jelly.touch(right,.5,true);
  grips.delete(2);
  assert.equal(jelly.update(grips,.6),true);
  assert.equal(jelly.update(grips,1.2),false);
  assert.deepEqual(position.array, rest);
});
