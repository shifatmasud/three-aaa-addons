# three-aaa-addons

MIT-licensed AAA-quality WebGL2 addons for [Three.js](https://threejs.org) —
flagship look, tiered down to **measured** low-end gates so people on
Galaxy M02s-class phones (Adreno 506) and Intel UHD 600 laptops get
butter-smooth renders instead of flagship assumptions.

No three import inside: pass your `THREE` namespace in, works across versions.

## Purpose

Most of the world does not run a flagship. It runs phones like the Galaxy
M02s (Adreno 506) and laptops like an Intel UHD 600 — and most WebGL demos
assume the opposite, then stutter, overheat, or render black textures on
exactly those devices.

This repo exists so a beautiful render does not require expensive hardware.
It gives Three.js a tiered AAA post chain — bloom, filmic grade, AA,
upscale — where every tier is priced from **measured** device profiles
(shade-device-lab), not spec-sheet guesses: the phone tier is fragment-bound
with no shader disk cache and a 4096 texture cap, the laptop tier is
vertex/CPU-bound with an MSAA trap (reports 16, slow in practice), and the
presets carry that shape instead of one generic "low" switch.

What it is: drop-in MIT addons with hard gates (phone p95 ≤50ms at
≤322,224px; laptop p95 ≤40ms at ≤853,750px) and a budget manifest so the
look stays CI-checkable. What it is not: a replacement renderer, a full
SMAA/AMD FSR implementation, or a claim of on-device proof — cost figures
are labelled estimates from measured coefficients until calibrated on the
devices themselves. Honest limits are stated below, on purpose.

Built by Shifat Masud, who develops on these devices — for people like him.

## Use
```js
import * as THREE from 'three';
import { createAAAComposer, detectTier, matcapMaterial, contactShadowMaterial }
  from 'three-aaa-addons';

const renderer = new THREE.WebGLRenderer({ antialias: false }); // AA handled per tier
renderer.toneMapping = THREE.NoToneMapping; // composite pass does ACES
const tier = detectTier({ coarsePointer: matchMedia('(pointer:coarse)').matches, dpr: devicePixelRatio });
const composer = createAAAComposer(THREE, renderer, { tier, width: innerWidth, height: innerHeight });

// loop:
composer.markDirty();               // skip when scene is static: zero GPU cost
composer.render(scene, camera, t);  // scene -> bloom -> grade -> SMAA? -> upscale
```

## Chain
Scene → **bloom blur-pyramid** (13-tap down / tent up, mobile path) →
**composite** (ACES filmic, lift/gain grade, saturation, vignette, grain,
blue-noise 1/255 dither) → **SMAA-lite** (phone only) →
**FSR-style upscale + sharpen**.

Material fakes: matcap + analytic rim, blur-pyramid refraction (mip by
roughness), contact-shadow blob. Pass queue with idle-skip, ping-pong render
targets, half-float only where `EXT_color_buffer_float` and tier allow.

## Tiers (measured, not guessed)
| Tier | Device | Render scale | AA | Bloom | Half-float | Gate |
|---|---|---|---|---|---|---|
| phone | Galaxy M02s / Adreno 506 | 0.75 | SMAA-lite, MSAA 0 | 3 levels @¼ | no (tile bandwidth) | p95 ≤50ms, ≤322,224px |
| laptop | Intel UHD 600 | 0.85 | MSAA 2 (reports 16, slow trap) | 4 levels @½ | if ext | p95 ≤40ms, ≤853,750px |
| flagship | reference | 1.0 | MSAA 4 | 5 levels @½ | yes | budget-checked |

MSAA xor SMAA is a validated invariant (`validateTier`). `aaaSceneStats()`
exports a manifest fragment for perf-budget linters; `estimatePostMs()` prices
the chain from measured coefficients (labelled ESTIMATE).

## Example / tests
`examples/index.html` — tier-switchable demo (matcap knot, HDR emissives,
contact shadow, live p95). Serve over http, import map pulls three from CDN.
```bash
node --test   # 9 tests: tier invariants, pass order, estimates, GLSL sanity, queue
```

## Honest limits
- No on-device GPU run yet (device tunnels down at first release); cost
  figures are estimates from measured coefficients — calibrate on device.
- SMAA-lite is single-pass luma edge blend, not full SMAA.
- Upscale is FSR-style sharpen, not AMD FSR.
- Bloom upsample accumulates via scratch RT (WebGL feedback hazard avoided).

MIT © Shifat Masud — for people whose devices the web forgot.
Companion tooling (budget linter, shader auditor, presets) lives in
shade-device-lab `tools/low-end-headroom`, splitting into its own clean repo next.
