import * as THREE from 'three';
import { createPlasticBody } from './plastic.js';
import { poseAboutCenter, turnInView } from './rotation.js';
import { browserStageHost } from './stage-host.js';
import { dressMaterial, makeShadowMaterial, makeSurfaceControls, scarCount } from './material.js';

const clamp = THREE.MathUtils.clamp;
const up = new THREE.Vector3(0, 1, 0);
const work = new THREE.Vector3();
const tintAxis = new THREE.Vector3(0.24, 0.1, 1).normalize();
const supportedKinds = new Map([['Shell', 'shell'], ['Core', 'core'], ['Coating', 'shell'], ['Feature', 'feature']]);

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

function prepareModel(model, uniforms) {
  const sources = new Set();
  const dressed = new Map();
  const patches = [];
  const pickable = [];
  model.updateWorldMatrix(true, true);
  const bounds = new THREE.Box3().setFromObject(model, true);
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  let bodyBounds, coating;
  model.traverse(node => {
    if (node.name === 'Coating_Intact') coating = node;
    if (/^Core/.test(node.name) && !bodyBounds) bodyBounds = new THREE.Box3().setFromObject(node, true);
    if (/^Shell_/.test(node.name) && !/^Shell_/.test(node.parent?.name || '')) {
      const patchCenter = new THREE.Box3().setFromObject(node, true).getCenter(new THREE.Vector3());
      patches.push({
        node, parent: node.parent, center: patchCenter, position: node.position.clone(),
        rotation: node.quaternion.clone(), scale: node.scale.clone(), broken: false, index: patches.length
      });
    }
    if (!node.isMesh) return;
    const kind = ownerKind(node);
    let anchor = node;
    for (let ancestor = node; ancestor !== model; ancestor = ancestor.parent) {
      if (/^Shell_/.test(ancestor.name) || ancestor.name === 'Coating_Intact') anchor = ancestor;
    }
    pickable.push({ node, kind, anchor, coating: anchor === coating ? coating : null });
    function materialFor(mat) {
      const key = mat.uuid + kind;
      if (!dressed.has(key)) dressed.set(key, dressMaterial(mat, kind, uniforms));
      sources.add(mat);
      return dressed.get(key);
    }
    node.material = Array.isArray(node.material) ? node.material.map(materialFor) : materialFor(node.material);
  });
  const body = bodyBounds || bounds;
  const bodyCenter = body.getCenter(new THREE.Vector3());
  const bodySize = body.getSize(new THREE.Vector3());
  for (const patch of patches) {
    patch.normal = patch.center.clone().sub(bodyCenter)
      .divide(bodySize.clone().multiply(bodySize)).normalize();
  }
  const plastic = createPlasticBody(pickable, bodyCenter);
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
  return { model, patches, pickable, coating, sources, center, size, bodyCenter, bodySize, plastic, turnDiameter };
}

export async function createStage(canvas, {
  onState = () => {}, onSound = () => {}, onReady = () => {}, onError = () => {},
  onCancel = () => {}, reducedMotion = false, loadModel, host, overlay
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
  const { createGameRenderer } = await import('./engine-renderer.js');
  const renderer = await createGameRenderer(canvas, { overlay, onDeviceLost: contextLost });
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 50);
  const rig = new THREE.Group();
  scene.add(rig);
  const uniforms = makeSurfaceControls();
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
  const pickTargets = [], pickResults = [];
  const projectedCenter = new THREE.Vector3();
  const screenRight = new THREE.Vector3();
  const targetRotation = new THREE.Quaternion();
  const inverseRotation = new THREE.Quaternion();
  let pendingMove = null;
  const scars = uniforms.uScars.value;
  let actor, loading = false, disposed = false, request = 0, frame = 0;
  let previousTime = 0, grip = null, rotationDrag = null, closedId = null;
  let presses = 0, escaped = 0, compression = 0;
  let visible = host ? true : !document.hidden, failed = false;
  let lastReport = '', cracked = false, scarCursor = 0, lastWidth = 0, lastHeight = 0;
  let flakes = [];

  function signal() {
    const pressure = grip?.force || 0;
    const broken = actor?.patches.length ? escaped / actor.patches.length : 0;
    let phase = 'idle';
    if (broken === 1 || grip?.onSoft) phase = 'soft';
    else if (grip) phase = grip.cracked ? 'crack' : 'press';
    const key = [Math.round(pressure * 100), escaped, presses, phase, cracked].join('|');
    if (key === lastReport) return;
    lastReport = key;
    onState({ pressure, broken, presses, phase, cracked });
  }

  function showFrame() {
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
    const viewHeight = Math.max(modelHeight / 0.66, modelWidth / (aspect * 0.75), turnHeight, turnHeight / aspect);
    camera.left = -viewHeight * aspect / 2;
    camera.right = -camera.left;
    camera.top = viewHeight / 2;
    camera.bottom = -camera.top;
    const focus = new THREE.Vector3(0, modelHeight * 0.48, 0);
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
    if (actor?.coating) {
      actor.coating.visible = true;
      for (const p of actor.patches) p.node.visible = false;
    }
    actor?.plastic.reset();
    escaped = presses = compression = scarCursor = 0;
    targetRotation.identity();
    rig.quaternion.identity();
    lastReport = '';
    cracked = false;
    for (const scar of scars) scar.set(0, 0, 0, 0);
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
      actor = prepareModel(model, uniforms);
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
    let kind = ownerKind(hit.object);
    if (kind === 'feature') {
      const support = pickResults.find(result => ownerKind(result.object) !== 'feature');
      if (support) kind = ownerKind(support.object);
      else {
        const closest = actor.patches.reduce((best, p) => !best || p.center.distanceToSquared(local) < best.center.distanceToSquared(local) ? p : best, null);
        kind = closest?.broken ? 'core' : 'shell';
      }
    }
    // Project the three ellipsoid axes onto camera right for spatial sound,
    // including a toy lying on its side.
    projectedCenter.copy(actor.bodyCenter).applyMatrix4(rig.matrixWorld).project(camera);
    screenRight.setFromMatrixColumn(camera.matrixWorld, 0).applyQuaternion(inverseRotation.copy(rig.quaternion).invert());
    const width = Math.hypot(actor.bodySize.x * rig.scale.x * screenRight.x,
      actor.bodySize.y * rig.scale.y * screenRight.y,
      actor.bodySize.z * rig.scale.z * screenRight.z) / (camera.right - camera.left);
    const pan = clamp((ndc.x - projectedCenter.x) / Math.max(width, 0.001), -1, 1);
    return { local, kind, pan, toyWidthPx: width * lastWidth, exposed: kind === 'core' };

  }

  function play(kind, strength) {
    if (grip) onSound(kind, clamp(strength, 0, 1), grip.pan, grip.source);
  }

  function beginGrip(hit, id, source, x = 0, y = 0) {
    if (!hit || grip || loading || !actor) return;
    targetRotation.copy(rig.quaternion);
    const onSoft = hit.kind === 'core' || escaped === actor.patches.length;
    const started = performance.now() / 1000;
    grip = { id, source, pan: hit.pan, started, force: 0.10, onSoft, cracked: false,
      scar: -1, nextBreak: 0.49, count: 0, peeled: [], padStart: hit.local.clone(),
      contact: hit.local, lastStamp: hit.local.clone(), appliedLoad: 0,
      rub: { exposed: hit.exposed, x, y, dx: 0, dy: 0, start: started, last: started, sounded: -Infinity } };
    presses++;
    cursor('grabbing');
    play(onSoft ? 'soft' : 'tap', onSoft ? 0.42 : 0.62);
    signal();
    showFrame();
  }

  function release(id) {
    if (!grip || (id !== undefined && grip.id !== id)) return;
    if (pendingMove) applyPointerMove();
    if (grip.force > 0.28 || grip.onSoft) play('release', grip.force * (grip.onSoft ? 0.87 : 0.50));
    grip = null;
    cursor('grab');
    signal();
    showFrame();
  }

  function growScar(point, radius) {
    if (grip.scar < 0 || work.copy(scars[grip.scar]).distanceTo(point) > 0.40) {
      const nearby = scars.findIndex(s => s.w > 0 && work.copy(s).distanceTo(point) < 0.18);
      grip.scar = nearby >= 0 ? nearby : scarCursor++ % scarCount;
      if (nearby < 0) scars[grip.scar].set(point.x, point.y, point.z, 0);
    }
    scars[grip.scar].w = Math.max(scars[grip.scar].w, radius);
  }

  function detach(patch, time) {
    if (actor.coating?.visible) {
      actor.coating.visible = false;
      for (const p of actor.patches) p.node.visible = true;
    }
    const node = patch.node;
    const normal = patch.normal.clone().applyQuaternion(rig.quaternion).normalize();
    // The chip's face has moved relative to its authored pivot. Launch and land
    // it using the actual deformed vertices, so the detached shape stays rigid.
    const center = new THREE.Box3().setFromObject(node, true).getCenter(new THREE.Vector3());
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
    flakes.push(flake);
    const live = flakes.filter(f => f.dismiss === null);
    if (live.length > 10) live[0].dismiss = time;
    patch.broken = true;
    escaped++;
  }

  function moveFlakes(now) {
    let moving = false;
    for (let i = flakes.length - 1; i >= 0; i--) {
      const f = flakes[i];
      const node = f.patch.node;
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

  function fracture(now, held) {
    const contact = grip.contact;
    const nearest = actor.patches.filter(p => !p.broken)
      .map(p => ({ patch: p, distance: p.center.distanceTo(contact) }))
      .sort((a, b) => a.distance - b.distance);
    if (!nearest.length) return;
    // A crack can spread around the contact, while the opposite face keeps its coat.
    const radius = Math.min(1.40, 0.55 + held * 0.56);
    const victims = nearest.filter(({ patch, distance }) => {
      if (distance < radius) return true;
      // The last small island can peel away with a directly neighboring loose chip.
      return nearest.length <= 3 && grip.peeled.some(previous => previous.center.distanceToSquared(patch.center) < 0.68);
    }).slice(0, held > 0.70 ? 4 : 2);
    for (const victim of victims) {
      detach(victim.patch, now);
      grip.peeled.push(victim.patch);
    }
    if (victims.length) {
      play('crack', 0.32 + 0.11 * victims.length + grip.force * 0.23);
      grip.count += victims.length;
      grip.cracked = true;
    }
    if (escaped === actor.patches.length || (!victims.length && radius >= 1.40)) {
      grip.onSoft = true;
    }
  }

  function indent() {
    const load = clamp((grip.force - 0.18) / 0.82, 0, 1);
    const increase = load - grip.appliedLoad;
    const travel = grip.contact.distanceTo(grip.lastStamp);
    if (!load || (increase < 0.035 && !(load === 1 && increase > 0) && travel < 0.09)) return;
    const stroke = Math.min(travel, 0.45) * load;
    actor.plastic.press(grip.contact, (increase + stroke) * (grip.onSoft ? 0.98 : 0.52), grip.lastStamp);
    // Global spreading also saturates. A stationary hold stops changing once
    // fully loaded. Each new grip can press the current shape further.
    compression += (1 - compression) * -Math.expm1(-increase * (grip.onSoft ? 0.70 : 0.46));
    grip.appliedLoad = load;
    grip.lastStamp.copy(grip.contact);
  }

  function updateGrip(now) {
    if (!grip || !actor) return;
    const held = Math.max(0, now - grip.started);
    grip.force = clamp(0.10 + held * 1.12, 0, 1);
    indent();
    const remaining = actor.patches.length - escaped;
    if (!grip.onSoft && remaining && held >= 0.32) {
      cracked = true;
      growScar(grip.contact, Math.min(0.76, 0.17 + (held - 0.32) * 1.95));
      if (!grip.cracked && held >= 0.32 && !grip.onSoft) {
        play('crack', 0.17 + 0.17 * grip.force);
        grip.cracked = true;
      }
      if (held >= grip.nextBreak && remaining) {
        fracture(now, held);
        grip.nextBreak = held + 0.22;
      }
    }
    signal();
  }

  function update() {
    frame = 0;
    if (disposed || failed || !visible) return;
    const now = performance.now() / 1000;
    const dt = Math.min(Math.max(now - previousTime, 1 / 240), 0.05);
    previousTime = now;
    if (pendingMove) applyPointerMove();
    updateGrip(now);
    if (!rig.quaternion.equals(targetRotation)) {
      rig.quaternion.slerp(targetRotation, 1 - Math.exp(-18 * dt));
      if (rig.quaternion.angleTo(targetRotation) < 0.001) rig.quaternion.copy(targetRotation);
    }
    updatePose();
    const moving = moveFlakes(now);
    scene.updateMatrixWorld();
    try {
      renderer.render(scene, camera);
    } catch (error) {
      failRenderer(error);
      return;
    }
    if (grip || moving || !rig.quaternion.equals(targetRotation)) showFrame();
  }

  function rotateBy(horizontal, vertical = 0) {
    if (!actor || loading || !Number.isFinite(horizontal) || !Number.isFinite(vertical)) return;
    if (grip) cancel(false);
    turnInView(targetRotation, camera.quaternion, horizontal, vertical);
    showFrame();
  }

  function down(event) {
    if (!visible || failed || !event.isPrimary || event.button !== 0 || loading || !actor) return;
    if (grip?.id === 'keyboard') cancel(false);
    if (closedId !== null) return;
    const hit = hitAt(event.clientX, event.clientY);
    const source = event.pointerType === 'pen' || event.pointerType === 'touch' ? event.pointerType : 'mouse';
    if (hit) beginGrip(hit, event.pointerId, source, event.clientX, event.clientY);
    else {
      targetRotation.copy(rig.quaternion);
      rotationDrag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }
    closedId = event.pointerId;
    if (event.isTrusted) canvas.setPointerCapture?.(event.pointerId);
    if (event.pointerType === 'mouse') canvas.focus?.({ preventScroll: true });
    event.preventDefault?.();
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
    if (rotationDrag?.id === event.pointerId) {
      turnToPointer(event.clientX, event.clientY);
    } else if (grip?.id === event.pointerId) {
      const { clientX: x, clientY: y } = event;
      const hit = hitAt(x, y);
      if (!hit) {
        cancel(false);
        return;
      }
      // Validate contact on input. Coalesce visual and rub updates until the next frame.
      pendingMove = { hit, x, y };
      showFrame();
    }
  }

  function trackRub(hit, x, y, now) {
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
        play('rub', clamp(0.12 + speed * 0.42, 0.14, 1));
        rub.dx = rub.dy = 0;
        rub.start = rub.sounded = now;
      }
    }
    rub.exposed = !!hit?.exposed;
    rub.x = x;
    rub.y = y;
    rub.last = now;
  }

  function applyPointerMove() {
    const { hit, x, y } = pendingMove;
    pendingMove = null;
    grip.pan = hit.pan;
    const onSoft = hit.kind === 'core';
    if (onSoft !== grip.onSoft && grip.padStart.distanceToSquared(hit.local) > 0.024) {
      grip.onSoft = onSoft;
      grip.padStart.copy(hit.local);
      grip.peeled = [];
      grip.count = 0;
      grip.scar = -1;
    }
    grip.contact.copy(hit.local);
    trackRub(hit, x, y, performance.now() / 1000);
  }

  function lift(event) {
    if (event.pointerId !== closedId) return;
    if (rotationDrag) turnToPointer(event.clientX, event.clientY);
    if (grip?.id === event.pointerId) {
      // Some touch engines deliver the final coordinates only on up. Discard any
      // unrendered inside move *before* it can emit rub/release at a stale contact.
      const hit = hitAt(event.clientX, event.clientY);
      if (!hit) {
        cancel(false);
        return;
      }
      pendingMove = null;
      grip.pan = hit.pan;
      release(event.pointerId);
    }
    rotationDrag = null;
    closedId = null;
    pendingMove = null;
  }
  function pressCenter() {
    if (!actor || grip || closedId !== null || loading) return;
    // Aim the keyboard at the middle of the facing surface. Projecting the
    // body's interior centre instead makes the pick drift uphill as it flattens.
    const toToy = rig.getWorldQuaternion(new THREE.Quaternion()).invert();
    const facing = camera.getWorldDirection(new THREE.Vector3()).negate().applyQuaternion(toToy);
    const size = actor.bodySize;
    const radius = 0.5 / Math.hypot(facing.x / size.x, facing.y / size.y, facing.z / size.z);
    const surface = actor.bodyCenter.clone().addScaledVector(facing, radius);
    const nd = rig.localToWorld(surface).project(camera);
    beginGrip(hitAt(nd.x, nd.y, true), 'keyboard', 'keyboard');
  }
  function cancel(forceNotify = true) {
    const hadContact = !!grip;
    const id = closedId;
    grip = rotationDrag = pendingMove = null;
    closedId = null;
    if (id !== null && canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id);
    if (hadContact || forceNotify) onCancel();
    cursor('grab');
    signal();
    showFrame();
  }
  function cancelledPointer(event) {
    // A normal pointerup also releases capture; lift() has already cleared closedId.
    if (event.pointerId === closedId) cancel(false);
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
    disposed = true;
    request++;
    cancel(false);
    unbind?.();
    cancelAnimationFrame(frame);
    removeActor();
    for (const obj of [floorShadow, contactShadow]) obj.material.dispose();
    pad.dispose();
    renderer.dispose();
  }
  return {
    setToy, reset, pressCenter, release, cancel: () => cancel(), rotateBy, dispose,
    pointerDown: down, pointerMove: move, pointerUp: lift, pointerCancel: cancelledPointer,
    setVisible, resize, requestRender: showFrame
  };
}
