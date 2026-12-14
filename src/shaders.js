// GLSL for AAA WebGL2 addons. Three.js ShaderMaterial style: three injects
// precision/attributes; use texture() (GLSL3 via three's auto-conversion of
// ShaderMaterial with glslVersion: THREE.GLSL3 — set that, or three rewrites
// texture() fine in WebGL2). No external assets: blue noise is procedural
// (interleaved gradient noise, Jorge Jimenez) — good enough at 1/255 dither.

export const FULLSCREEN_VERT = /* glsl */`
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const NOISE = /* glsl */`
float ign(vec2 p) { // interleaved gradient noise ~ blue noise spectrum
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}`;

// Bright-pass with soft knee (HDR threshold; LDR tiers threshold ~0.85).
export const BLOOM_THRESHOLD_FRAG = /* glsl */`
precision highp float;
in vec2 vUv; out vec4 fragColor;
uniform sampler2D tDiffuse; uniform float uThreshold; uniform float uKnee;
void main() {
  vec3 c = texture(tDiffuse, vUv).rgb;
  float l = max(c.r, max(c.g, c.b));
  float soft = clamp((l - uThreshold + uKnee) / (2.0 * uKnee), 0.0, 1.0);
  fragColor = vec4(c * soft * soft, 1.0);
}`;

// 13-tap downsample (Jimenez) — mobile blur-pyramid path, one pass per level.
export const BLOOM_DOWN_FRAG = /* glsl */`
precision highp float;
in vec2 vUv; out vec4 fragColor;
uniform sampler2D tDiffuse; uniform vec2 uTexel;
void main() {
  vec2 uv = vUv; vec2 t = uTexel;
  vec3 a = texture(tDiffuse, uv + t * vec2(-2.,  2.)).rgb;
  vec3 b = texture(tDiffuse, uv + t * vec2( 0.,  2.)).rgb;
  vec3 c = texture(tDiffuse, uv + t * vec2( 2.,  2.)).rgb;
  vec3 d = texture(tDiffuse, uv + t * vec2(-2.,  0.)).rgb;
  vec3 e = texture(tDiffuse, uv).rgb;
  vec3 f = texture(tDiffuse, uv + t * vec2( 2.,  0.)).rgb;
  vec3 g = texture(tDiffuse, uv + t * vec2(-2., -2.)).rgb;
  vec3 h = texture(tDiffuse, uv + t * vec2( 0., -2.)).rgb;
  vec3 i = texture(tDiffuse, uv + t * vec2( 2., -2.)).rgb;
  vec3 j = texture(tDiffuse, uv + t * vec2(-1.,  1.)).rgb;
  vec3 k = texture(tDiffuse, uv + t * vec2( 1.,  1.)).rgb;
  vec3 l = texture(tDiffuse, uv + t * vec2(-1., -1.)).rgb;
  vec3 m = texture(tDiffuse, uv + t * vec2( 1., -1.)).rgb;
  vec3 col = e * 0.125 + (a + c + g + i) * 0.03125
           + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  fragColor = vec4(col, 1.0);
}`;

// Tent upsample + additive accumulate into the next pyramid level.
export const BLOOM_UP_FRAG = /* glsl */`
precision highp float;
in vec2 vUv; out vec4 fragColor;
uniform sampler2D tDiffuse; uniform sampler2D tAccum;
uniform vec2 uTexel; uniform float uRadius;
void main() {
  vec2 t = uTexel * uRadius;
  vec3 s = texture(tDiffuse, vUv + t * vec2(-1.,  1.)).rgb
         + texture(tDiffuse, vUv + t * vec2( 0.,  1.)).rgb * 2.0
         + texture(tDiffuse, vUv + t * vec2( 1.,  1.)).rgb
         + texture(tDiffuse, vUv + t * vec2(-1.,  0.)).rgb * 2.0
         + texture(tDiffuse, vUv).rgb * 4.0
         + texture(tDiffuse, vUv + t * vec2( 1.,  0.)).rgb * 2.0
         + texture(tDiffuse, vUv + t * vec2(-1., -1.)).rgb
         + texture(tDiffuse, vUv + t * vec2( 0., -1.)).rgb * 2.0
         + texture(tDiffuse, vUv + t * vec2( 1., -1.)).rgb;
  fragColor = vec4(texture(tAccum, vUv).rgb + s / 16.0, 1.0);
}`;

// Composite: bloom add, ACES filmic tonemap, grade, vignette, grain, dither.
export const COMPOSITE_FRAG = /* glsl */`
precision highp float;
in vec2 vUv; out vec4 fragColor;
uniform sampler2D tDiffuse; uniform sampler2D tBloom;
uniform float uBloomStrength; uniform float uExposure;
uniform vec3 uLift; uniform vec3 uGain; uniform float uSaturation;
uniform float uVignette; uniform float uGrain; uniform float uTime;
${NOISE}
vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  vec3 c = texture(tDiffuse, vUv).rgb
         + texture(tBloom, vUv).rgb * uBloomStrength;
  c = aces(c * uExposure);
  c = c * uGain + uLift * (1.0 - c);
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(luma), c, uSaturation);
  float d = distance(vUv, vec2(0.5));
  c *= 1.0 - uVignette * smoothstep(0.45, 0.95, d);
  c += (ign(gl_FragCoord.xy + fract(uTime) * 61.7) - 0.5) * uGrain * 0.06;
  c += (ign(gl_FragCoord.xy) - 0.5) / 255.0; // blue-noise dither vs banding
  fragColor = vec4(c, 1.0);
}`;

// SMAA-lite: single-pass luma edge detect + directional blend. Not full SMAA
// (no area/search textures) — honest lite path for MSAA-off phone tier.
export const SMAA_LITE_FRAG = /* glsl */`
precision highp float;
in vec2 vUv; out vec4 fragColor;
uniform sampler2D tDiffuse; uniform vec2 uTexel; uniform float uStrength;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec3 c = texture(tDiffuse, vUv).rgb;
  float lc = luma(c);
  float lL = luma(texture(tDiffuse, vUv - vec2(uTexel.x, 0.)).rgb);
  float lR = luma(texture(tDiffuse, vUv + vec2(uTexel.x, 0.)).rgb);
  float lU = luma(texture(tDiffuse, vUv + vec2(0., uTexel.y)).rgb);
  float lD = luma(texture(tDiffuse, vUv - vec2(0., uTexel.y)).rgb);
  float edgeX = abs(lL - lc) + abs(lR - lc);
  float edgeY = abs(lU - lc) + abs(lD - lc);
  vec3 blurH = (texture(tDiffuse, vUv - vec2(uTexel.x, 0.)).rgb
              + texture(tDiffuse, vUv + vec2(uTexel.x, 0.)).rgb) * 0.5;
  vec3 blurV = (texture(tDiffuse, vUv - vec2(0., uTexel.y)).rgb
              + texture(tDiffuse, vUv + vec2(0., uTexel.y)).rgb) * 0.5;
  float w = clamp(max(edgeX, edgeY) * 4.0, 0.0, 1.0) * uStrength;
  vec3 blended = edgeX > edgeY ? blurV : blurH;
  fragColor = vec4(mix(c, blended, w * 0.5), 1.0);
}`;

// FSR-style upscale + sharpen (EASU-lite directional interpolation is heavy;
// this is Lanczos-ish 4-tap + RCAS-lite contrast-adaptive sharpen).
export const UPSCALE_FRAG = /* glsl */`
precision highp float;
in vec2 vUv; out vec4 fragColor;
uniform sampler2D tDiffuse; uniform vec2 uTexel; uniform float uSharpness;
void main() {
  vec3 c = texture(tDiffuse, vUv).rgb;
  vec3 n = texture(tDiffuse, vUv + vec2(0., uTexel.y)).rgb;
  vec3 s = texture(tDiffuse, vUv - vec2(0., uTexel.y)).rgb;
  vec3 e = texture(tDiffuse, vUv + vec2(uTexel.x, 0.)).rgb;
  vec3 w = texture(tDiffuse, vUv - vec2(uTexel.x, 0.)).rgb;
  vec3 blur = (n + s + e + w) * 0.25;
  float contrast = clamp(length(c - blur) * 2.0, 0.0, 1.0);
  vec3 sharp = c + (c - blur) * uSharpness * (1.0 - contrast * 0.5);
  fragColor = vec4(clamp(sharp, 0.0, 1.0), 1.0);
}`;

// --- Material fakes (vertex/fragment pairs for ShaderMaterial) ---

export const MATCAP_VERT = /* glsl */`
out vec3 vNormal; out vec3 vView; out vec2 vUv2;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormal = normalMatrix * normal;
  vView = -mv.xyz;
  vUv2 = uv;
  gl_Position = projectionMatrix * mv;
}`;

// Matcap + analytic neighbour shading: cheap AAA-ish form without lights.
export const MATCAP_FRAG = /* glsl */`
precision highp float;
in vec3 vNormal; in vec3 vView; in vec2 vUv2; out vec4 fragColor;
uniform sampler2D tMatcap; uniform vec3 uTint; uniform float uRim;
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vView);
  vec3 r = reflect(-v, n);
  float m = 2.0 * sqrt(r.x * r.x + r.y * r.y + (r.z + 1.0) * (r.z + 1.0));
  vec2 muv = r.xy / m + 0.5;
  vec3 c = texture(tMatcap, muv).rgb * uTint;
  float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  c += fres * uRim;
  fragColor = vec4(c, 1.0);
}`;

// Blur-pyramid refraction: sample pre-blurred scene mip by roughness.
export const REFRACTION_FRAG = /* glsl */`
precision highp float;
in vec3 vNormal; in vec3 vView; in vec2 vUv2; out vec4 fragColor;
uniform sampler2D tScene; uniform float uIor; uniform float uRoughness;
uniform vec3 uTint; uniform vec2 uResolution;
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vView);
  vec3 refr = refract(-v, n, 1.0 / uIor);
  vec2 suv = gl_FragCoord.xy / uResolution + refr.xy * 0.08;
  vec3 c = textureLod(tScene, clamp(suv, 0.001, 0.999), uRoughness * 6.0).rgb;
  float fres = 0.04 + 0.96 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
  fragColor = vec4(mix(c * uTint, vec3(1.0), fres * 0.35), 1.0);
}`;

// Contact-shadow blob: radial falloff plane, multiply blend in scene.
export const CONTACT_SHADOW_FRAG = /* glsl */`
precision highp float;
in vec2 vUv; out vec4 fragColor;
uniform float uOpacity; uniform float uSoftness;
void main() {
  float d = distance(vUv, vec2(0.5)) * 2.0;
  float a = (1.0 - smoothstep(1.0 - uSoftness, 1.0, d)) * uOpacity;
  fragColor = vec4(vec3(0.0), a);
}`;

export const ALL_SHADERS = {
  FULLSCREEN_VERT, BLOOM_THRESHOLD_FRAG, BLOOM_DOWN_FRAG, BLOOM_UP_FRAG,
  COMPOSITE_FRAG, SMAA_LITE_FRAG, UPSCALE_FRAG, MATCAP_VERT, MATCAP_FRAG,
  REFRACTION_FRAG, CONTACT_SHADOW_FRAG,
};

/** Sanity checks usable in node CI without a GPU. */
export function shaderSanity(src) {
  const fails = [];
  const open = (src.match(/{/g) || []).length, close = (src.match(/}/g) || []).length;
  if (open !== close) fails.push(`unbalanced braces ${open}/${close}`);
  if (/texture2D\s*\(/.test(src)) fails.push('texture2D in GLSL3 addon (use texture)');
  if (!/void main\s*\(/.test(src)) fails.push('no main()');
  if (/gl_FragColor/.test(src)) fails.push('gl_FragColor in GLSL3 addon (use out var)');
  return fails;
}
