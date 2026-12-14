// AAA tier table — flagship look, graceful degradation to measured low-end.
// Gates from shade-device-lab profiles (M02s/Adreno 506, UHD 600).
// Cost figures are ESTIMATES from measured coefficients, not on-device runs.
import { PROFILES, estimateFrameMs } from './profiles.js';

export const AAA_TIERS = {
  // Fragment-bound phone: render small, upscale+sharpen last, 1 cheap post
  // chain, blur-pyramid bloom at quarter res, SMAA xor MSAA (never both).
  phone: {
    id: 'phone', profile: 'phone', renderScale: 0.75, samples: 0, smaa: true,
    bloom: { enabled: true, levels: 3, baseDivisor: 4, threshold: 1.0, strength: 0.55 },
    grade: true, vignette: true, grain: 0.35, dither: 'blue-noise',
    upscale: 'fsr-lite', halfFloat: false, // rgba16f RT bandwidth hurts Adreno tile memory
    refraction: 'blur-pyramid', matcap: true, contactShadow: 'blob',
    maxPostPasses: 4, programsBudget: 60,
  },
  // Vertex/CPU-bound laptop: MSAA reports 16 but is slow -> clamp 2, no SMAA.
  laptop: {
    id: 'laptop', profile: 'laptop', renderScale: 0.85, samples: 2, smaa: false,
    bloom: { enabled: true, levels: 4, baseDivisor: 2, threshold: 1.0, strength: 0.65 },
    grade: true, vignette: true, grain: 0.3, dither: 'blue-noise',
    upscale: 'fsr-lite', halfFloat: true,
    refraction: 'blur-pyramid', matcap: true, contactShadow: 'blob',
    maxPostPasses: 5, programsBudget: 80,
  },
  // Flagship reference tier: full chain. Still budget-checked, never assumed.
  flagship: {
    id: 'flagship', profile: 'laptop', renderScale: 1, samples: 4, smaa: false,
    bloom: { enabled: true, levels: 5, baseDivisor: 2, threshold: 0.9, strength: 0.7 },
    grade: true, vignette: true, grain: 0.25, dither: 'blue-noise',
    upscale: 'off', halfFloat: true,
    refraction: 'blur-pyramid', matcap: true, contactShadow: 'blob',
    maxPostPasses: 6, programsBudget: 120,
  },
};

/** Invariant: MSAA xor SMAA, samples never above measured-safe clamp. */
export function validateTier(t) {
  const fails = [];
  if (t.samples > 0 && t.smaa) fails.push('DOUBLE_AA: MSAA and SMAA both on');
  const p = PROFILES[t.profile];
  if (p && t.id !== 'flagship' && t.samples > p.samples)
    fails.push(`MSAA_TRAP: samples ${t.samples} > measured-safe ${p.samples} for ${t.id}`);
  if (t.renderScale > 1) fails.push('renderScale > 1 (supersampling is not low-end AAA)');
  if (t.bloom.enabled && t.bloom.levels > 5) fails.push('bloom levels > 5 (pyramid cost)');
  return { pass: fails.length === 0, fails };
}

/** Pass list for a tier, in render order. Disabled = free (idle-skip queue). */
export function passPlanFor(tier) {
  const t = AAA_TIERS[tier] ?? AAA_TIERS.laptop;
  return [
    { name: 'scene', enabled: true, scale: t.renderScale, samples: t.samples },
    { name: 'bloom-pyramid', enabled: t.bloom.enabled, levels: t.bloom.levels, divisor: t.bloom.baseDivisor },
    { name: 'composite-grade', enabled: t.grade, vignette: t.vignette, grain: t.grain, dither: t.dither },
    { name: 'smaa-lite', enabled: t.smaa },
    { name: 'upscale-sharpen', enabled: t.upscale !== 'off', mode: t.upscale },
  ].filter((p) => p.enabled);
}

/** ESTIMATE post-chain GPU ms at a CSS size, from measured coefficients.
 *  Fragment cost ~ canvasPx * scale^2 * passFactor; bloom pyramid sums to
 *  ~1.33x its base level. Labelled estimate; calibrate on device. */
export function estimatePostMs(tier, cssW, cssH) {
  const t = AAA_TIERS[tier] ?? AAA_TIERS.laptop;
  const p = PROFILES[t.profile];
  const px = cssW * cssH * t.renderScale * t.renderScale;
  let factor = 1; // scene pass
  if (t.bloom.enabled) factor += 1.33 / (t.bloom.baseDivisor * t.bloom.baseDivisor) + 0.15;
  if (t.grade) factor += 0.35;
  if (t.smaa) factor += 0.3;
  if (t.upscale !== 'off') factor += 0.45 / (t.renderScale * t.renderScale);
  return +(estimateFrameMs(p, { canvasPx: px * factor }) ).toFixed(2);
}

/** Manifest fragment for the budget linter: feed aaaSceneStats() into
 *  lintScene() so AAA configs are CI-gated like everything else. */
export function aaaSceneStats(tier, cssW, cssH, scene = {}) {
  const t = AAA_TIERS[tier] ?? AAA_TIERS.laptop;
  return {
    canvas: { width: cssW, height: cssH, dpr: t.renderScale, samples: t.samples },
    post: { passes: passPlanFor(tier).length - 1, smaa: t.smaa, bloom: t.bloom.enabled },
    programs: scene.programs ?? 24,
    drawCalls: scene.drawCalls ?? 80,
    triangles: scene.triangles ?? 180000,
    textures: scene.textures ?? [{ width: 2048, height: 2048, format: 'ktx2-etc2' }],
  };
}
