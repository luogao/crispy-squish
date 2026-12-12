import * as THREE from 'three';
import { peachFeedback, peelCount } from './peach.js';
import { createSplinters, hingeFlake } from './fracture.js';
import { toys } from './toys.js';
import { coatings } from './coatings.js';
import { createJelly } from './jelly.js';
import { createPlasticBody } from './plastic.js';
import { poseAboutCenter, turnInView } from './rotation.js';
import { browserStageHost } from './stage-host.js';
import { dressMaterial, makeShadowMaterial, makeSurfaceControls, scarCount } from './material.js';

const clamp = THREE.MathUtils.clamp;
const up = new THREE.Vector3(0, 1, 0);
const work = new THREE.Vector3();
const tintAxis = new THREE.Vector3(0.24, 0.1, 1).normalize();
const supportedKinds = new Map([['Shell', 'shell'], ['Core', 'core'], ['Coating', 'shell'], ['Feature', 'feature']]);
const shortPressTime = 0.10;

function freeModel(model, resources = new Set()) {
  model.traverse(node => {
    if (!node.isMesh) return;
    resources.add(node.geometry);
    for (const mat of [node.material].flat()) resources.add(mat);
  });
  const textures = new Set();
  for (const resource of resources) {
    if (resource.isMaterial) {
      for (const item of Object.values(resource)) if (item?.isTexture) textures.add(item);
    }
    resource.dispose();
  }
  for (const texture of textures) {
    texture.dispose();
    texture.source?.data?.close?.();
  }
}

function ownerKind(node) {
  for (let item = node; item; item = item.parent) {
    const kind = supportedKinds.get(item.name.split('_')[0]);
    if (kind) return kind;
  }
  return 'feature';
}

// At steep angles ears and decorations can cover the body. The first visible
// hit is the pressure point. Other hits only help identify the filling below it.
export function castToyRay(ray, actor, targets, results) {
  targets.length = results.length = 0;
  for (const { node } of actor.pickable) {
    let parent = node;
    while (parent && parent.visible && parent !== actor.model) parent = parent.parent;
    if (parent === actor.model) targets.push(node);
  }
  return ray.intersectObjects(targets, false, results)[0];
}

// Core_Body owns the numbered chips and features. Additional closed parts use
// the same section name on their Core, Coating and Shell nodes in the model.
function sectionName(node) {
  for (let item = node; item; item = item.parent) {
    const match = /^(?:Core|Coating|Shell)_([A-Za-z]+)(?:_|$)/.exec(item.name);
    if (match && match[1] !== 'Intact') return match[1];
  }
  return 'Body';
}

function linkShellEdges(section) {
  // Chips have separate GLTF vertices along each shared cut. Match those cuts
  // in the original model coordinates, before any pressure or rotation.
  const owners = new Map();
  for (const { node, patch } of section.parts) {
    if (!patch) continue;
    const points = node.geometry.attributes.restPoint;
    for (let i = 0; i < points.count; i++) {
      const key = Math.round(points.getX(i) * 10000) + ',' + Math.round(points.getY(i) * 10000) + ',' + Math.round(points.getZ(i) * 10000);
      const other = owners.get(key);
      if (!other) owners.set(key, patch);
      else if (other !== patch) {
        patch.neighbors.add(other);
        other.neighbors.add(patch);
      }
    }
  }
}

function prepareModel(model, toyId, reducedMotion) {
  const sources = new Set();
  const dressed = new Map();
  const patches = [];
  const pickable = [];
  const sections = new Map(), byNode = new Map(), byAnchor = new Map();
  model.updateWorldMatrix(true, true);
  const bounds = new THREE.Box3().setFromObject(model, true);
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  let coating;
  model.traverse(node => {
    const id = sectionName(node);
    if (!sections.has(id)) sections.set(id, { parts: [], patches: [], chipMeshes: [], uniforms: makeSurfaceControls() });
    const section = sections.get(id);
    if (node.name === 'Coating_Intact') coating = node;
    if (node.name === 'Coating_' + id) section.coating = node;
    if (/^Core_/.test(node.name) && !section.bounds) section.bounds = new THREE.Box3().setFromObject(node, true);
    if (/^Shell_/.test(node.name) && !/^Shell_/.test(node.parent?.name || '')) {
      const patchCenter = new THREE.Box3().setFromObject(node, true).getCenter(new THREE.Vector3());
      const patch = {
        node, parent: node.parent, center: patchCenter, position: node.position.clone(),
        rotation: node.quaternion.clone(), scale: node.scale.clone(), broken: false, index: patches.length, neighbors: new Set()
      };
      patches.push(patch);
      section.patches.push(patch);
      byAnchor.set(node, patch);
    }
    if (!node.isMesh) return;
    const kind = ownerKind(node);
    let anchor = node;
    for (let ancestor = node; ancestor !== model; ancestor = ancestor.parent) {
      if (/^Shell_/.test(ancestor.name) || ancestor.name === 'Coating_Intact') anchor = ancestor;
    }
    const isCoating = anchor === coating;
    if (isCoating && !section.coating) section.coating = coating;
    const part = { node, kind, anchor, patch: byAnchor.get(anchor), section, coating: isCoating ? section.coating : null };
    pickable.push(part);
    section.parts.push(part);
    byNode.set(node, part);
    if (part.patch) section.chipMeshes.push(node);
    function materialFor(mat) {
      const key = mat.uuid + kind + id;
      if (!dressed.has(key)) dressed.set(key, dressMaterial(mat, kind, section.uniforms));
      sources.add(mat);
      return dressed.get(key);
    }
    node.material = Array.isArray(node.material) ? node.material.map(materialFor) : materialFor(node.material);
  });
  // Decorations retain their own material and touch surface until the chip beneath them leaves.
  const chipsByName = new Map(patches.map(patch => [patch.node.name, patch]));
  for (const {node} of pickable) {
    const patch = chipsByName.get(node.userData.shellAnchor);
    if (!patch) continue;
    (patch.decorations ??= []).push({node, parent:node.parent, position:node.position.clone(),
      rotation:node.quaternion.clone(), scale:node.scale.clone()});
  }
  const body = sections.get('Body')?.bounds || bounds;
  const bodyCenter = body.getCenter(new THREE.Vector3());
  const bodySize = body.getSize(new THREE.Vector3());
  for (const section of sections.values()) {
    const sectionBounds = section.bounds || body;
    const sectionCenter = sectionBounds.getCenter(new THREE.Vector3());
    const axes = sectionBounds.getSize(new THREE.Vector3());
    axes.multiply(axes);
    for (const patch of section.patches) patch.normal = patch.center.clone().sub(sectionCenter).divide(axes).normalize();
    section.plastic = createPlasticBody(section.parts, sectionCenter);
    if (!reducedMotion) section.jelly = createJelly(section, sectionCenter);
    linkShellEdges(section);
  }
  // Frame the complete turn, including ears and the width of a squeezed toy.
  let radiusSquared = 0;
  const maxStretch = new THREE.Vector3(1.13, 1, 1 / (1.13 * 0.77));
  for (const { node } of pickable) {
    const rest = node.geometry.attributes.restPoint;
    for (let i = 0; i < rest.count; i++) {
      work.fromBufferAttribute(rest, i).sub(center).multiply(maxStretch);
      radiusSquared = Math.max(radiusSquared, work.lengthSq());
    }
  }
  const turnDiameter = 2 * Math.sqrt(radiusSquared);
  return { toyId, model, patches, pickable, byNode, sections, sources, center, size, bodyCenter, bodySize, turnDiameter };
}

export async function createStage(canvas, {
  onState = () => {}, onSound = () => {}, onReady = () => {}, onError = () => {},
  onCancel = () => {}, onInteractionChange = () => {}, reducedMotion = false, loadModel, loadCoatingImage, host, overlay, createRenderer
}) {
  const platform = host || browserStageHost(canvas);
  function bounds() {
    if (!host) return platform.bounds();
    const { windowWidth, windowHeight } = host.getWindowInfo();
    return { left: 0, top: 0, width: windowWidth, height: windowHeight };
  }
  function cursor(value) {
    if (!host) canvas.style.cursor = value;
  }
  const makeRenderer = createRenderer ?? (await import('./engine-renderer.js')).createGameRenderer;
  const renderer = await makeRenderer(canvas, { overlay, onDeviceLost: contextLost });
  const scene = new THREE.Scene();
  const splinters = reducedMotion ? null : createSplinters(scene);
  const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 50);
  const rig = new THREE.Group();
  scene.add(rig);
  const pad = new THREE.PlaneGeometry(2, 2);
  function shadow(alpha, width, depth, y) {
    const mesh = new THREE.Mesh(pad, makeShadowMaterial(alpha));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    mesh.scale.set(width, depth, 1);
    mesh.renderOrder = -2;
    scene.add(mesh);
    return mesh;
  }
  const floorShadow = shadow(0.36, 1.73, 1.18, -0.06);
  floorShadow.position.x = 0.09;
  floorShadow.position.z = -0.02;
  const contactShadow = shadow(0.44, 1.05, 0.79, -0.053);
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pickTargets = [], pickResults = [], chipHits = [];
  const projectedCenter = new THREE.Vector3();
  const screenRight = new THREE.Vector3();
  const targetRotation = new THREE.Quaternion();
  const inverseRotation = new THREE.Quaternion();
  const coatingImages = new Map();
  let coating = coatings[0], coatingRevision = 0;
  const pointers = new Map(), grips = new Map();
  let interactionActive = false, interactionCounted = false;
  let actor, loading = false, disposed = false, request = 0, frame = 0;
  let previousTime = 0, rotationDrag = null;
  let presses = 0, escaped = 0, compression = 0;
  let visible = host ? true : !document.hidden, failed = false;
  let heldPeel = false;
  let lastReport = '', cracked = false, scarCursor = 0, lastWidth = 0, lastHeight = 0;
  let flakes = [];
  let wakeTimer, wakeAt;

  function reportInteraction(event) {
    const active = pointers.size > 0 || grips.has('keyboard');
    if (active === interactionActive) return;
    interactionActive = active;
    if (!active) interactionCounted = false;
    onInteractionChange(active, event);
  }

  function signal() {
    let pressure = 0;
    let phase = 'idle';
    for (const grip of grips.values()) {
      pressure = Math.max(pressure, grip.force);
      if (grip.onSoft) phase = 'soft';
      else if (phase !== 'soft' && grip.cracked) phase = 'crack';
      else if (phase === 'idle') phase = 'press';
    }
    const broken = actor?.patches.length ? escaped / actor.patches.length : 0;
    if (broken === 1) phase = 'soft';
    const key = [Math.round(pressure * 100), escaped, presses, phase, cracked, heldPeel].join('|');
    if (key === lastReport) return;
    lastReport = key;
    onState({ pressure, broken, presses, phase, cracked, heldPeel });
  }

  function showFrame() {
    if (wakeTimer !== undefined) {
      clearTimeout(wakeTimer);
      wakeTimer = undefined;
    }
    if (!disposed && !failed && !frame && visible) frame = requestAnimationFrame(update);
  }

  function resize() {
    const { width, height } = bounds();
    if (!width || !height) return;
    lastWidth = width;
    lastHeight = height;
    renderer.setPixelRatio(Math.min(platform.getWindowInfo().pixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    const aspect = width / height;
    const modelHeight = actor?.size.y || 2.32;
    const modelWidth = actor?.size.x || 2.56;
    const turnHeight = (actor?.turnDiameter || 0) / 0.90;
    // The mini game's tickets occupy the same canvas as the toy. Frame a full
    // turn between them, including on short screens, with matching raycasts.
    const playArea = overlay?.playArea;
    const freeHeight = playArea ? Math.max(1, playArea.bottom - playArea.top) : height;
    const viewHeight = Math.max(modelHeight / 0.66, modelWidth / (aspect * 0.75), turnHeight * height / freeHeight, turnHeight / aspect);
    camera.left = -viewHeight * aspect / 2;
    camera.right = -camera.left;
    const midY = playArea ? (playArea.top + playArea.bottom) / (2 * height) : 0.5;
    camera.top = midY * viewHeight;
    camera.bottom = camera.top - viewHeight;
    const focus = playArea && actor ? actor.center.clone() : new THREE.Vector3(0, modelHeight * 0.48, 0);
    camera.position.copy(focus).add(new THREE.Vector3(1.22, 1.82, 8.05));
    camera.lookAt(focus);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    showFrame();
  }

  function updatePose() {
    if (actor) poseAboutCenter(rig, actor.center, compression);
  }

  function removeFlakeShadow(flake) {
    scene.remove(flake.shadow);
    flake.shadow.material.dispose();
  }

  function clearFlakes() {
    for (const flake of flakes) removeFlakeShadow(flake);
    flakes = [];
    if (!actor) return;
    for (const patch of actor.patches) {
      if (!patch.broken) continue;
      for (const detail of patch.decorations ?? []) {
        detail.parent.add(detail.node);
        detail.node.position.copy(detail.position);
        detail.node.quaternion.copy(detail.rotation);
        detail.node.scale.copy(detail.scale);
      }
      patch.parent.add(patch.node);
      patch.node.position.copy(patch.position);
      patch.node.quaternion.copy(patch.rotation);
      patch.node.scale.copy(patch.scale);
      patch.node.visible = true;
      patch.broken = false;
    }
  }

  function reset() {
    cancel(false);
    clearFlakes();
    for (const section of actor?.sections.values() || []) {
      if (section.coating) {
        section.coating.visible = true;
        for (const patch of section.patches) patch.node.visible = false;
      }
      section.openFraction = 0;
      section.plastic.reset();
      for (const scar of section.uniforms.uScars.value) scar.set(0, 0, 0, 0);
    }
    escaped = presses = compression = scarCursor = 0;
    targetRotation.identity();
    rig.quaternion.identity();
    lastReport = '';
    cracked = heldPeel = false;
    cursor('grab');
    updatePose();
    signal();
    showFrame();
    if (actor && !loading) onReady();
  }

  function removeActor() {
    clearFlakes();
    if (actor) {
      rig.remove(actor.model);
      freeModel(actor.model, actor.sources);
      actor = null;
    }
  }

  async function setCoating(id) {
    const next = coatings.find(option => option.id === id);
    if (!next) throw new Error('未知外壳材质 ' + id);
    if (!actor || loading || failed || disposed) return false;
    const revision = ++coatingRevision;
    const toyRequest = request;
    const current = () => revision === coatingRevision && toyRequest === request && !disposed && !failed;
    if (next === coating) return true;
    const path = next.toyPaths?.[actor.toyId] ?? next.path;
    let image;
    if (path) {
      let pending = coatingImages.get(path);
      if (!pending) {
        pending = loadCoatingImage(path);
        coatingImages.set(path, pending);
      }
      try {
        image = await pending;
        if (!image?.width || !image.height) throw new Error('无法读取外壳贴图 ' + path);
      } catch (error) {
        if (coatingImages.get(path) === pending) coatingImages.delete(path);
        if (!current()) return false;
        throw error;
      }
    }
    if (!current()) return false;
    renderer.setCoating(next, image);
    coating = next;
    showFrame();
    return true;
  }

  async function setToy(id) {
    const current = ++request;
    loading = true;
    cancel(false);
    try {
      const model = await loadModel(id);
      if (disposed || current !== request) {
        freeModel(model);
        return;
      }
      removeActor();
      actor = prepareModel(model, id, reducedMotion);
      actor.pigment = toys.find(toy => toy.id === id)?.shell ?? '#f5b586';
      if (id === 'peach') {
        const core = model.getObjectByName('Core_Body'), skin = model.getObjectByName('Coating_Intact');
        if (core?.geometry.attributes._fox && skin) actor.peach = peachFeedback(core, skin, reducedMotion);
      }
      if (coating !== coatings[0]) {
        renderer.setCoating(coatings[0]);
        coating = coatings[0];
      }
      rig.add(model);
      loading = false;
      reset();
      resize();
    } catch (error) {
      if (!disposed && current === request) {
        loading = false;
        onError(error);
        throw error;
      }
    }
  }

  function hitAt(x, y, normalized = false) {
    if (!actor || loading) return null;
    if (normalized) ndc.set(x, y);
    else {
      const rect = bounds();
      ndc.set((x - rect.left) / rect.width * 2 - 1, 1 - (y - rect.top) / rect.height * 2);
    }
    ray.setFromCamera(ndc, camera);
    const hit = castToyRay(ray, actor, pickTargets, pickResults);
    if (!hit) return null;
    // The ray intersects the current dent. Interpolating its original triangle
    // locates the same material point for later dents and shell cracks.
    const { a, b, c } = hit.face;
    const local = THREE.Triangle.getInterpolatedAttribute(hit.object.geometry.attributes.restPoint,
      a, b, c, hit.barycoord, new THREE.Vector3());
    const front = actor.byNode.get(hit.object), section = front.section;
    // A protruding eye can be squeezed, but only its own supporting shell may peel.
    const supportHit = front.kind !== 'feature' ? hit : pickResults.find(result => {
      const part = actor.byNode.get(result.object);
      return part.section === section && part.kind !== 'feature';
    });
    const support = supportHit && actor.byNode.get(supportHit.object);
    let patch = support?.patch;
    if (support?.coating) {
      // The intact skin is a separate continuous mesh. Cast the same ray into
      // its hidden chip triangles. An intersection beyond the filling is on the far side.
      chipHits.length = 0;
      const chip = ray.intersectObjects(section.chipMeshes, false, chipHits)[0];
      const core = pickResults.find(result => {
        const part = actor.byNode.get(result.object);
        return part.section === section && part.kind === 'core';
      });
      if (chip && (!core || chip.distance <= core.distance)) patch = actor.byNode.get(chip.object).patch;
    }
    const kind = patch ? 'shell' : 'core';
    // Project the three ellipsoid axes onto camera right for spatial sound,
    // including a toy lying on its side.
    projectedCenter.copy(actor.bodyCenter).applyMatrix4(rig.matrixWorld).project(camera);
    screenRight.setFromMatrixColumn(camera.matrixWorld, 0).applyQuaternion(inverseRotation.copy(rig.quaternion).invert());
    const width = Math.hypot(actor.bodySize.x * rig.scale.x * screenRight.x,
      actor.bodySize.y * rig.scale.y * screenRight.y,
      actor.bodySize.z * rig.scale.z * screenRight.z) / (camera.right - camera.left);
    const pan = clamp((ndc.x - projectedCenter.x) / Math.max(width, 0.001), -1, 1);
    // A hand on the back of the toy must not wake the fox through its body.
    const tail = escaped === actor.patches.length && hit.object.geometry.attributes._fox?.getX(a) === 1;
    const sample = front.kind === 'core' ? {face: hit.face, barycoord: hit.barycoord} : null;
    return { local, kind, section, patch, pan, tail, sample, toyWidthPx: width * lastWidth, exposed: support?.kind === 'core' };

  }

  function play(grip, kind, strength) {
    onSound(kind, clamp(strength, 0, 1), grip.pan, grip.source);
  }

  function beginGrip(hit, id, source, x, y) {
    if (!hit || grips.has(id)) return;
    targetRotation.copy(rig.quaternion);
    const onSoft = hit.kind === 'core' || escaped === actor.patches.length;
    const started = performance.now() / 1000;
    const grip = { id, source, pan: hit.pan, started, force: 0.10, onSoft, cracked: false,
      tail: hit.tail, squeeze: 0, peeled: false, pendingMove: null,
      scar: -1, coating, nextBreak: coating.firstPeel, neighbors: new Set(), section: hit.section, patch: hit.patch,
      contact: hit.local, sample: hit.sample, lastStamp: hit.local.clone(), appliedLoad: 0,
      rub: { exposed: hit.exposed, x, y, dx: 0, dy: 0, start: started, last: started, sounded: -Infinity } };
    grips.set(id, grip);
    grip.section.jelly?.touch(grip, started);
    reportInteraction();
    if (!interactionCounted) presses++;
    interactionCounted = true;
    cursor('grabbing');
    play(grip, onSoft ? 'soft' : 'tap', onSoft ? 0.42 : 0.62);
    signal();
    showFrame();
  }

  function release(id = grips.keys().next().value) {
    const grip = grips.get(id);
    if (!grip) return;
    if (grip.pendingMove) applyPointerMove(grip);
    const now = performance.now() / 1000, held = now - grip.started + grip.squeeze;
    updateGrip(grip, now, true);
    if (!grip.onSoft && held >= shortPressTime && held < grip.coating.firstPeel) {
      fracture(grip, now, held, 1);
      // A peach chip pivots while the adjacent edge stays on the fruit.
      // Softer toys flatten enough to slide a second lip over the contact.
      if (!actor.peach) {
        updatePose();
        const lip = hitAt(grip.rub.x, grip.rub.y)?.patch;
        if (lip && !lip.broken && grip.patch.neighbors.has(lip) && lip.normal.dot(grip.patch.normal) >= 0) detach(grip, lip, now);
      }
    }
    if (grip.tail) actor.peach?.release(now);
    if (grip.force > 0.28 || grip.onSoft) play(grip, 'release', grip.force * (grip.onSoft ? 0.87 : 0.50));
    grips.delete(id);
    reportInteraction();
    if (!grips.size) cursor('grab');
    signal();
    showFrame();
  }

  function growScar(grip, point, radius) {
    const scars = grip.section.uniforms.uScars.value;
    if (grip.scar < 0 || work.copy(scars[grip.scar]).distanceTo(point) > 0.40) {
      const nearby = scars.findIndex(s => s.w > 0 && work.copy(s).distanceTo(point) < 0.18);
      grip.scar = nearby >= 0 ? nearby : scarCursor++ % scarCount;
      if (nearby < 0) scars[grip.scar].set(point.x, point.y, point.z, 0);
    }
    scars[grip.scar].w = Math.max(scars[grip.scar].w, radius);
  }

  function showPieces(section) {
    if (!section.coating?.visible) return;
    section.coating.visible = false;
    for (const p of section.patches) p.node.visible = true;
  }

  function detach(grip, patch, time, burst = false) {
    showPieces(grip.section);
    const node = patch.node;
    const normal = patch.normal.clone().applyQuaternion(rig.quaternion).normalize();
    // The chip's face has moved relative to its authored pivot. Launch and land
    // it using the actual deformed vertices, so the detached shape stays rigid.
    const center = new THREE.Box3().setFromObject(node, true).getCenter(new THREE.Vector3());
    for (const detail of patch.decorations ?? []) node.attach(detail.node);
    scene.attach(node);
    const origin = node.position.clone();
    const flat = new THREE.Vector3(center.x, 0, center.z);
    if (flat.lengthSq() < 0.02) flat.copy(tintAxis).setY(0);
    flat.normalize();
    const seed = Math.sin((patch.index + 1) * 40.349) * 43758.545;
    const variety = seed - Math.floor(seed);
    const offset = variety * 0.47 - 0.235;
    const reach = 1.12 + variety * 0.32;
    const edge = flat.clone().multiplyScalar(reach);
    edge.x *= actor.bodySize.x * 0.52;
    edge.z *= actor.bodySize.z * 0.53;
    edge.add(new THREE.Vector3(flat.z * offset, 0, -flat.x * offset));
    const endRotation = new THREE.Quaternion().setFromUnitVectors(normal, up).multiply(node.quaternion);
    endRotation.premultiply(new THREE.Quaternion().setFromAxisAngle(up, offset * 2.8));
    const fromRot = node.quaternion.clone();
    node.quaternion.copy(endRotation);
    node.position.set(0, 0, 0);
    node.updateMatrixWorld(true);
    const flatBounds = new THREE.Box3().setFromObject(node, true);
    const landing = edge.clone().sub(flatBounds.getCenter(new THREE.Vector3()));
    landing.y = 0.002 - flatBounds.min.y;
    node.position.copy(origin);
    node.quaternion.copy(fromRot);
    node.updateMatrixWorld(true);
    const lip = center.clone().addScaledVector(flat, 0.25 + 0.12 * variety).sub(center.clone().sub(origin));
    lip.y = Math.max(origin.y * 0.8, 0.16);
    const shade = shadow(0.23, 0.24, 0.19, -0.008);
    shade.position.x = edge.x;
    shade.position.z = edge.z;
    shade.visible = false;
    const flake = { patch, shadow: shade, start: time, duration: reducedMotion ? 0.20 : 0.39 + variety * 0.20,
      from: origin, lip, landing, fromRot, endRotation, startScale: node.scale.clone(), dismiss: null };
    if (!reducedMotion && node.geometry?.attributes._cut) hingeFlake(flake, normal, grip.coating);
    if (burst) splinters?.scatter(center, normal, time, grip.coating, actor.pigment, !grip.peeled, patch.index);
    if (actor.peach) {
      // Remove even the last few crumbs once the table has settled.
      flake.expires = flake.start + flake.duration + .75;
    }
    flakes.push(flake);
    const live = flakes.filter(f => f.dismiss === null);
    if (live.length > 10) live[0].dismiss = time;
    patch.broken = true;
    grip.section.openFraction += 1 / grip.section.patches.length;
    escaped++;
  }

  function moveFlakes(now) {
    let moving = false;
    for (let i = flakes.length - 1; i >= 0; i--) {
      const f = flakes[i];
      const node = f.patch.node;
      if (now < f.start && f.lifting) {
        f.lifting(now);
        moving = true;
        continue;
      }
      if (f.expires && f.dismiss === null) {
        if (now >= f.expires) f.dismiss = f.expires;
        else wakeAt = Math.min(wakeAt, f.expires);
      }
      const t = clamp((now - f.start) / f.duration, 0, 1);
      if (t < 1 || !f.settled) {
        node.position.copy(f.from).lerp(f.lip, t).lerp(work.copy(f.lip).lerp(f.landing, t), t);
        node.quaternion.slerpQuaternions(f.fromRot, f.endRotation, t * t * (3 - 2 * t));
        f.shadow.visible = t > 0.65;
        f.shadow.material.uniforms.uOpacity.value = Math.max(0, t - 0.65) * 0.63;
        f.settled = t === 1;
        moving = true;
      }
      if (f.dismiss === null) continue;
      const shrink = 1 - clamp((now - f.dismiss) / 0.27, 0, 1);
      node.scale.copy(f.startScale).multiplyScalar(Math.max(shrink, 0.001));
      f.shadow.material.uniforms.uOpacity.value *= shrink;
      moving = true;
      if (shrink === 0) {
        node.visible = false;
        removeFlakeShadow(f);
        flakes.splice(i, 1);
      }
    }
    return moving;
  }

  function fracture(grip, now, held, limit) {
    const seed = grip.patch;
    // A long peel can roll over the shoulder of a peach. Stay connected
    // to the touched chip and never skip through the core to the far face.
    const reach = actor.peach ? 1.72 : 1.40;
    const radius = Math.min(reach, 0.55 + held * 0.56);
    const minDot = actor.peach ? -Math.max(0, radius - 1.36) : 0;
    const nearby = grip.section.patches.filter(p => !p.broken && p.normal.dot(seed.normal) >= minDot)
      .map(patch => ({ patch, distance: patch.center.distanceTo(grip.contact) }))
      .filter(candidate => candidate.distance <= radius)
      .sort((a, b) => a.distance - b.distance);
    let count = 0;
    while (count < limit) {
      const next = !seed.broken ? seed : nearby.find(({ patch }) => !patch.broken && grip.neighbors.has(patch))?.patch;
      if (!next) break;
      detach(grip, next, now, count === 0);
      for (const neighbor of next.neighbors) grip.neighbors.add(neighbor);
      count++;
    }
    if (count) {
      // The first wafer snaps much louder than the quiet line spreading
      // through it. A short release still breaks the wafer, even at low force.
      if (!grip.peeled) growScar(grip, grip.contact, .60);
      const strength = !grip.peeled ? (held < grip.coating.firstPeel ? .63 : .91)
        : Math.min(.98, .45 + .095*count + .14*grip.force);
      play(grip, 'crack', strength);
      grip.cracked = cracked = true;
    }
    if (escaped === actor.patches.length || (!count && radius >= reach)) {
      grip.onSoft = true;
    }
    return count;
  }

  function indent(grip, finishing) {
    const load = clamp((grip.force - 0.18) / 0.82, 0, 1);
    const increase = load - grip.appliedLoad;
    const travel = grip.contact.distanceTo(grip.lastStamp);
    const pressureChanged = increase >= 0.035 || (increase > 0 && (load === 1 || finishing));
    if (!load || (!pressureChanged && travel < 0.09)) return;
    const stroke = Math.min(travel, 0.45) * load;
    // The stiff shell carries some of the pressure until the player
    // touches the fox directly. The smaller imprint is still permanent.
    const protectedCore = actor.peach && !grip.onSoft;
    const softness = grip.onSoft ? .98 : (protectedCore ? .30 : .52);
    grip.section.jelly?.restore();
    grip.section.plastic.press(grip.contact, (increase + stroke) * softness, grip.lastStamp);
    // Global spreading also saturates. A stationary hold stops changing once
    // fully loaded. Each new grip can press the current shape further.
    const flatten = grip.onSoft ? .70 : (protectedCore ? .21 : .46);
    compression += (1 - compression) * -Math.expm1(-increase * flatten);
    grip.appliedLoad = load;
    grip.lastStamp.copy(grip.contact);
  }

  function updateGrip(grip, now, finishing = false) {
    const held = Math.max(0, now - grip.started) + grip.squeeze;
    grip.force = clamp(0.10 + held * 1.12, 0, 1);
    indent(grip, finishing);
    if (escaped === actor.patches.length) grip.onSoft = true;
    const scoreAt = Math.min(.30, grip.coating.firstPeel - .16);
    if (!grip.onSoft && held >= scoreAt) {
      cracked = true;
      showPieces(grip.section);
      const lead = (held - scoreAt) / (grip.coating.firstPeel - scoreAt);
      growScar(grip, grip.contact, Math.min(1.12, .17 + .43*Math.min(1,lead) + Math.max(0,held-grip.coating.firstPeel)*.64));
      if (!grip.cracked) {
        // A slow frame or pinch may already be due to break. The hairline
        // sound must not consume the short audio/motor cooldown for the snap.
        if (!finishing && grip.nextBreak-held > .055) play(grip, 'crack', .22);
        grip.cracked = true;
      }
      // Use the original hold clock so a slow frame cannot postpone every later chip.
      while (held >= grip.nextBreak && !grip.onSoft) {
        const due = grip.nextBreak;
        grip.nextBreak += grip.coating.interval;
        const limit = actor.peach ? peelCount(grip, due) : (due > 0.70 ? 4 : 2);
        if (fracture(grip, Math.min(now, grip.started + due), due, limit)) grip.peeled = true;
      }
    }
    grip.section.jelly?.touch(grip, now, finishing);
    // A fast two-finger squeeze can peel the shell before a player learns to hold.
    if (grip.peeled && now - grip.started >= grip.coating.firstPeel) heldPeel = true;
  }

  function update() {
    frame = 0;
    if (disposed || failed || !visible) return;
    const now = performance.now() / 1000;
    const dt = Math.min(Math.max(now - previousTime, 1 / 240), 0.05);
    previousTime = now;
    if (pointers.size === 2) loadPinch();
    let holding = false;
    for (const grip of grips.values()) {
      if (grip.pendingMove) applyPointerMove(grip);
      updateGrip(grip, now);
      if (grip.force < 1 || !grip.onSoft) holding = true;
    }
    signal();
    if (!rig.quaternion.equals(targetRotation)) {
      rig.quaternion.slerp(targetRotation, 1 - Math.exp(-18 * dt));
      if (rig.quaternion.angleTo(targetRotation) < 0.001) rig.quaternion.copy(targetRotation);
    }
    updatePose();
    wakeAt = Infinity;
    const moving = moveFlakes(now);
    const scattering = splinters?.update(now);
    let reacting = actor?.peach?.update(grips, now, dt);
    if (actor) for (const section of actor.sections.values()) {
      if (section.jelly?.update(grips, now)) reacting = true;
    }
    if (actor?.peach) wakeAt = Math.min(wakeAt, actor.peach.sleepAt);
    scene.updateMatrixWorld();
    try {
      renderer.render(scene, camera);
    } catch (error) {
      failRenderer(error);
      return;
    }
    if (holding || moving || scattering || reacting || !rig.quaternion.equals(targetRotation)) showFrame();
    else if (!frame && visible && !disposed && wakeAt < Infinity) {
      // Nothing moves while the fox holds a wink or a chip rests on the table.
      // A new interaction, reset, hide or disposal cancels this wake-up.
      wakeTimer = setTimeout(showFrame, Math.ceil((wakeAt - now) * 1000));
    }
  }

  function faceFront() {
    if (!actor || loading || !visible || failed || disposed || pointers.size || grips.size) return;
    targetRotation.identity();
    showFrame();
  }

  function rotateBy(horizontal, vertical = 0) {
    if (!actor || loading || !Number.isFinite(horizontal) || !Number.isFinite(vertical)) return;
    if (grips.size) cancel(false);
    turnInView(targetRotation, camera.quaternion, horizontal, vertical);
    showFrame();
  }

  function down(event) {
    const source = event.pointerType === 'pen' || event.pointerType === 'touch' ? event.pointerType : 'mouse';
    if (!visible || failed || disposed || event.button !== 0 || loading || !actor) return false;
    if (source !== 'touch' && !event.isPrimary) return false;
    if (pointers.has(event.pointerId) || pointers.size >= 2) return false;
    const first = pointers.values().next().value;
    if (first && (source !== 'touch' || first.source !== 'touch')) return false;
    if (grips.has('keyboard')) cancel(false);
    const point = { id: event.pointerId, source, x: event.clientX, y: event.clientY };
    pointers.set(point.id, point);
    reportInteraction(event);
    if (first) {
      rotationDrag = null;
      const firstGrip = grips.get(first.id);
      if (firstGrip?.pendingMove) applyPointerMove(firstGrip);
      first.startX = first.checkedX = first.x;
      first.startY = first.checkedY = first.y;
      touchPinchSurface(first);
      touchPinchSurface(point);
    } else {
      const hit = hitAt(point.x, point.y);
      if (hit) beginGrip(hit, point.id, source, point.x, point.y);
      else {
        targetRotation.copy(rig.quaternion);
        rotationDrag = { id: point.id, x: point.x, y: point.y };
      }
    }
    if (event.isTrusted) canvas.setPointerCapture?.(point.id);
    if (source === 'mouse') canvas.focus?.({ preventScroll: true });
    event.preventDefault?.();
    return true;
  }

  function touchPinchSurface(point, fromX = point.x, fromY = point.y) {
    const grip = grips.get(point.id);
    // Compression may move a thin lip away from a stationary finger. Only
    // retest after the finger itself travels beyond normal contact jitter.
    if (grip && Math.hypot(point.x - point.checkedX, point.y - point.checkedY) < 4) return;
    point.checkedX = point.x;
    point.checkedY = point.y;
    let x = point.x, y = point.y, hit = hitAt(x, y);
    if (grip) {
      if (!hit) {
        grips.delete(point.id);
        for (const other of pointers.values()) {
          other.startX = other.x;
          other.startY = other.y;
        }
        signal();
      } else if (grips.size === 1) {
        point.startX = x;
        point.startY = y;
        rememberMove(grip, hit, x, y);
      }
      return;
    }
    if (!hit) return;
    // A fast movement can jump from empty space to the middle between events.
    // Recover the contact near the outline so the travel inside still counts.
    for (let i = 0; i < 4 && Math.hypot(x - fromX, y - fromY) > 5; i++) {
      const midX = (fromX + x) / 2, midY = (fromY + y) / 2;
      const entry = hitAt(midX, midY);
      if (entry) {
        hit = entry;
        x = midX;
        y = midY;
      } else {
        fromX = midX;
        fromY = midY;
      }
    }
    point.startX = x;
    point.startY = y;
    beginGrip(hit, point.id, point.source, x, y);
  }

  function slidePinchContact(point, grip, x, y) {
    if (Math.hypot(x - grip.rub.x, y - grip.rub.y) < 4) return;
    const hit = hitAt(x, y) || hitAt(point.x, point.y);
    if (!hit) return;
    rememberMove(grip, hit, x, y);
    if (grip.pendingMove) applyPointerMove(grip);
  }

  function loadPinch() {
    if (grips.size < 2) return;
    const [a, b] = pointers.values();
    const left = grips.get(a.id), right = grips.get(b.id);
    const dx = b.startX - a.startX, dy = b.startY - a.startY;
    const initialSpan = Math.hypot(dx, dy);
    const span = Math.hypot(a.x - b.x, a.y - b.y);
    // Closing one third of the initial span adds 0.6 s of equivalent hold load.
    const squeeze = clamp((initialSpan - span) / Math.max(24, initialSpan) * 1.8, 0, 1);
    left.squeeze = Math.max(left.squeeze, squeeze);
    right.squeeze = Math.max(right.squeeze, squeeze);

    // The inward component compresses the material beneath the finger. Shared
    // translation and sideways movement slide the pressure onto the new surface.
    const ux = dx / (initialSpan || 1), uy = dy / (initialSpan || 1);
    const alongA = (a.x - a.startX) * ux + (a.y - a.startY) * uy;
    const alongB = (b.x - b.startX) * ux + (b.y - b.startY) * uy;
    const closing = Math.max(0, alongA - alongB);
    const inwardA = clamp(alongA, 0, closing), inwardB = clamp(-alongB, 0, closing);
    slidePinchContact(a, left, a.x - inwardA * ux, a.y - inwardA * uy);
    slidePinchContact(b, right, b.x + inwardB * ux, b.y + inwardB * uy);
  }

  function turnToPointer(x, y) {
    const dx = (x - rotationDrag.x) * 0.013;
    const dy = (y - rotationDrag.y) * 0.013;
    turnInView(targetRotation, camera.quaternion, dx, dy);
    // Follow the finger directly; a fast swipe can span more than half a turn
    // between paints. Buttons and keyboard steps use the eased path instead.
    rig.quaternion.copy(targetRotation);
    rotationDrag.x = x;
    rotationDrag.y = y;
    showFrame();
  }

  function move(event) {
    const point = pointers.get(event.pointerId);
    if (!point) return;
    const { clientX: x, clientY: y } = event;
    if (point.x === x && point.y === y) return;
    const fromX = point.x, fromY = point.y;
    point.x = x;
    point.y = y;
    if (pointers.size === 2) {
      touchPinchSurface(point, fromX, fromY);
      showFrame();
    } else if (rotationDrag) {
      turnToPointer(x, y);
    } else {
      const grip = grips.get(point.id);
      if (!grip) return;
      const hit = hitAt(x, y);
      if (!hit) {
        grips.delete(point.id);
        onCancel();
        cursor('grab');
        signal();
      } else {
        rememberMove(grip, hit, x, y);
      }
      showFrame();
    }
  }

  function trackRub(grip, hit, x, y, now) {
    const rub = grip.rub;
    const continuous = rub.exposed && hit?.exposed && now - rub.last <= 0.25;
    if (!continuous) {
      rub.dx = rub.dy = 0;
      rub.start = now;
    } else {
      rub.dx += x - rub.x;
      rub.dy += y - rub.y;
      const travel = Math.hypot(rub.dx, rub.dy) / Math.max(1, hit.toyWidthPx);
      if (travel >= 0.043 && now - rub.sounded >= 0.11) {
        const speed = travel / Math.max(0.016, now - rub.start);
        play(grip, 'rub', clamp(0.12 + speed * 0.42, 0.14, 1));
        rub.dx = rub.dy = 0;
        rub.start = rub.sounded = now;
      }
    }
    rub.exposed = !!hit?.exposed;
    rub.x = x;
    rub.y = y;
    rub.last = now;
  }

  function rememberMove(grip, hit, x, y) {
    // A soft stroke can change direction twice between paints. Stamp its previous
    // contact before replacing it, using the pressure at the time of that move.
    if (grip.pendingMove && grip.pendingMove.hit.exposed && hit.exposed && (grip.pendingMove.x !== x || grip.pendingMove.y !== y)) {
      const previousTime = grip.pendingMove.time;
      applyPointerMove(grip);
      updateGrip(grip, previousTime);
    }
    grip.pendingMove = x !== grip.rub.x || y !== grip.rub.y ? { hit, x, y, time: performance.now() / 1000 } : null;
  }

  function applyPointerMove(grip) {
    const { hit, x, y, time: now } = grip.pendingMove;
    grip.pendingMove = null;
    grip.pan = hit.pan;
    grip.tail = hit.tail;
    const onSoft = hit.kind === 'core';
    if (hit.section !== grip.section || onSoft !== grip.onSoft || hit.patch !== grip.patch) {
      if (hit.section !== grip.section) grip.lastStamp.copy(hit.local);
      grip.section = hit.section;
      grip.patch = hit.patch;
      grip.onSoft = onSoft;
      grip.neighbors.clear();
      // After a stationary soft hold, start the new shell at the current time.
      grip.nextBreak = Math.max(grip.nextBreak, now - grip.started + grip.squeeze);
      grip.scar = -1;
    }
    grip.sample = hit.sample;
    grip.contact.copy(hit.local);
    trackRub(grip, hit, x, y, now);
  }

  function finishPointer(id, event) {
    pointers.delete(id);
    rotationDrag = null;
    if (pointers.size === 1) {
      const remaining = pointers.values().next().value;
      const grip = grips.get(remaining.id);
      if (grip) {
        grip.rub.x = remaining.x;
        grip.rub.y = remaining.y;
      } else {
        rotationDrag = { id: remaining.id, x: remaining.x, y: remaining.y };
      }
    }
    reportInteraction(event);
  }

  function lift(event) {
    if (!pointers.has(event.pointerId)) return;
    // Process a final coordinate delivered only on touchend. A stationary finger
    // keeps its material point even if a thin brim has flattened away from it.
    // A lone pointerup cannot describe a new two-finger span. Commit the last
    // paired sample first; still use the final position for lifting or rubbing.
    if (pointers.size === 2) loadPinch();
    move(event);
    release(event.pointerId);
    finishPointer(event.pointerId, event);
  }

  function pressCenter() {
    if (!visible || failed || disposed || !actor || grips.size || pointers.size || loading) return;
    // Aim the keyboard at the middle of the facing surface. Projecting the
    // body's interior centre instead makes the pick drift uphill as it flattens.
    const toToy = rig.getWorldQuaternion(new THREE.Quaternion()).invert();
    const facing = camera.getWorldDirection(new THREE.Vector3()).negate().applyQuaternion(toToy);
    const size = actor.bodySize;
    const radius = 0.5 / Math.hypot(facing.x / size.x, facing.y / size.y, facing.z / size.z);
    const surface = actor.bodyCenter.clone().addScaledVector(facing, radius);
    const nd = rig.localToWorld(surface).project(camera);
    const box = bounds();
    beginGrip(hitAt(nd.x, nd.y, true), 'keyboard', 'keyboard',
      box.left + (nd.x + 1) * box.width / 2, box.top + (1 - nd.y) * box.height / 2);
  }
  function cancel(forceNotify = true) {
    const hadContact = grips.size > 0;
    const ids = Array.from(pointers.keys());
    pointers.clear();
    grips.clear();
    actor?.peach?.clear();
    splinters?.clear();
    if (actor) for (const section of actor.sections.values()) section.jelly?.clear();
    rotationDrag = null;
    for (const id of ids) {
      if (canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id);
    }
    reportInteraction();
    if (hadContact || forceNotify) onCancel();
    cursor('grab');
    signal();
    showFrame();
  }
  function cancelledPointer(event) {
    // A normal pointerup also releases capture, after lift removed the pointer.
    if (!pointers.has(event.pointerId)) return;
    const hadGrip = grips.delete(event.pointerId);
    finishPointer(event.pointerId);
    if (!pointers.size) {
      if (hadGrip) onCancel();
      cursor('grab');
    }
    signal();
    showFrame();
  }
  function setVisible(value) {
    visible = value;
    if (visible) {
      if (renderer.deviceLost()) {
        contextLost();
        return;
      }
      previousTime = 0;
      showFrame();
    } else {
      cancel();
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    }
  }

  function failRenderer(error) {
    if (disposed || failed) return;
    failed = true;
    request++;
    loading = false;
    setVisible(false);
    onError(error, { fatal: true });
  }

  function contextLost() {
    failRenderer(new Error('WebGL 上下文已中断，请重新加载舞台。'));
  }

  const unbind = host ? null : platform.bind({
    down, move, lift, cancelledPointer, setVisible,
    blur: () => cancel(),
    onResize() {
      const box = bounds();
      if (box.width !== lastWidth || box.height !== lastHeight) resize();
    }
  });
  resize();

  function dispose() {
    if (disposed) return;
    disposed = true;
    request++;
    cancel(false);
    unbind?.();
    cancelAnimationFrame(frame);
    removeActor();
    for (const obj of [floorShadow, contactShadow]) obj.material.dispose();
    splinters?.dispose();
    coatingImages.clear();
    pad.dispose();
    renderer.dispose();
  }
  return {
    setToy, setCoating, reset, pressCenter, release, cancel: () => cancel(), rotateBy, faceFront, dispose,
    pointerDown: down, pointerMove: move, pointerUp: lift, pointerCancel: cancelledPointer,
    setVisible, resize, requestRender: showFrame
  };
}
