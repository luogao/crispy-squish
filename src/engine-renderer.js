import { WebGLEngine } from '@galacean/engine-rhi-webgl';
import {
  BlendFactor, Buffer, BufferBindFlag, BufferMesh, BufferUsage, Camera, CompareFunction,
  CullMode, DirectLight, IndexFormat, Material, MeshRenderer, RenderQueueType, Shader,
  Texture2D, TextureFilterMode, TextureFormat, TextureWrapMode, VertexElement, VertexElementFormat
} from '@galacean/engine-core';
import { Matrix, Vector3 } from '@galacean/engine-math';
import { hudFragment, hudVertex, shadowFragment, shadowVertex, surfaceFragment, surfaceVertex } from './engine-shaders.js';

const attributes = [
  ['position', 'POSITION'], ['normal', 'NORMAL'], ['restPoint', 'REST_POINT'],
  ['color', 'COLOR_0'], ['uv', 'TEXCOORD_0'], ['fillVolume', 'FILL_VOLUME']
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
        slot.buffer.setData(packedFloats(slot.attr));
        slot.version = slot.attr.version;
      }
    },
    dispose() {
      mesh.destroy(true);
      for (const buffer of buffers) buffer.destroy(true);
    }
  };
}

function textureForImage(engine, image, { flipY = false, repeat = false } = {}) {
  const texture = new Texture2D(engine, image.width, image.height, TextureFormat.R8G8B8A8, false, true);
  texture.wrapModeU = texture.wrapModeV = repeat ? TextureWrapMode.Repeat : TextureWrapMode.Clamp;
  texture.filterMode = TextureFilterMode.Bilinear;
  if (image.data) texture.setPixelBuffer(image.data);
  else texture.setImageSource(image, 0, flipY, false);
  return texture;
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
  const { kind, scars } = source.userData;
  if (kind === 'shell') {
    data.enableMacro('TOY_SHELL');
    const values = new Float32Array(32);
    data.setFloatArray('uScars', values);
    record.update = () => {
      for (let i = 0; i < scars.length; i++) scars[i].toArray(values, i * 4);
    };
  }
  if (kind === 'core') data.enableMacro('TOY_FILLING');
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
  return function update() {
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
    graphicDeviceOptions: { alpha: true, depth: true, stencil: false, premultipliedAlpha: true, powerPreference: 'low-power' }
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
  const nodes = new Map(), geometries = new Map(), materials = new Map(), textures = new Map();
  const matrix = new Matrix();
  let pixelRatio = 1, frame = 0, background = null;

  function getTexture(source) {
    if (!textures.has(source)) {
      const texture = textureForImage(engine, source.image, { flipY: source.flipY, repeat: source.wrapS === 1000 });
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
      if (!materials.has(source)) materials.set(source, makeSurfaceMaterial(engine, source, getTexture));
      const binding = materials.get(source);
      renderer.setMaterial(i, binding.material);
      return binding;
    });
    const entry = { entity, geometry, bindings };
    nodes.set(node, entry);
    return entry;
  }

  function visit(node, parentVisible) {
    const visible = parentVisible && node.visible;
    if (node.isMesh) {
      const item = nodes.get(node) || (visible && bind(node));
      if (item) {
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
    }
    for (const child of node.children) visit(child, visible);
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
    setPixelRatio(value) { pixelRatio = value; },
    setSize(width, height) {
      engine.canvas.width = Math.max(1, Math.round(width * pixelRatio));
      engine.canvas.height = Math.max(1, Math.round(height * pixelRatio));
    },
    render(sourceScene, sourceCamera) {
      frame++;
      camera.entity.transform.localMatrix = matrix.copyFromArray(sourceCamera.matrixWorld.elements);
      camera.projectionMatrix = matrix.copyFromArray(sourceCamera.projectionMatrix.elements);
      visit(sourceScene, true);
      sweep();
      if (overlay && overlay.background !== background) {
        background = overlay.background || '#fff4e6';
        const rgb = Number.parseInt(background.slice(1), 16);
        const clear = scene.background.solidColor;
        clear.set((rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255, 1);
        clear.toLinear(clear);
      }
      hud?.();
      engine.update();
    },
    dispose() {
      if (onDeviceLost) engine.off('devicelost', onDeviceLost);
      nodes.clear();
      geometries.clear();
      materials.clear();
      textures.clear();
      engine.destroy();
    }
  };
}
