import { drawCracks, shellUniforms } from './material.js';

export const surfaceVertex = /* glsl */ `
  uniform mat4 renderer_MVPMat;
  uniform mat4 renderer_NormalMat;
  attribute vec3 POSITION;
  attribute vec3 NORMAL;
  varying vec3 vNormal;
  #ifdef TOY_TINT
    attribute vec3 COLOR_0;
    varying vec3 vTint;
  #endif
  #ifdef TOY_TEXTURE
    attribute vec2 TEXCOORD_0;
    varying vec2 vUv;
  #endif
  #ifdef TOY_SHELL
    attribute vec3 REST_POINT;
    varying vec3 vToyPoint;
  #endif
  #ifdef TOY_FILLING
    attribute float FILL_VOLUME;
    varying float vCavity;
  #endif
  void main() {
    gl_Position = renderer_MVPMat * vec4(POSITION, 1.0);
    vNormal = mat3(renderer_NormalMat) * NORMAL;
    #ifdef TOY_TINT
      vTint = COLOR_0;
    #endif
    #ifdef TOY_TEXTURE
      vUv = TEXCOORD_0;
    #endif
    #ifdef TOY_SHELL
      vToyPoint = REST_POINT;
    #endif
    #ifdef TOY_FILLING
      vCavity = smoothstep(0.06, 0.76, -FILL_VOLUME);
    #endif
  }
`;

export const surfaceFragment = /* glsl */ `
  #include <common>
  #include <camera_declare>
  #include <light_frag_define>
  uniform vec3 toy_Base;
  uniform float toy_Roughness;
  varying vec3 vNormal;
  #ifdef TOY_TINT
    varying vec3 vTint;
  #endif
  #ifdef TOY_TEXTURE
    uniform sampler2D toy_Map;
    varying vec2 vUv;
  #endif
  #ifdef TOY_FILLING
    varying float vCavity;
  #endif
  #ifdef TOY_SHELL
    ${shellUniforms}
    float toyPixelWidth(float x) {
      #ifdef HAS_DERIVATIVES
        return fwidth(x);
      #else
        return 0.010;
      #endif
    }
  #endif
  void main() {
    vec4 diffuseColor = vec4(toy_Base, 1.0);
    #ifdef TOY_TINT
      diffuseColor.rgb *= vTint;
    #endif
    #ifdef TOY_TEXTURE
      diffuseColor *= texture2DSRGB(toy_Map, vUv);
    #endif
    #ifdef TOY_SHELL
      ${drawCracks.replace('fwidth(edge)', 'toyPixelWidth(edge)')}
    #endif
    vec3 normal = normalize(vNormal);
    vec3 view = -camera_Forward;
    vec3 ambient = mix(vec3(0.32, 0.24, 0.28), vec3(0.60, 0.56, 0.52), normal.y * 0.5 + 0.5);
    #ifdef TOY_FILLING
      ambient *= 1.0 - 0.47 * vCavity;
    #endif
    vec3 lighting = ambient;
    vec3 gloss = vec3(0.0);
    #ifdef SCENE_DIRECT_LIGHT_COUNT
      for (int i = 0; i < SCENE_DIRECT_LIGHT_COUNT; ++i) {
        vec3 light = -scene_DirectLightDirection[i];
        float direct = max(dot(normal, light), 0.0);
        float halfDot = max(dot(normal, normalize(view + light)), 0.0);
        lighting += scene_DirectLightColor[i] * (0.46 * direct);
        float exponent = mix(106.0, 17.0, toy_Roughness);
        gloss += scene_DirectLightColor[i] * pow(halfDot, exponent) * (0.16 - 0.11 * toy_Roughness) * direct;
      }
    #endif
    gl_FragColor = vec4(diffuseColor.rgb * lighting + gloss, 1.0);
  }
`;

export const shadowVertex = /* glsl */ `
  uniform mat4 renderer_MVPMat;
  attribute vec3 POSITION;
  attribute vec2 TEXCOORD_0;
  varying vec2 vUv;
  void main() {
    vUv = TEXCOORD_0;
    gl_Position = renderer_MVPMat * vec4(POSITION, 1.0);
    gl_Position.z = gl_Position.w;
  }
`;

export const shadowFragment = /* glsl */ `
  uniform vec3 toy_ShadowTint;
  uniform float toy_ShadowOpacity;
  varying vec2 vUv;
  void main() {
    vec2 d = (vUv - 0.5) * 2.0;
    float r2 = dot(d, d);
    float halo = exp(-4.3 * r2) * (1.0 - smoothstep(0.72, 1.0, r2));
    gl_FragColor = vec4(toy_ShadowTint, halo * toy_ShadowOpacity);
  }
`;

export const hudVertex = /* glsl */ `
  attribute vec2 POSITION;
  uniform vec4 camera_ProjectionParams;
  varying vec2 vUv;
  void main() {
    vUv = vec2(0.5 + POSITION.x * 0.5, 0.5 - POSITION.y * 0.5);
    gl_Position = vec4(POSITION.x, POSITION.y * camera_ProjectionParams.x, 0.0, 1.0);
  }
`;

export const hudFragment = /* glsl */ `
  #include <common>
  uniform sampler2D toy_Hud;
  varying vec2 vUv;
  void main() {
    gl_FragColor = texture2DSRGB(toy_Hud, vUv);
  }
`;
