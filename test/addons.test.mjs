import { test } from 'node:test';
import assert from 'node:assert';
import { AAA_TIERS, validateTier, passPlanFor, estimatePostMs, aaaSceneStats } from '../src/tiers.js';
import { ALL_SHADERS, shaderSanity } from '../src/shaders.js';
import { PassQueue, PingPong, pyramidSizes, halfFloatSafe } from '../src/pass-queue.js';
import { PROFILES } from '../src/profiles.js';

test('aaa tiers: MSAA xor SMAA invariant, samples within measured clamps', () => {
  for (const t of Object.values(AAA_TIERS)) assert.equal(validateTier(t).pass, true, t.id);
  assert.equal(AAA_TIERS.phone.smaa, true); assert.equal(AAA_TIERS.phone.samples, 0);
  assert.equal(AAA_TIERS.laptop.samples, 2); // reports 16, slow trap
  assert.equal(validateTier({ ...AAA_TIERS.phone, samples: 4 }).pass, false); // double AA
});

test('aaa tiers: degradation is monotonic phone < laptop < flagship', () => {
  assert.ok(AAA_TIERS.phone.renderScale < AAA_TIERS.laptop.renderScale);
  assert.ok(AAA_TIERS.laptop.renderScale < AAA_TIERS.flagship.renderScale);
  assert.ok(AAA_TIERS.phone.bloom.levels < AAA_TIERS.flagship.bloom.levels);
  assert.equal(AAA_TIERS.phone.halfFloat, false);
});

test('aaa pass plan: order scene->bloom->grade->smaa->upscale, phone only SMAA', () => {
  assert.deepEqual(passPlanFor('phone').map((p) => p.name),
    ['scene', 'bloom-pyramid', 'composite-grade', 'smaa-lite', 'upscale-sharpen']);
  assert.ok(!passPlanFor('laptop').some((p) => p.name === 'smaa-lite'));
  assert.ok(!passPlanFor('flagship').some((p) => p.name === 'upscale-sharpen'));
});

test('aaa post estimate: phone chain fits p95 gate at budget canvas (ESTIMATE)', () => {
  const ms = estimatePostMs('phone', 411, 784); // M02s CSS viewport
  assert.ok(ms < PROFILES.phone.targets.p95FrameMs, `phone post est ${ms}ms`);
  assert.ok(estimatePostMs('laptop', 1366, 768) < PROFILES.laptop.targets.p95FrameMs);
});

test('aaa scene stats: MSAA xor SMAA encoded for budget linters', () => {
  const st = aaaSceneStats('phone', 411, 784);
  assert.equal(st.canvas.samples, 0); assert.equal(st.post.smaa, true);
});

test('shaders: GLSL3 sanity, no texture2D/gl_FragColor, balanced braces', () => {
  for (const [name, src] of Object.entries(ALL_SHADERS))
    assert.deepEqual(shaderSanity(src), [], name);
});

test('pass queue: idle-skip disabled + needsRender false = free', () => {
  const ran = [];
  const q = new PassQueue([
    { name: 'a', enabled: true, render: () => ran.push('a') },
    { name: 'b', enabled: false, render: () => ran.push('b') },
    { name: 'c', enabled: true, needsRender: () => false, render: () => ran.push('c') },
  ]);
  assert.deepEqual(q.run(), ['a']); assert.deepEqual(ran, ['a']);
  q.setEnabled('b', true); assert.deepEqual(q.run(), ['a', 'b']);
});

test('ping-pong swap/resize/dispose with mock RTs', () => {
  const make = (w, h) => ({ width: w, height: h, setSize(w2, h2) { this.width = w2; this.height = h2; }, disposed: false, dispose() { this.disposed = true; } });
  const pp = new PingPong(make, 100, 50);
  const r = pp.read; pp.swap(); assert.equal(pp.write, r);
  assert.equal(pp.resize(100, 50), false); assert.equal(pp.resize(200, 50), true);
  pp.dispose(); assert.ok(pp.read.disposed && pp.write.disposed);
});

test('pyramid sizes halve with floor; half-float unsafe on phone', () => {
  assert.deepEqual(pyramidSizes(800, 600, 3, 4),
    [{ width: 200, height: 150 }, { width: 100, height: 75 }, { width: 50, height: 37 }]);
  assert.equal(halfFloatSafe({ getExtension: () => ({}) }, 'phone'), false);
  assert.equal(halfFloatSafe({ getExtension: () => ({}) }, 'laptop'), true);
  assert.equal(halfFloatSafe({ getExtension: () => null }, 'laptop'), false);
});
