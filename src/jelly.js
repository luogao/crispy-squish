import { Matrix3, Vector3 } from 'three';

// A compact, divergence-free displacement: curl((1-r²)^3 (a × r) / 2).
// The pad sinks in the direction of a. An opposing ring moves material
// sideways and up. Both the displacement and its slope vanish at the edge.
function flow(position, normal, origin, push, radius) {
  const inv = 1 / radius, ax = push.x * inv, ay = push.y * inv, az = push.z * inv;
  for (let i = 0; i < position.length; i += 3) {
    const x = (position[i] - origin.x) * inv;
    const y = (position[i+1] - origin.y) * inv;
    const z = (position[i+2] - origin.z) * inv;
    const r2 = x*x + y*y + z*z;
    if (r2 >= 1) continue;
    const t = 1 - r2, A = t*t*(1 - 4*r2), B = 3*t*t;
    const dot = ax*x + ay*y + az*z;
    position[i] += radius * (A*ax + B*dot*x);
    position[i+1] += radius * (A*ay + B*dot*y);
    position[i+2] += radius * (A*az + B*dot*z);

    // J = k I + p ⊗ r + B r ⊗ a. Apply its cofactor to the existing
    // smooth normal, keeping the painted seams and the sculpted details.
    const k = 1 + B*dot, da = 12*t*(2*r2-1), db = -12*t*dot;
    const nx = normal[i], ny = normal[i+1], nz = normal[i+2];
    const nr = nx*x + ny*y + nz*z, na = nx*ax + ny*ay + nz*az;
    const pr = da*dot + db*r2, pa = da*(ax*ax+ay*ay+az*az) + db*dot;
    const pn = da*na + db*nr;
    const det = (k+pr)*(k+B*dot) - pa*B*r2;
    const dr = (k+B*dot)*pn - pa*B*nr, dp = B*((k+pr)*nr - r2*pn);
    const u = det*nx - dr*x - dp*ax;
    const v = det*ny - dr*y - dp*ay;
    const w = det*nz - dr*z - dp*az;
    const length = Math.sqrt(u*u+v*v+w*w);
    normal[i] = u/length;
    normal[i+1] = v/length;
    normal[i+2] = w/length;
  }
}

// Each of the six toys has one independently deformable filling per section.
// Contact is in model space, the vertex buffers are in mesh space.
export function createJelly(section, center) {
  const core = section.parts.find(part => part.kind === 'core')?.node;
  if (!core) return;
  const {position, normal, restPoint} = core.geometry.attributes;
  const local = core.matrixWorld.clone().invert();
  const toMesh = new Matrix3().setFromMatrix4(local);
  const localCenter = center.clone().applyMatrix4(local);
  const size = section.bounds.getSize(new Vector3());
  const radius = Math.max(size.x, size.y, size.z) * .81;
  const waves = [];
  const offset = new Vector3(), push = new Vector3(), origin = new Vector3();
  let basePosition, baseNormal, displaced = false;

  function restore() {
    if (!displaced) return;
    position.array.set(basePosition);
    normal.array.set(baseNormal);
    position.needsUpdate = normal.needsUpdate = true;
    displaced = false;
  }

  // Find the point on the filling below a newly lifted chip. Follow this
  // material vertex through permanent compression instead of chasing the
  // previous frame's moving surface. Only search if the fingertip moved.
  function anchor(point) {
    const rest = restPoint.array;
    let nearest = 0, distance = Infinity;
    for (let i = 0; i < rest.length; i += 3) {
      const d = (rest[i]-point.x)**2 + (rest[i+1]-point.y)**2 + (rest[i+2]-point.z)**2;
      if (d < distance) { distance = d; nearest = i; }
    }
    return nearest;
  }

  function touch(grip, now, release) {
    if (!(grip.rub.exposed || grip.patch?.broken)) return;
    let wave = waves.find(w => w.grip === grip);
    if (!wave) {
      // Never keep more than two contacts, even during rapid successive taps.
      if (waves.length === 2) {
        const retired = waves.findIndex(w => !w.grip || w.grip.section !== section);
        waves.splice(retired < 0 ? 0 : retired, 1);
      }
      wave = {grip, start: now, last: now, point: grip.contact.clone(), lag: new Vector3()};
      waves.push(wave);
    }
    const decay = Math.exp(-Math.max(0, now - wave.last) / .088);
    wave.lag.multiplyScalar(decay);
    if (!wave.point.equals(grip.contact)) {
      offset.subVectors(grip.contact, wave.point);
      if (wave.sample && grip.sample) wave.lag.add(offset).clampLength(0, radius*.20);
      wave.point.copy(grip.contact);
      wave.index = undefined;
    }
    wave.sample = grip.sample;
    if (!wave.sample) wave.index ??= anchor(grip.contact);
    if (wave.lag.lengthSq() < 1e-6) wave.lag.set(0,0,0);
    wave.last = now;
    const age = now - wave.start;
    // A tap is light. A sustained press takes a moment to build and settle.
    const rise = age >= .31 ? 1 : 1 - Math.exp(-16*age) * Math.cos(29*age);
    wave.depth = (.032 + .078 * grip.force) * (release ? Math.max(.55, rise) : rise);
    if (release) wave.grip = null;
  }

  function update(grips, now) {
    restore();
    let moving = false;
    for (let i = waves.length - 1; i >= 0; i--) {
      const w = waves[i], g = w.grip;
      const age = now - w.last;
      if (g ? grips.get(g.id) !== g || g.section !== section || !(g.rub.exposed || g.patch?.broken) : age >= .56) {
        waves.splice(i, 1);
        continue;
      }
      if (!displaced) {
        basePosition ??= new Float32Array(position.array.length);
        baseNormal ??= new Float32Array(normal.array.length);
        basePosition.set(position.array);
        baseNormal.set(normal.array);
        displaced = true;
      }
      // Let the bulge spread on release, ringing about the *new* dent.
      // Time is absolute, so a slow phone cannot stretch out the oscillation.
      const ring = g ? 1 : Math.cos(25*age) * Math.exp(-6.6*age) * (1 - (age/.56)**4);
      const span = radius * (.58 + .42 * section.openFraction);
      if (w.sample) {
        // Interpolate the exact picked point on the settled mesh, so a
        // slow stroke glides smoothly even on widely spaced triangles.
        const {face: {a,b,c}, barycoord: weight} = w.sample;
        origin.fromArray(basePosition, a*3).multiplyScalar(weight.x);
        origin.addScaledVector(offset.fromArray(basePosition, b*3), weight.y);
        origin.addScaledVector(offset.fromArray(basePosition, c*3), weight.z);
      } else origin.fromArray(basePosition, w.index);
      push.subVectors(localCenter, origin).normalize().multiplyScalar(span*w.depth);
      offset.copy(w.lag).applyMatrix3(toMesh);
      origin.addScaledVector(offset, -.32);
      push.addScaledVector(offset, .72).clampLength(0, span*.15).multiplyScalar(ring);
      flow(position.array, normal.array, origin, push, span * (g ? 1 : 1 + .18 * Math.min(1, age/.28)));
      if (!g || now-w.start < .31 || w.lag.lengthSq() > 0) moving = true;
    }
    if (displaced) position.needsUpdate = normal.needsUpdate = true;
    return moving;
  }

  return {touch, restore, update, clear() { restore(); waves.length = 0; }};
}
