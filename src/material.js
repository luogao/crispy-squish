import * as THREE from 'three';

export const scarCount = 8;

export function makeSurfaceControls() {
  return {
    uScars: { value: Array.from({ length: scarCount }, () => new THREE.Vector4(0, 0, 0, 0)) }
  };
}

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
