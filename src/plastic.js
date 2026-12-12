import * as THREE from 'three';

// Chord distances on the unit sphere of material directions. Inner pressure
// and outward flow meet smoothly at the edge of the fingertip.
const pad2 = 0.56 ** 2;
const rim2 = 1.0;
const rimWidth2 = rim2 - pad2;
const minRadius = 0.52, maxRadius = 1.20;
const minVolume = minRadius ** 3 - 1, maxVolume = maxRadius ** 3 - 1;

function packed(attribute) {
  const copy = new THREE.BufferAttribute(new Float32Array(attribute.count * 3), 3);
  for (let i = 0; i < attribute.count; i++) copy.setXYZ(i, attribute.getX(i), attribute.getY(i), attribute.getZ(i));
  return copy;
}

function preparePart({ node, anchor = node, coating = null, kind }, center) {
  const geometry = node.geometry;
  const original = packed(geometry.attributes.position), normals = packed(geometry.attributes.normal);
  const rest = original.clone().applyMatrix4(node.matrixWorld);
  geometry.setAttribute('restPoint', rest);
  const position = original.clone().setUsage(THREE.DynamicDrawUsage);
  const normal = normals.clone().setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', normal);
  const directions = rest.clone(), invRadii = new Float32Array(rest.count);
  const radial = new THREE.Vector3();
  for (let i = 0; i < rest.count; i++) {
    radial.fromBufferAttribute(rest, i).sub(center);
    invRadii[i] = radial.lengthSq() > 1e-12 ? 1 / radial.length() : 0;
    radial.multiplyScalar(invRadii[i]);
    directions.setXYZ(i, radial.x, radial.y, radial.z);
  }

  const localCenter = node.worldToLocal(center.clone());
  geometry.computeBoundingBox();
  const box = geometry.boundingBox, low = box.min.clone(), high = box.max.clone();
  // Raycasts must also see ridges beyond the original shell and compressed chips.
  for (const scale of [minRadius, maxRadius]) {
    box.expandByPoint(localCenter.clone().lerp(low, scale));
    box.expandByPoint(localCenter.clone().lerp(high, scale));
  }
  geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  const volume = new Float32Array(rest.count);
  const fillVolume = kind === 'core' ? new THREE.BufferAttribute(volume, 1).setUsage(THREE.DynamicDrawUsage) : null;
  if (fillVolume) geometry.setAttribute('fillVolume', fillVolume);
  return {
    node, kind, anchor, parent: anchor.parent, coating, rest, directions, invRadii,
    bounds: new THREE.Box3().setFromBufferAttribute(directions), dirty: false,
    original, normals, position, normal, localCenter, gradientToLocal: new THREE.Matrix3().setFromMatrix4(node.matrixWorld).transpose(),
    volume, fillVolume, gradients: new Float32Array(rest.count * 3)
  };
}

// Lump each triangle's tetrahedral volume around the body centre onto its
// three vertices. Only the closed filling is measured; its shell and decorations
// display the same field but do not count as extra material in the reservoir.
function volumeWeights(part, center) {
  const weights = new Float64Array(part.rest.count);
  const index = part.node.geometry.index;
  const count = index ? index.count : part.rest.count;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < count; i += 3) {
    const ia = index ? index.getX(i) : i, ib = index ? index.getX(i+1) : i+1, ic = index ? index.getX(i+2) : i+2;
    a.fromBufferAttribute(part.rest, ia).sub(center);
    b.fromBufferAttribute(part.rest, ib).sub(center);
    c.fromBufferAttribute(part.rest, ic).sub(center);
    const share = Math.abs(a.dot(b.cross(c))) / 18;
    weights[ia] += share;
    weights[ib] += share;
    weights[ic] += share;
  }
  return weights;
}

export function createPlasticBody(pickable, center) {
  const parts = pickable.map(part => preparePart(part, center));
  let filling = parts.filter(part => part.kind === 'core');
  if (!filling.length && parts.length) filling = [parts.find(part => part.node === part.anchor) || parts[0]];
  for (const part of filling) part.weights = volumeWeights(part, center);
  const contactDir = new THREE.Vector3(), drift = new THREE.Vector3(), dir = new THREE.Vector3();
  const gradient = new THREE.Vector3(), kernelGrad = new THREE.Vector3(), radial = new THREE.Vector3(), normal = new THREE.Vector3();

  function press(contact, load, previousContact) {
    if (!(load > 0)) return;
    contactDir.copy(contact).sub(center).normalize();
    drift.set(0, 0, 0);
    if (previousContact) {
      drift.subVectors(contact, previousContact);
      drift.addScaledVector(contactDir, -drift.dot(contactDir)).multiplyScalar(5);
      drift.clampLength(0, 0.78);
    }
    let displaced = 0, capacity = 0;
    for (const part of filling) {
      const directions = part.directions.array;
      for (let i = 0, j = 0; i < part.rest.count; i++, j += 3) {
        const dx = directions[j] - contactDir.x, dy = directions[j + 1] - contactDir.y, dz = directions[j + 2] - contactDir.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= rim2) continue;
        if (d2 < pad2) {
          displaced += part.weights[i] * (part.volume[i] - minVolume) * (1 - d2 / pad2) ** 2;
        } else {
          const u = (d2 - pad2) / rimWidth2, ring = 4 * u * (1 - u);
          const tilt = 1 + (drift.x * dx + drift.y * dy + drift.z * dz);
          capacity += part.weights[i] * (maxVolume - part.volume[i]) * ring * ring * tilt;
        }
      }
    }
    if (displaced <= 0 || capacity <= 0) return;
    // Overdamped plastic flow: pressure moves a bounded fraction toward yield.
    // Transfer only what the receiving ring can accept and keep the two volume
    // fluxes equal. With no further input the field remains at rest.
    const inward = Math.min(-Math.expm1(-load), capacity / (displaced * (1 + drift.length())));
    const outward = inward * displaced / capacity;

    for (const part of parts) {
      if (part.anchor.parent !== part.parent || (part.coating && !part.coating.visible)) continue;
      if (part.bounds.distanceToPoint(contactDir) >= 1) continue;
      // preparePart packs GLTF attributes once. Access those floats directly in
      // the brush; general attribute accessors also handle interleaved and normalized data.
      const directions = part.directions.array, positions = part.position.array, normals = part.normal.array;
      let changed = false;
      for (let i = 0, j = 0; i < part.rest.count; i++, j += 3) {
        const dx = directions[j] - contactDir.x, dy = directions[j + 1] - contactDir.y, dz = directions[j + 2] - contactDir.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= rim2) continue;
        let weight, target;
        if (d2 < pad2) {
          const u = 1 - d2 / pad2;
          weight = inward * u * u;
          target = minVolume;
          kernelGrad.set(dx, dy, dz).multiplyScalar(-4 * inward * u / pad2);
        } else {
          const u = (d2 - pad2) / rimWidth2, ring = 4 * u * (1 - u);
          const tilt = 1 + (drift.x * dx + drift.y * dy + drift.z * dz);
          weight = outward * ring * ring * tilt;
          target = maxVolume;
          kernelGrad.set(dx, dy, dz).multiplyScalar(16 * outward * ring * (1 - 2 * u) * tilt / rimWidth2)
            .addScaledVector(drift, outward * ring * ring);
        }
        const available = target - part.volume[i];
        part.volume[i] += available * weight;
        const scale = Math.cbrt(1 + part.volume[i]);
        radial.fromArray(part.original.array, j).sub(part.localCenter);
        positions[j] = part.localCenter.x + radial.x * scale;
        positions[j + 1] = part.localCenter.y + radial.y * scale;
        positions[j + 2] = part.localCenter.z + radial.z * scale;

        // Differentiate the angular brush in the original mesh coordinates.
        // Apply the cofactor of this deformation to the artist's smooth normal.
        dir.fromArray(directions, j);
        kernelGrad.addScaledVector(dir, -dir.dot(kernelGrad)).multiplyScalar(part.invRadii[i]).applyMatrix3(part.gradientToLocal);
        gradient.fromArray(part.gradients, j).multiplyScalar(1 - weight).addScaledVector(kernelGrad, available);
        gradient.toArray(part.gradients, j);
        gradient.multiplyScalar(1 / (3 * scale * scale));
        normal.fromArray(part.normals.array, j);
        const nRadial = normal.dot(radial);
        normal.multiplyScalar(scale + radial.dot(gradient)).addScaledVector(gradient, -nRadial).normalize();
        normal.toArray(normals, j);
        changed = true;
      }
      if (changed) {
        part.position.needsUpdate = part.normal.needsUpdate = true;
        if (part.fillVolume) part.fillVolume.needsUpdate = true;
        part.dirty = true;
      }
    }
  }

  function reset() {
    for (const part of parts) {
      if (!part.dirty) continue;
      part.volume.fill(0);
      part.gradients.fill(0);
      part.position.array.set(part.original.array);
      part.normal.array.set(part.normals.array);
      if (part.fillVolume) part.fillVolume.needsUpdate = true;
      part.position.needsUpdate = part.normal.needsUpdate = true;
      part.dirty = false;
    }
  }
  return { press, reset };
}
