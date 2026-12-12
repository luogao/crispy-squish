import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Mesh, MeshStandardMaterial,
  Quaternion, TetrahedronGeometry, Vector3
} from 'three';

// Pick the hinge on the *deformed* chip. A point on the perimeter stays
// planted as the other side lifts. Both rotation and translation end at
// the initial pose for free flight. No vertex uploads during that motion.
export function hingeFlake(flake, normal, coating) {
  const {node} = flake.patch;
  const {lift, angle} = coating;
  const tangent = new Vector3().crossVectors(normal, new Vector3(0,1,0));
  if (tangent.lengthSq() < .02) tangent.crossVectors(normal, new Vector3(1,0,0));
  tangent.normalize().multiplyScalar(flake.from.x < 0 ? -1 : 1);
  const axis = new Vector3().crossVectors(tangent, normal).normalize();
  const {position, _cut} = node.geometry.attributes;
  const hinge = new Vector3(), v = new Vector3();
  let radius = -Infinity;
  for (let i = 0; i < _cut.count; i++) {
    if (_cut.getX(i) !== 1) continue;
    v.fromBufferAttribute(position,i).applyMatrix4(node.matrixWorld).sub(flake.from);
    const distance = v.dot(tangent);
    if (distance > radius) { radius = distance; hinge.copy(v); }
  }
  const rotation = new Quaternion(), initial = flake.from.clone(), start = flake.fromRot.clone();
  function pose(t) {
    rotation.setFromAxisAngle(axis, -angle * t * (2-t));
    node.position.copy(hinge).applyQuaternion(rotation).negate().add(hinge).add(initial);
    node.quaternion.multiplyQuaternions(rotation, start);
  }
  pose(1);
  flake.from.copy(node.position);
  flake.fromRot.copy(node.quaternion);
  // Kick clear of the shell before gravity takes over. Vary the arc with
  // the hinge side and keep the landing pose and shadows unchanged.
  flake.lip.addScaledVector(normal,.34).addScaledVector(tangent,.24);
  flake.lip.y += .31;
  pose(0);
  flake.start += lift;
  flake.lifting = now => pose(Math.max(0, 1 + (now - flake.start)/lift));
}

// Four overlapping spurts, including simultaneous pinches. The little chips
// aren't pickable, don't change the peel count and cost a single draw.
export function createSplinters(scene) {
  const grain = new TetrahedronGeometry(1);
  grain.scale(1.26,.68,.31);
  const seed = grain.attributes;
  const pieces = Array.from({length:11}, (_, i) => {
    const angle = i * 2.4 + .31;
    return {
      dx: Math.cos(angle) * (i % 3 === 0 ? .94 : .75),
      dy: .53 + Math.sin(angle) * (i % 2 ? .99 : .80),
      dz: .32 + .08*(i%4),
      size: [.085,.049,.064,.04,.090,.058,.045,.071,.038,.066,.034][i],
      axis: new Vector3(Math.cos(angle), .5, Math.sin(angle)).normalize()
    };
  });
  const slots = Array.from({length:4}, () => ({start:-Infinity, origin:new Vector3()}));
  const stride = seed.position.count * pieces.length;
  const geometry = new BufferGeometry();
  function buffer(name) {
    const attribute = new BufferAttribute(new Float32Array(slots.length * stride * 3), 3).setUsage(DynamicDrawUsage);
    geometry.setAttribute(name,attribute);
    return attribute;
  }
  const position = buffer('position'), normal = buffer('normal'), tint = buffer('color');
  const mesh = new Mesh(geometry,new MeshStandardMaterial({vertexColors:true, roughness:.22}));
  mesh.name = 'ShellSplinters';
  mesh.visible = false;
  scene.add(mesh);
  const color = new Color(), edge = new Color(), point = new Vector3(), v = new Vector3(), spin = new Quaternion();
  let cursor = 0;
  return {
    scatter(center, outward, time, coating, pigment, primary, index) {
      const burst = slots[cursor];
      burst.origin.copy(center).addScaledVector(outward,.125);
      burst.start = time;
      burst.scale = primary ? 1 : .74;
      burst.phase = index * 2.4;
      burst.speed = coating.id === 'sugar' ? 1.20 : coating.id === 'chocolate' ? .86 : 1;
      edge.fromArray(coating.rim);
      color.set(pigment);
      if (coating.id === 'chocolate') color.setRGB(.13,.040,.015);
      if (coating.id === 'sugar') color.lerp(edge,.58);
      for (let i=0; i<stride; i++) {
        const chip = Math.floor(i / seed.position.count);
        const c = chip % 3 === 0 || i%6 < 3 ? edge : color;
        tint.setXYZ(cursor*stride+i,c.r,c.g,c.b);
      }
      tint.needsUpdate = true;
      cursor = (cursor+1) % slots.length;
      mesh.visible = true;
    },
    update(now) {
      if (!mesh.visible) return false;
      let active = false;
      for (let i=0; i<slots.length; i++) {
        const b = slots[i], t = (now-b.start)/.36;
        let j = i*stride;
        if (t >= 1) {
          position.array.fill(0,j*3,(j+stride)*3);
          continue;
        }
        // Fast outward snap, then the flakes tumble and drop past the fingertip.
        active = true;
        const reach = b.scale*b.speed*(2*t-t*t);
        const fall = 1.69*t*t;
        for (const piece of pieces) {
          const size = 1.35*b.scale*piece.size*(1-t*t);
          point.set(b.origin.x + piece.dx*reach, b.origin.y + piece.dy*reach - fall, b.origin.z + piece.dz*reach*1.4);
          spin.setFromAxisAngle(piece.axis, b.phase + (5 + 3*piece.dx)*t);
          for (let k=0; k<seed.position.count; k++,j++) {
            v.fromBufferAttribute(seed.position,k).applyQuaternion(spin).multiplyScalar(size).add(point);
            position.setXYZ(j,v.x,v.y,v.z);
            v.fromBufferAttribute(seed.normal,k).applyQuaternion(spin);
            normal.setXYZ(j,v.x,v.y,v.z);
          }
        }
      }
      if (active) position.needsUpdate = normal.needsUpdate = true;
      mesh.visible = active;
      return active;
    },
    clear() {
      mesh.visible = false;
      for (const b of slots) b.start = -Infinity;
      cursor = 0;
    },
    dispose() {
      scene.remove(mesh);
      grain.dispose();
      geometry.dispose();
      mesh.material.dispose();
    }
  };
}
