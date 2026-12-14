// AAA WebGL2 addons for Three.js — MIT. Flagship look, tiered down to
// measured low-end gates (M02s/Adreno 506, UHD 600). Duck-typed: pass your
// THREE namespace in, works across versions, no three import here.
import { AAA_TIERS, passPlanFor, validateTier, estimatePostMs, aaaSceneStats } from './tiers.js';
import * as SH from './shaders.js';
import { PassQueue, PingPong, pyramidSizes, halfFloatSafe } from './pass-queue.js';

export { AAA_TIERS, passPlanFor, validateTier, estimatePostMs, aaaSceneStats, PassQueue, PingPong, pyramidSizes, halfFloatSafe };
export const SHADERS = SH;
export { PROFILES, detectTier, estimateFrameMs } from './profiles.js';

function fsMaterial(THREE, frag, uniforms) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SH.FULLSCREEN_VERT, fragmentShader: frag,
    uniforms, depthTest: false, depthWrite: false,
  });
}

/**
 * createAAAComposer(THREE, renderer, {tier, width, height})
 * Renders: scene -> bloom pyramid -> composite grade -> SMAA-lite (phone)
 * -> upscale+sharpen -> screen. Call render(scene, camera, timeSec).
 * Idle-skip: set composer.dirty=false for static scenes; render() no-ops
 * until markDirty(). Resize via setSize(cssW, cssH).
 */
export function createAAAComposer(THREE, renderer, { tier = 'laptop', width, height } = {}) {
  const t = AAA_TIERS[tier] ?? AAA_TIERS.laptop;
  const check = validateTier(t);
  if (!check.pass) throw new Error('AAA tier invalid: ' + check.fails.join('; '));
  const gl = renderer.getContext?.();
  const half = t.halfFloat && halfFloatSafe(gl, tier);
  const rtOpts = {
    type: half ? THREE.HalfFloatType : THREE.UnsignedByteType,
    colorSpace: THREE.LinearSRGBColorSpace, depthBuffer: false, samples: 0,
  };
  const makeRT = (w, h, o = rtOpts) => new THREE.WebGLRenderTarget(w, h, o);
  const fsScene = new THREE.Scene();
  const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
  quad.frustumCulled = false; fsScene.add(quad);
  const blit = (mat, target) => {
    quad.material = mat;
    renderer.setRenderTarget(target ?? null);
    renderer.render(fsScene, fsCam);
  };

  let W = 0, H = 0, sceneRT, ping, bloomRTs = [], dirty = true;
  const mats = {
    threshold: fsMaterial(THREE, SH.BLOOM_THRESHOLD_FRAG, {
      tDiffuse: { value: null }, uThreshold: { value: half ? t.bloom.threshold : 0.85 }, uKnee: { value: 0.2 } }),
    down: fsMaterial(THREE, SH.BLOOM_DOWN_FRAG, { tDiffuse: { value: null }, uTexel: { value: new THREE.Vector2() } }),
    up: fsMaterial(THREE, SH.BLOOM_UP_FRAG, {
      tDiffuse: { value: null }, tAccum: { value: null },
      uTexel: { value: new THREE.Vector2() }, uRadius: { value: 1 } }),
    composite: fsMaterial(THREE, SH.COMPOSITE_FRAG, {
      tDiffuse: { value: null }, tBloom: { value: null },
      uBloomStrength: { value: t.bloom.enabled ? t.bloom.strength : 0 },
      uExposure: { value: 1 }, uLift: { value: new THREE.Vector3(0, 0, 0.01) },
      uGain: { value: new THREE.Vector3(1, 1, 1) }, uSaturation: { value: 1.08 },
      uVignette: { value: t.vignette ? 0.32 : 0 }, uGrain: { value: t.grain }, uTime: { value: 0 } }),
    smaa: fsMaterial(THREE, SH.SMAA_LITE_FRAG, {
      tDiffuse: { value: null }, uTexel: { value: new THREE.Vector2() }, uStrength: { value: 0.8 } }),
    upscale: fsMaterial(THREE, SH.UPSCALE_FRAG, {
      tDiffuse: { value: null }, uTexel: { value: new THREE.Vector2() }, uSharpness: { value: 0.55 } }),
  };

  function setSize(cssW, cssH) {
    W = Math.max(2, Math.floor(cssW * t.renderScale));
    H = Math.max(2, Math.floor(cssH * t.renderScale));
    sceneRT?.dispose(); ping?.dispose(); bloomRTs.forEach((r) => r.dispose());
    sceneRT = makeRT(W, H, { ...rtOpts, depthBuffer: true, samples: t.samples });
    ping = new PingPong(makeRT, W, H, rtOpts);
    bloomRTs = t.bloom.enabled
      ? pyramidSizes(W, H, t.bloom.levels, t.bloom.baseDivisor).map((s) => makeRT(s.width, s.height))
      : [];
    dirty = true;
  }
  setSize(width, height);

  const queue = new PassQueue([
    { name: 'scene', enabled: true, render: ({ scene, camera }) => {
        renderer.setRenderTarget(sceneRT); renderer.render(scene, camera); } },
    { name: 'bloom-pyramid', enabled: t.bloom.enabled, render: () => {
        mats.threshold.uniforms.tDiffuse.value = sceneRT.texture;
        blit(mats.threshold, bloomRTs[0]);
        for (let i = 1; i < bloomRTs.length; i++) {
          mats.down.uniforms.tDiffuse.value = bloomRTs[i - 1].texture;
          mats.down.uniforms.uTexel.value.set(1 / bloomRTs[i - 1].width, 1 / bloomRTs[i - 1].height);
          blit(mats.down, bloomRTs[i]);
        }
        for (let i = bloomRTs.length - 2; i >= 0; i--) {
          mats.up.uniforms.tDiffuse.value = bloomRTs[i + 1].texture;
          mats.up.uniforms.tAccum.value = bloomRTs[i].texture;
          mats.up.uniforms.uTexel.value.set(1 / bloomRTs[i + 1].width, 1 / bloomRTs[i + 1].height);
          // accumulate into ping at level size via temp: reuse bloomRTs[i] is
          // read+write hazard in WebGL; three handles feedback poorly, so
          // accumulate upward into ping-sized scratch then copy back is overkill
          // at these sizes — render to a same-size scratch from ping pool:
          const scratch = makeRT(bloomRTs[i].width, bloomRTs[i].height);
          blit(mats.up, scratch);
          mats.down.uniforms.tDiffuse.value = scratch.texture;
          mats.down.uniforms.uTexel.value.set(0, 0); // identity-ish copy tap centre weight dominates
          blit(mats.down, bloomRTs[i]);
          scratch.dispose();
        }
      } },
    { name: 'composite-grade', enabled: true, render: ({ time }) => {
        mats.composite.uniforms.tDiffuse.value = sceneRT.texture;
        mats.composite.uniforms.tBloom.value = bloomRTs[0]?.texture ?? sceneRT.texture;
        mats.composite.uniforms.uTime.value = time;
        blit(mats.composite, ping.write); ping.swap(); } },
    { name: 'smaa-lite', enabled: t.smaa, render: () => {
        mats.smaa.uniforms.tDiffuse.value = ping.read.texture;
        mats.smaa.uniforms.uTexel.value.set(1 / W, 1 / H);
        blit(mats.smaa, ping.write); ping.swap(); } },
    { name: 'upscale-sharpen', enabled: t.upscale !== 'off', render: () => {
        mats.upscale.uniforms.tDiffuse.value = ping.read.texture;
        mats.upscale.uniforms.uTexel.value.set(1 / W, 1 / H);
        blit(mats.upscale, null); } },
  ]);
  // If no upscale pass, composite/SMAA must land on screen: handled by
  // final blit below when upscale disabled.

  return {
    tier: t, queue, plan: passPlanFor(tier),
    estimatedPostMs: (w, h) => estimatePostMs(tier, w, h),
    sceneStats: (w, h, s) => aaaSceneStats(tier, w, h, s),
    markDirty() { dirty = true; },
    setSize,
    render(scene, camera, time = 0) {
      if (!dirty) return []; // idle-skip: static scene costs zero
      const ran = queue.run({ scene, camera, time });
      if (t.upscale === 'off') { // final present from ping.read
        mats.upscale.uniforms.tDiffuse.value = ping.read.texture;
        mats.upscale.uniforms.uTexel.value.set(1 / W, 1 / H);
        mats.upscale.uniforms.uSharpness.value = 0;
        blit(mats.upscale, null);
      }
      renderer.setRenderTarget(null);
      return ran;
    },
    dispose() {
      sceneRT?.dispose(); ping?.dispose(); bloomRTs.forEach((r) => r.dispose());
      Object.values(mats).forEach((m) => m.dispose());
    },
  };
}

/** Cheap AAA material fakes. THREE namespace in, ShaderMaterial out. */
export function matcapMaterial(THREE, { map, tint = [1, 1, 1], rim = 0.25 } = {}) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: SH.MATCAP_VERT, fragmentShader: SH.MATCAP_FRAG,
    uniforms: { tMatcap: { value: map }, uTint: { value: new THREE.Vector3(...tint) }, uRim: { value: rim } },
  });
}
export function refractionMaterial(THREE, { sceneTexture, ior = 1.45, roughness = 0.35, tint = [1, 1, 1], resolution = [1, 1] } = {}) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: SH.MATCAP_VERT, fragmentShader: SH.REFRACTION_FRAG,
    uniforms: {
      tScene: { value: sceneTexture }, uIor: { value: ior }, uRoughness: { value: roughness },
      uTint: { value: new THREE.Vector3(...tint) }, uResolution: { value: new THREE.Vector2(...resolution) },
    },
  });
}
export function contactShadowMaterial(THREE, { opacity = 0.45, softness = 0.6 } = {}) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: SH.FULLSCREEN_VERT, fragmentShader: SH.CONTACT_SHADOW_FRAG,
    uniforms: { uOpacity: { value: opacity }, uSoftness: { value: softness } },
    transparent: true, depthWrite: false,
  });
}
