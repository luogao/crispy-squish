import { BufferAttribute, DynamicDrawUsage, Matrix3, Mesh } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Each chip needs a mat4 for its pose and a mat3 for its inverse-transpose.
// Twelve chips leave headroom under WebGL 1's minimum of 128 vertex uniform vectors.
export const shellsPerDraw = 12;

export function canBatchShell(node) {
  return node.isMesh && node.material.userData?.kind === 'shell' && node.geometry.index &&
    !node.geometry.groups.length && !Object.keys(node.geometry.morphAttributes).length;
}

export function groupShells(nodes) {
  const groups = new Map();
  for (const node of nodes) {
    const layout = Object.entries(node.geometry.attributes).sort(([a], [b]) => a.localeCompare(b))
      .map(([name, attr]) => [name, attr.itemSize, attr.normalized, attr.array.constructor.name].join(':')).join('|');
    const key = [node.material.uuid, node.renderOrder, layout].join('/');
    let group = groups.get(key);
    if (!group) groups.set(key, group = []);
    group.push(node);
  }
  const batches = [];
  for (const group of groups.values()) {
    let chunk = [], vertices = 0;
    for (const node of group) {
      const count = node.geometry.attributes.position.count;
      if (chunk.length === shellsPerDraw || vertices + count > 65535) {
        if (chunk.length) batches.push(chunk);
        chunk = [];
        vertices = 0;
      }
      chunk.push(node);
      vertices += count;
    }
    if (chunk.length) batches.push(chunk);
  }
  return batches;
}

export function makeShellBatch(nodes) {
  const geometry = mergeGeometries(nodes.map(node => node.geometry));
  const proxy = new Mesh(geometry, nodes[0].material);
  proxy.renderOrder = nodes[0].renderOrder;
  const indices = new Float32Array(geometry.attributes.position.count);
  const poses = new Float32Array(shellsPerDraw * 16), normals = new Float32Array(shellsPerDraw * 9);
  const normalMatrix = new Matrix3();
  let offset = 0, firstIndex = 0;
  const members = nodes.map((node, index) => {
    const { attributes } = node.geometry;
    const start = offset, count = attributes.position.count;
    indices.fill(index, start, start + count);
    offset += count;
    const indexStart = firstIndex;
    firstIndex += node.geometry.index.count;
    return { node, start, indexStart, indexEnd: firstIndex, visibleFrame: -1,
      position: attributes.position.version, normal: attributes.normal.version };
  });
  geometry.setAttribute('chipIndex', new BufferAttribute(indices, 1));
  for (const name of ['position', 'normal']) geometry.attributes[name].setUsage(DynamicDrawUsage);

  function syncVertices(member, name) {
    const source = member.node.geometry.attributes[name];
    if (member[name] === source.version) return;
    // The plastic solver owns packed, mutable Float32 positions and normals.
    const target = geometry.attributes[name], start = member.start * 3;
    target.array.set(source.array, start);
    // Members are visited in packed vertex order and uploads flush this frame.
    const ranges = target.updateRanges, previous = ranges[ranges.length - 1];
    if (previous && previous.start + previous.count === start) previous.count += source.array.length;
    else target.addUpdateRange(start, source.array.length);
    target.needsUpdate = true;
    member[name] = source.version;
  }

  function update(frame) {
    let first = Infinity, end = 0;
    members.forEach((member, index) => {
      if (member.visibleFrame !== frame) {
        poses[index * 16 + 15] = 0;
        return;
      }
      first = Math.min(first, member.indexStart);
      end = member.indexEnd;
      const matrix = member.node.matrixWorld;
      matrix.toArray(poses, index * 16);
      normalMatrix.getNormalMatrix(matrix).toArray(normals, index * 9);
      syncVertices(member, 'position');
      syncVertices(member, 'normal');
    });
    geometry.setDrawRange(end ? first : 0, end ? end - first : 0);
    return end > 0;
  }
  return { proxy, members, poses, normals, update };
}
