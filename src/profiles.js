// Measured low-end profiles (shade-device-lab, 2026-12-05 / 2026-12-11).
// Galaxy M02s/Adreno 506 fragment-bound; Intel UHD 600 vertex/CPU-bound.
// Estimates labelled; only on-device readings are measured truth.
export const PROFILES = {
  phone: {
    id: 'phone', shape: 'fragment-bound', canvasBudgetPx: 322224,
    maxPixelRatio: 1.5, samples: 4, maxTextureSize: 4096,
    shaderDiskCache: false, timerQueries: false, webgpu: 'compatibility-only',
    coeff: { msPerRefMP: 10.7288, msPerMTri: 7.3281, msPerDraw: 0.0102, msPerUploadMB: 2.0547 },
    targets: { p95FrameMs: 50, p99FrameMs: 67, drawCallsP95: 150, trianglesP95: 250000, programs: 60 },
  },
  laptop: {
    id: 'laptop', shape: 'vertex-bound', canvasBudgetPx: 853750,
    maxPixelRatio: 1.0, samples: 2, maxTextureSize: 16384,
    shaderDiskCache: true, timerQueries: true, webgpu: 'core',
    coeff: { msPerRefMP: 3.3528, msPerMTri: 15.75, msPerDraw: 0.025, msPerUploadMB: 1.0938 },
    targets: { p95FrameMs: 40, p99FrameMs: 50, drawCallsP95: 250, trianglesP95: 500000, programs: 80 },
  },
};
export function estimateFrameMs(profile, { canvasPx = 0, overdraw = 1, triangles = 0, drawCalls = 0, uploadMB = 0 } = {}) {
  const c = profile.coeff;
  return (canvasPx * overdraw / 1e6) * c.msPerRefMP
    + (triangles / 1e6) * c.msPerMTri + drawCalls * c.msPerDraw + uploadMB * c.msPerUploadMB;
}
const SLOW_GPU = /adreno \(tm\) [45]\d\d|mali-t\d|powervr sgx|uhd graphics 6\d\d|hd graphics (5|6)\d\d/i;
export function detectTier(s = {}) {
  const r = String(s.renderer || '');
  if (SLOW_GPU.test(r) && /adreno|mali|powervr/i.test(r)) return 'phone';
  if (SLOW_GPU.test(r)) return 'laptop';
  if ((s.maxTextureSize ?? 8192) <= 4096) return 'phone';
  if ((s.cores ?? 4) <= 2 || (s.deviceMemoryGB != null && s.deviceMemoryGB <= 2)) return 'laptop';
  if (!r && s.coarsePointer && (s.dpr ?? 1) >= 2) return 'phone';
  return 'laptop';
}
