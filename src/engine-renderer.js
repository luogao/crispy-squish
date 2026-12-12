import { WebGLEngine } from '@galacean/engine-rhi-webgl';
import {
  BackgroundMode, BackgroundTextureFillMode, BlendFactor, Buffer, BufferBindFlag, BufferMesh, BufferUsage, Camera, CompareFunction,
  CullMode, DirectLight, IndexFormat, Material, MeshRenderer, RenderQueueType, Shader,
  Texture2D, TextureFilterMode, TextureFormat, TextureUtils, TextureWrapMode, VertexElement, VertexElementFormat
} from '@galacean/engine-core';
import { Matrix, Vector3, Vector4 } from '@galacean/engine-math';
import { coatings } from './coatings.js';
import { canBatchShell, groupShells, makeShellBatch } from './shell-batch.js';
import { hudFragment, hudVertex, shadowFragment, shadowVertex, surfaceFragment, surfaceVertex } from './engine-shaders.js';

const attributes = [
  ['position', 'POSITION'], ['normal', 'NORMAL'], ['restPoint', 'REST_POINT'],
  ['color', 'COLOR_0'], ['uv', 'TEXCOORD_0'], ['fillVolume', 'FILL_VOLUME'], ['chipIndex', 'CHIP_INDEX'],
  ['_cut', 'CUT_DEPTH'], ['_fox', 'FOX_PART']
];
const formats = [null, VertexElementFormat.Float, VertexElementFormat.Vector2, VertexElementFormat.Vector3, VertexElementFormat.Vector4];

// GLTFLoader may return normalized bytes or interleaved views. The plastic solver
// writes packed floats, so its changing positions, normals and filling upload directly.
function packedFloats(attribute) {
  if (!attribute.isInterleavedBufferAttribute && !attribute.normalized && attribute.array instanceof Float32Array) {
    return attribute.array;
  }
  const { count, itemSize } = attribute;
  const values = new Float32Array(count * itemSize);
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < itemSize; j++) values[i * itemSize + j] = attribute.getComponent(i, j);
  }
  return values;
}

function bindGeometry(engine, geometry) {
  const mesh = new BufferMesh(engine, geometry.name);
  const buffers = [], updates = [], elements = [];
  for (const [key, name] of attributes) {
    const attr = geometry.attributes[key];
    if (!attr) continue;
    const changing = attr.usage === 35048; // DYNAMIC_DRAW, as marked by the plastic solver
    const buffer = new Buffer(engine, BufferBindFlag.VertexBuffer, packedFloats(attr), changing ? BufferUsage.Dynamic : BufferUsage.Static);
    const slot = buffers.length;
    mesh.setVertexBufferBinding(buffer, 4 * attr.itemSize, slot);
    elements.push(new VertexElement(name, 0, formats[attr.itemSize], slot));
    buffers.push(buffer);
    if (changing) updates.push({ attr, buffer, version: attr.version });
  }
  mesh.setVertexElements(elements);
  const indices = geometry.index?.array;
  if (indices) {
    const format = { 1: IndexFormat.UInt8, 2: IndexFormat.UInt16, 4: IndexFormat.UInt32 }[indices.BYTES_PER_ELEMENT];
    const buffer = new Buffer(engine, BufferBindFlag.IndexBuffer, indices);
    mesh.setIndexBufferBinding(buffer, format);
    buffers.push(buffer);
  }
  if (geometry.groups.length) {
    for (const group of geometry.groups) mesh.addSubMesh(group.start, group.count);
  } else {
    mesh.addSubMesh(0, indices?.length ?? geometry.attributes.position.count);
  }
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  if (geometry.boundingBox) {
    mesh.bounds.min.copyFrom(geometry.boundingBox.min);
    mesh.bounds.max.copyFrom(geometry.boundingBox.max);
  }
  return {
    mesh,
    update() {
      for (const slot of updates) {
        if (slot.version === slot.attr.version) continue;
        const values = packedFloats(slot.attr);
        const ranges = slot.attr.updateRanges;
        if (ranges.length && geometry.attributes.chipIndex) {
          for (const range of ranges) slot.buffer.setData(values, range.start * 4, range.start, range.count);
          slot.attr.clearUpdateRanges();
        } else slot.buffer.setData(values);
        slot.version = slot.attr.version;
      }
    },
    dispose() {
      mesh.destroy(true);
      for (const buffer of buffers) buffer.destroy(true);
    }
  };
}

function textureForImage(engine, image, { flipY = false, repeat = false, mipmaps = false } = {}) {
  // WebGL 1 can allocate empty sRGB mip levels but cannot generate their pixels.
  mipmaps = TextureUtils.supportGenerateMipmapsWithCorrection(
    engine, image.width, image.height, TextureFormat.R8G8B8A8, mipmaps, true);
  const texture = new Texture2D(engine, image.width, image.height, TextureFormat.R8G8B8A8, mipmaps, true);
  texture.wrapModeU = texture.wrapModeV = repeat ? TextureWrapMode.Repeat : TextureWrapMode.Clamp;
  texture.filterMode = mipmaps ? TextureFilterMode.Trilinear : TextureFilterMode.Bilinear;
  try {
    if (image.data) texture.setPixelBuffer(image.data);
    else texture.setImageSource(image, 0, flipY, false);
    if (mipmaps) texture.generateMipmaps();
    return texture;
  } catch (error) {
    texture.destroy(true);
    throw error;
  }
}

function blended(material) {
  const state = material.renderState;
  state.renderQueueType = RenderQueueType.Transparent;
  state.depthState.writeEnabled = false;
  const blend = state.blendState.targetBlendState;
  blend.enabled = true;
  blend.sourceColorBlendFactor = BlendFactor.SourceAlpha;
  blend.sourceAlphaBlendFactor = BlendFactor.One;
  blend.destinationColorBlendFactor = blend.destinationAlphaBlendFactor = BlendFactor.OneMinusSourceAlpha;
}

function lookupShader(name, vertex, fragment) {
  return Shader.find(name) || Shader.create(name, vertex, fragment);
}

function makeSurfaceMaterial(engine, source, getTexture) {
  const shadow = source.uniforms?.uOpacity;
  const shader = shadow ? lookupShader('squish-shadow', shadowVertex, shadowFragment)
    : lookupShader('squish-surface', surfaceVertex, surfaceFragment);
  const material = new Material(engine, shader);
  const data = material.shaderData;
  const record = { material, dispose: () => material.destroy(true) };
  if (shadow) {
    const { r, g, b } = source.uniforms.uTint.value;
    data.setVector3('toy_ShadowTint', new Vector3(r, g, b));
    record.update = () => data.setFloat('toy_ShadowOpacity', shadow.value);
    material.renderState.depthState.compareFunction = CompareFunction.LessEqual;
    blended(material);
    return record;
  }
  const { r, g, b } = source.color;
  data.setVector3('toy_Base', new Vector3(r, g, b));
  data.setFloat('toy_Roughness', source.roughness);
  if (source.vertexColors) data.enableMacro('TOY_TINT');
  if (source.map?.image) {
    record.texture = getTexture(source.map);
    data.setTexture('toy_Map', record.texture.texture);
    data.enableMacro('TOY_TEXTURE');
  }
  const { kind, scars, peachTouches, fox } = source.userData;
  if (kind === 'shell') {
    data.enableMacro('TOY_SHELL');
    const rim = new Vector4(...coatings[0].rim);
    data.setVector4('toy_Rim', rim);
    let touchData;
    if (peachTouches) {
      data.enableMacro('TOY_PEACH');
      touchData = new Float32Array(8);
      data.setFloatArray('toy_Touch', touchData);
    }
    record.setCoating = (profile, texture) => {
      data.setVector4('toy_Rim', rim.set(...profile.rim));
      data.setFloat('toy_Roughness', profile.roughness ?? source.roughness);
      data.setTexture('toy_CoatMap', texture ?? null);
      if (texture) {
        data.setFloat('toy_CoatOpacity', profile.opacity);
        data.enableMacro('TOY_COATING');
      } else {
        data.disableMacro('TOY_COATING');
      }
    };
    const values = new Float32Array(32);
    data.setFloatArray('uScars', values);
    record.update = () => {
      if (peachTouches) {
        peachTouches[0].toArray(touchData);
        peachTouches[1].toArray(touchData, 4);
      }
      for (let i = 0; i < scars.length; i++) scars[i].toArray(values, i * 4);
    };
  }
  if (kind === 'core') data.enableMacro('TOY_FILLING');
  if (fox) {
    data.enableMacro('TOY_FOX');
    const expression = new Vector3();
    record.update = () => data.setVector3('toy_Expression', expression.set(fox.ear, fox.wink ? .5 : 0, 0));
  }
  if (source.side === 2) material.renderState.rasterState.cullMode = CullMode.Off;
  return record;
}

function attachHud(engine, root, overlay) {
  const mesh = new BufferMesh(engine, 'HUD');
  const corners = new Float32Array([-1, -1, 3, -1, -1, 3]);
  const buffer = new Buffer(engine, BufferBindFlag.VertexBuffer, corners);
  mesh.setVertexBufferBinding(buffer, 8);
  mesh.setVertexElements([new VertexElement('POSITION', 0, VertexElementFormat.Vector2, 0)]);
  mesh.addSubMesh(0, 3);
  const material = new Material(engine, lookupShader('squish-hud', hudVertex, hudFragment));
  blended(material);
  material.renderState.depthState.enabled = false;
  material.renderState.rasterState.cullMode = CullMode.Off;
  const renderer = root.createChild('触控界面').addComponent(MeshRenderer);
  renderer.mesh = mesh;
  renderer.setMaterial(material);
  renderer.priority = 1000;
  let version = -1, texture = null;
  const hand = new Vector4(), track = new Vector4(), offset = new Vector4();
  return function update() {
    const area = overlay.handBox;
    // Upload the static paper only when the HUD repaints. Motion and remaining
    // shell fraction affect a few uniforms during guide and fracture frames.
    if (area) hand.set(...area); else hand.set(0,0,0,0);
    const bar = overlay.progressBox;
    if (bar) track.set(bar[0], bar[1] + (bar[3] - bar[1]) * overlay.remaining, bar[2], bar[3]);
    else track.set(0,0,0,0);
    const travel = overlay.handShift || 0;
    offset.set(area ? (area[2] - area[0]) * .086 * travel : 0, area ? (area[3] - area[1]) * .086 * travel : 0, 0, 0);
    material.shaderData.setVector4('toy_HandBox', hand);
    material.shaderData.setVector4('toy_HandShift', offset);
    material.shaderData.setVector4('toy_Progress', track);
    if (overlay.version === version) return;
    const { canvas } = overlay;
    if (canvas.width < 1 || canvas.height < 1) return;
    if (texture?.width === canvas.width && texture.height === canvas.height) {
      texture.setImageSource(canvas, 0, false, false);
    } else {
      const previous = texture;
      texture = textureForImage(engine, canvas);
      material.shaderData.setTexture('toy_Hud', texture);
      previous?.destroy();
    }
    version = overlay.version;
  };
}

function addLight(root, name, position, intensity, warm) {
  const entity = root.createChild(name);
  entity.transform.setPosition(...position);
  entity.transform.lookAt(new Vector3());
  entity.addComponent(DirectLight).color.set(intensity, intensity * warm[0], intensity * warm[1], 1);
}

// Keep hidden shell entities ready for peeling. Only resources from objects that
// have left the CPU scene entirely (switching toys, expired flake shadows) retire.
export async function createGameRenderer(canvas, { overlay, onDeviceLost } = {}) {
  const engine = await WebGLEngine.create({
    canvas,
    // Galacean uses a packed depth/stencil renderbuffer on both WebGL versions.
    // Requesting depth alone selects Depth24, which cannot render on WebGL 1.
    graphicDeviceOptions: { alpha: true, depth: true, stencil: true, premultipliedAlpha: true, powerPreference: 'low-power' }
  });
  if (onDeviceLost) engine.on('devicelost', onDeviceLost);
  // The engine has already selected the context. Some native canvases expose
  // isContextLost() without forwarding the browser's context-lost event.
  let graphics;
  for (const type of ['webgl2', 'webgl', 'experimental-webgl']) {
    try { graphics = canvas.getContext(type); } catch { /* Unsupported context type. */ }
    if (graphics) break;
  }
  const scene = engine.sceneManager.scenes[0];
  scene.background.solidColor.set(0, 0, 0, 0);
  const root = scene.createRootEntity('捏捏舞台');
  const camera = root.createChild('相机').addComponent(Camera);
  camera.isOrthographic = true;
  camera.enableFrustumCulling = false;
  camera.isAlphaOutputRequired = true;
  addLight(root, '柔光', [-3.5, 6, 4.8], 1.95, [0.89, 0.80]);
  addLight(root, '轮廓光', [3.5, 4.4, -3.2], 1.0, [0.94, 0.87]);
  const hud = overlay && attachHud(engine, root, overlay);
  let backdropTexture;
  function fitBackdrop() {
    if (!backdropTexture) return;
    const {width, height} = engine.canvas;
    scene.background.textureFillMode = width * backdropTexture.height >= height * backdropTexture.width
      ? BackgroundTextureFillMode.AspectFitWidth : BackgroundTextureFillMode.AspectFitHeight;
  }
  let shellProfile, shellTexture;
  const nodes = new Map(), geometries = new Map(), materials = new Map(), textures = new Map();
  const chipMembers = new WeakMap(), batches = new Set();
  const matrix = new Matrix();
  let pixelRatio = 1, frame = 0, background = null;

  function getTexture(source) {
    if (!textures.has(source)) {
      const texture = textureForImage(engine, source.image, { flipY: source.flipY, repeat: source.wrapS === 1000, mipmaps: true });
      textures.set(source, { texture, dispose: () => texture.destroy(true) });
    }
    return textures.get(source);
  }

  function bind(node) {
    if (!geometries.has(node.geometry)) geometries.set(node.geometry, bindGeometry(engine, node.geometry));
    const geometry = geometries.get(node.geometry);
    const entity = root.createChild(node.name);
    const renderer = entity.addComponent(MeshRenderer);
    renderer.mesh = geometry.mesh;
    renderer.priority = node.renderOrder;
    const sources = Array.isArray(node.material) ? node.geometry.groups.map(group => node.material[group.materialIndex]) : [node.material];
    const bindings = sources.map((source, i) => {
      if (!materials.has(source)) {
        const record = makeSurfaceMaterial(engine, source, getTexture);
        if (shellProfile) record.setCoating?.(shellProfile, shellTexture);
        materials.set(source, record);
      }
      const binding = materials.get(source);
      renderer.setMaterial(i, binding.material);
      return binding;
    });
    const entry = { entity, renderer, geometry, bindings };
    nodes.set(node, entry);
    return entry;
  }

  function syncMesh(node, visible, item) {
    item.frame = item.geometry.frame = frame;
    item.entity.isActive = visible;
    for (const binding of item.bindings) {
      binding.frame = frame;
      if (binding.texture) binding.texture.frame = frame;
      if (visible && binding.updated !== frame) {
        binding.update?.();
        binding.updated = frame;
      }
    }
    if (visible) {
      item.geometry.update();
      item.entity.transform.localMatrix = matrix.copyFromArray(node.matrixWorld.elements);
    }
  }

  function prepareShells(scene) {
    const fresh = [];
    scene.traverse(node => {
      if (!chipMembers.has(node) && canBatchShell(node)) fresh.push(node);
    });
    for (const group of groupShells(fresh)) {
      const batch = makeShellBatch(group);
      batch.item = bind(batch.proxy);
      const data = batch.item.renderer.shaderData;
      data.enableMacro('TOY_CHIPS');
      if (batch.proxy.geometry.attributes._cut) data.enableMacro('TOY_CUT');
      data.setFloatArray('toy_ChipPose', batch.poses);
      data.setFloatArray('toy_ChipNormal', batch.normals);
      batches.add(batch);
      for (const member of batch.members) chipMembers.set(member.node, { batch, member });
    }
  }

  function visit(node, parentVisible, scene) {
    const visible = parentVisible && node.visible;
    if (node.isMesh) {
      if (!chipMembers.has(node) && canBatchShell(node)) prepareShells(scene);
      const chip = chipMembers.get(node);
      if (chip) {
        chip.batch.frame = frame;
        if (visible) chip.member.visibleFrame = frame;
      } else {
        const item = nodes.get(node) || (visible && bind(node));
        if (item) syncMesh(node, visible, item);
      }
    }
    for (const child of node.children) visit(child, visible, scene);
  }

  function drawShells() {
    for (const batch of batches) {
      if (batch.frame !== frame) {
        for (const member of batch.members) chipMembers.delete(member.node);
        batch.proxy.geometry.dispose();
        batches.delete(batch);
        continue;
      }
      const visible = batch.update(frame);
      const range = batch.proxy.geometry.drawRange;
      const submesh = batch.item.geometry.mesh.subMeshes[0];
      submesh.start = range.start;
      submesh.count = range.count;
      syncMesh(batch.proxy, visible, batch.item);
    }
  }

  function sweep() {
    for (const [node, entry] of nodes) {
      if (entry.frame === frame) continue;
      entry.entity.destroy();
      nodes.delete(node);
    }
    for (const cache of [geometries, materials, textures]) {
      for (const [source, resource] of cache) {
        if (resource.frame === frame) continue;
        resource.dispose();
        cache.delete(source);
      }
    }
  }

  return {
    deviceLost: () => graphics?.isContextLost?.() === true,
    setCoating(profile, image) {
      // Intact skin, hidden chips and detached pieces share one uploaded coating.
      // Existing shell bindings update here; newly exposed shells get it on bind.
      const replacement = image ? textureForImage(engine, image, { repeat: true, mipmaps: true }) : null;
      for (const binding of materials.values()) binding.setCoating?.(profile, replacement);
      shellTexture?.destroy();
      shellTexture = replacement;
      shellProfile = profile;
    },
    setPixelRatio(value) { pixelRatio = value; },
    setSize(width, height) {
      engine.canvas.width = Math.max(1, Math.round(width * pixelRatio));
      engine.canvas.height = Math.max(1, Math.round(height * pixelRatio));
      fitBackdrop();
    },
    render(sourceScene, sourceCamera) {
      frame++;
      camera.entity.transform.localMatrix = matrix.copyFromArray(sourceCamera.matrixWorld.elements);
      camera.projectionMatrix = matrix.copyFromArray(sourceCamera.projectionMatrix.elements);
      visit(sourceScene, true, sourceScene);
      drawShells();
      sweep();
      if (overlay && overlay.background !== background) {
        background = overlay.background || '#fff4e6';
        const rgb = Number.parseInt(background.slice(1), 16);
        const clear = scene.background.solidColor;
        clear.set((rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255, 1);
        clear.toLinear(clear);
      }
      if (overlay?.backdrop && !backdropTexture) {
        backdropTexture = textureForImage(engine, overlay.backdrop);
        scene.background.texture = backdropTexture;
        fitBackdrop();
        scene.background.mode = BackgroundMode.Texture;
      }
      hud?.();
      engine.update();
    },
    dispose() {
      if (onDeviceLost) engine.off('devicelost', onDeviceLost);
      for (const batch of batches) batch.proxy.geometry.dispose();
      batches.clear();
      nodes.clear();
      geometries.clear();
      materials.clear();
      textures.clear();
      engine.destroy();
    }
  };
}
