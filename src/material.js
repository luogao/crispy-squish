import * as THREE from 'three';

export const scarCount = 8;

export function makeSurfaceControls() {
  return {
    uScars: { value: Array.from({ length: scarCount }, () => new THREE.Vector4(0, 0, 0, 0)) }
  };
}

export const shellUniforms = /* glsl */ `
  varying vec3 vToyPoint;
  uniform vec4 uScars[8];
  vec2 cellSeed(vec2 p) {
    return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453);
  }
  float cellEdge(vec2 point) {
    vec2 cell = floor(point);
    vec2 local = fract(point);
    float first = 10.0;
    float second = 10.0;
    for (int y = -1; y <= 1; ++y) {
      for (int x = -1; x <= 1; ++x) {
        vec2 offset = vec2(float(x), float(y));
        vec2 v = offset + 0.15 + 0.70 * cellSeed(cell + offset) - local;
        float dist = dot(v, v);
        second = min(second, max(first, dist));
        first = min(first, dist);
      }
    }
    return sqrt(second) - sqrt(first);
  }
`;

export const drawCracks = /* glsl */ `
  float spread = 0.0;
  for (int i = 0; i < 8; ++i) {
    vec4 scar = uScars[i];
    spread = max(spread, scar.w - distance(vToyPoint, scar.xyz));
  }
  if (spread > 0.0) {
    vec2 plane = vec2(vToyPoint.x + vToyPoint.z * 0.62, vToyPoint.y + vToyPoint.z * 0.32) * 4.4;
    plane += 0.056 * sin(plane.yx * 4.2) + 0.027 * sin(plane.xy * 11.0);
    float edge = cellEdge(plane);
    float pixel = max(fwidth(edge), 0.006);
    float spreadMask = smoothstep(0.0, 0.15, spread);
    float bevel = 1.0 - smoothstep(0.032, 0.041 + pixel, edge);
    float seam = 1.0 - smoothstep(0.012, 0.020 + pixel, edge);
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb, vec3(1.0), 0.30), bevel * spreadMask);
    diffuseColor.rgb *= 1.0 - 0.56 * seam * spreadMask;
  }
`;

export function dressMaterial(source, kind, controls) {
  const material = source.clone();
  material.userData.kind = kind;
  if (kind === 'shell') {
    material.userData.scars = controls.uScars.value;
    material.side = THREE.FrontSide;
    material.roughness = THREE.MathUtils.clamp(material.roughness, 0.22, 0.48);
  }
  return material;
}

export function makeShadowMaterial(opacity) {
  return new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: opacity }, uTint: { value: new THREE.Color('#69424b') } },
    transparent: true, depthWrite: false
  });
}
