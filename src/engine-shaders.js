import { shellsPerDraw } from './shell-batch.js';
import { scarCount } from './material.js';

export const surfaceVertex = /* glsl */ `
  uniform mat4 renderer_MVPMat;
  uniform mat4 renderer_NormalMat;
  attribute vec3 POSITION;
  attribute vec3 NORMAL;
  #ifdef TOY_CUT
    attribute float CUT_DEPTH;
    uniform vec4 toy_Rim;
    varying vec2 vEdge;
  #endif
  #ifdef TOY_FOX
    attribute float FOX_PART;
    uniform vec3 toy_Expression;
  #endif
  #ifdef TOY_CHIPS
    attribute float CHIP_INDEX;
    uniform mat4 toy_ChipPose[${shellsPerDraw}];
    uniform vec3 toy_ChipNormal[${shellsPerDraw * 3}];
  #endif
  varying vec3 vNormal;
  #ifdef TOY_TINT
    attribute vec3 COLOR_0;
    varying vec3 vTint;
  #endif
  #if defined(TOY_TEXTURE) || defined(TOY_COATING)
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
    varying vec3 vGel;
  #endif
  void main() {
    vec3 point = POSITION;
    #ifdef TOY_CUT
      // Keep the exterior fixed. Thicken only the underside of a chocolate chip.
      vEdge = vec2(step(0.5, CUT_DEPTH), max(0.0,-CUT_DEPTH));
      #ifdef TOY_PEACH
        point -= normalize(REST_POINT - vec3(0.0,0.94,0.0)) * toy_Rim.w * max(0.0,CUT_DEPTH-1.0);
      #endif
    #endif
    #ifdef TOY_FOX
      point.xy -= vec2(0.11,0.13) * max(-FOX_PART, 0.0) * toy_Expression.x;
    #endif
    #ifdef TOY_CHIPS
      int chip = int(CHIP_INDEX);
      mat4 pose = toy_ChipPose[chip];
      gl_Position = pose[3].w == 0.0 ? vec4(2.0, 2.0, 2.0, 1.0)
        : renderer_MVPMat * (pose * vec4(point, 1.0));
      int column = 3 * chip;
      vNormal = mat3(toy_ChipNormal[column], toy_ChipNormal[column + 1], toy_ChipNormal[column + 2]) * NORMAL;
    #else
      gl_Position = renderer_MVPMat * vec4(point, 1.0);
      vNormal = mat3(renderer_NormalMat) * NORMAL;
    #endif
    #ifdef TOY_TINT
      vTint = COLOR_0;
    #endif
    #if defined(TOY_TEXTURE) || defined(TOY_COATING)
      vUv = TEXCOORD_0;
      #ifdef TOY_FOX
        vUv.x += toy_Expression.y;
      #endif
    #endif
    #ifdef TOY_SHELL
      vToyPoint = REST_POINT;
    #endif
    #ifdef TOY_FILLING
      vGel = mat3(renderer_NormalMat) * point;
      vCavity = smoothstep(0.06, 0.76, -FILL_VOLUME);
    #endif
  }
`;

export const surfaceFragment = /* glsl */ `
  #include <common>
  #include <camera_declare>
  #include <light_frag_define>
  #ifdef TOY_CUT
    varying vec2 vEdge;
    uniform vec4 toy_Rim;
  #endif
  #ifdef TOY_PEACH
    uniform vec4 toy_Touch[2];
  #endif
  uniform vec3 toy_Base;
  uniform float toy_Roughness;
  varying vec3 vNormal;
  #ifdef TOY_TINT
    varying vec3 vTint;
  #endif
  #ifdef TOY_TEXTURE
    uniform sampler2D toy_Map;
  #endif
  #if defined(TOY_TEXTURE) || defined(TOY_COATING)
    varying vec2 vUv;
  #endif
  #ifdef TOY_COATING
    uniform sampler2D toy_CoatMap;
    uniform float toy_CoatOpacity;
  #endif
  #ifdef TOY_FILLING
    varying float vCavity;
    varying vec3 vGel;
  #endif
  #ifdef TOY_SHELL
    varying vec3 vToyPoint;
    uniform vec4 uScars[${scarCount}];
  #endif
  void main() {
    vec4 diffuseColor = vec4(toy_Base, 1.0);
    #ifdef TOY_TINT
      diffuseColor.rgb *= vTint;
    #endif
    #ifdef TOY_TEXTURE
      diffuseColor *= texture2DSRGB(toy_Map, vUv);
    #endif
    #ifdef TOY_COATING
      vec3 coat = texture2DSRGB(toy_CoatMap, vUv).rgb;
      diffuseColor.rgb = mix(diffuseColor.rgb, coat, toy_CoatOpacity);
    #endif
    #ifdef TOY_PEACH
      for (int i = 0; i < 2; ++i) {
        vec4 press = toy_Touch[i];
        vec3 offset = vToyPoint - press.xyz;
        float r = length(offset);
        float pad = 1.0 - smoothstep(0.0, 0.13, abs(press.w-r));
        float light = 0.07 + 0.16 * smoothstep(-.22,.24,offset.y - offset.x);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0,0.89,0.72), pad * step(0.01,press.w) * light);
      }
    #endif
    #ifdef TOY_CUT
      // Show the actual border of each scored piece, not a second cell pattern.
      float spread = 0.0;
      for (int i=0; i<${scarCount}; ++i) {
        spread = max(spread, uScars[i].w - distance(vToyPoint,uScars[i].xyz));
      }
      // A caramel-dark split bordered by two pale, chipped lips. Restrict
      // the contrast to the advancing fault in the artist's actual cut.
      float strength = smoothstep(.0,.16,spread);
      float tooth = .052*sin(dot(vToyPoint,vec3(90.,-52.,37.)));
      float edge = vEdge.y + tooth;
      float bevel = smoothstep(.43,.80,edge);
      float seam = smoothstep(.70,.96,edge);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.,.89,.75), bevel * strength * .84);
      diffuseColor.rgb *= 1.0 - vec3(.86,.94,.96) * (seam * strength);
      diffuseColor.rgb = mix(diffuseColor.rgb, toy_Rim.xyz, vEdge.x);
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
    #ifdef TOY_COATING
      // A thin clear glaze catches light around the fruit's silhouette.
      float grazing = 1.0 - max(dot(normal, view), 0.0);
      gloss += vec3(0.43, 0.37, 0.29) * pow(clamp(grazing, 0.0, 1.0), 3.0) * (1.0 - toy_CoatOpacity);
    #endif
    #ifdef TOY_SHELL
      // A broad warm fill keeps the printed cream underside visible as the toy turns.
      lighting = mix(lighting, vec3(1.03, 1.0, 0.97), 0.69);
    #endif
    #ifdef TOY_FOX
      lighting = mix(lighting, vec3(1.04,1.0,0.95), 0.23);
    #endif
    #ifdef TOY_FILLING
      // Soft transmission at grazing angles and a warm band of light focused
      // along the lower rim. Keep the printed filling and the back shell opaque.
      float facing = clamp(dot(normal,view),0.0,1.0);
      float rim = 1.0 - facing;
      float milk = smoothstep(.05, .52, max(diffuseColor.r, max(diffuseColor.g,diffuseColor.b)));
      float lower = smoothstep(.08,.85,-normal.y) * (1.0 - smoothstep(.06,.63,abs(facing-.38)));
      lighting += vec3(.39,.32,.29) * (rim*rim + lower*.53);
      gloss += milk * (vec3(.092,.064,.047)*lower + vec3(.32,.28,.24)*rim*rim*rim);
      // Two reflections move with the deformed surface. Keep the dark details
      // of the animal faces legible even when the light sweeps over them.
      // Round the reflected window over the broad, flat reliefs as well.
      vec3 reflected = reflect(-view, normalize(normal + .32*vGel));
      vec2 uv = vec2(dot(reflected,vec3(.92,.39,0.0))+.26,
                     dot(reflected,vec3(-.39,.92,0.0))-.82);
      vec2 streak = uv * vec2(4.25,9.25);
      vec2 spot = (uv - vec2(.36,-.03)) * vec2(13.0,11.0);
      float gleam = 1.0-smoothstep(.28,1.15,dot(streak,streak));
      gleam += .83*(1.0-smoothstep(.12,1.0,dot(spot,spot)));
      vec3 gel = diffuseColor.rgb * lighting + gloss;
      // Compress bright areas without clipping the details of pale fillings.
      float peak = max(gel.r, max(gel.g, gel.b));
      gel /= 1.0 + .61 * max(0.0,peak-.76);
      float windowLight = milk * smoothstep(.15,.40,reflected.z) * gleam;
      gl_FragColor = vec4(mix(gel, vec3(1.0,.99,.97), .62 * windowLight), 1.0);
      return;
    #endif
    #ifdef TOY_PEACH
      gloss += vec3(0.12,0.074,0.054) * pow(1.0 - clamp(dot(normal,view),0.0,1.0), 3.0);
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
  uniform vec4 toy_HandBox;
  uniform vec4 toy_HandShift;
  uniform vec4 toy_Progress;
  varying vec2 vUv;
  bool inside(vec4 bounds) {
    return all(greaterThanEqual(vUv, bounds.xy)) && all(lessThan(vUv, bounds.zw));
  }
  void main() {
    vec2 uv = vUv;
    if (inside(toy_HandBox)) uv += toy_HandShift.xy;
    gl_FragColor = texture2DSRGB(toy_Hud, uv);
    if (inside(toy_Progress)) gl_FragColor.rgb *= vec3(0.72, 0.24, 0.36);
  }
`;
