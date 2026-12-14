// Pass queue + ping-pong RTs, duck-typed against three (no import, any
// version). Idle-skip: disabled pass = free, needsRender false = free —
// Lusion handbook pass discipline, priced by the budget linter.

/** Half-float only where safe: needs EXT_color_buffer_float (WebGL2) for
 *  renderable rgba16f; on Adreno tile GPUs bandwidth also argues LDR. */
export function halfFloatSafe(gl, tier) {
  if (tier === 'phone') return false;
  try { return !!gl?.getExtension?.('EXT_color_buffer_float'); }
  catch { return false; }
}

export class PingPong {
  /** makeRT(w,h,opts) -> render target with .texture; injected for tests. */
  constructor(makeRT, width, height, opts = {}) {
    this.makeRT = makeRT; this.opts = opts;
    this.read = makeRT(width, height, opts);
    this.write = makeRT(width, height, opts);
    this.width = width; this.height = height;
  }
  swap() { [this.read, this.write] = [this.write, this.read]; }
  resize(w, h) {
    if (w === this.width && h === this.height) return false;
    this.width = w; this.height = h;
    for (const rt of [this.read, this.write]) rt.setSize?.(w, h);
    return true;
  }
  dispose() { this.read.dispose?.(); this.write.dispose?.(); }
}

export class PassQueue {
  constructor(passes = []) { this.passes = passes; this.lastRan = []; }
  add(pass) { this.passes.push(pass); return pass; }
  /** ctx passed to render(ctx). Returns names that actually ran. */
  run(ctx = {}) {
    this.lastRan = [];
    for (const p of this.passes) {
      if (!p.enabled) continue;
      if (p.needsRender && !p.needsRender(ctx)) continue;
      p.render(ctx);
      this.lastRan.push(p.name);
    }
    return this.lastRan;
  }
  setEnabled(name, on) {
    const p = this.passes.find((x) => x.name === name);
    if (p) p.enabled = !!on;
    return !!p;
  }
}

/** Bloom pyramid level sizes: base/divisor, halving, floor at 4px. */
export function pyramidSizes(width, height, levels, divisor) {
  const out = [];
  let w = Math.max(4, Math.floor(width / divisor));
  let h = Math.max(4, Math.floor(height / divisor));
  for (let i = 0; i < levels; i++) {
    out.push({ width: w, height: h });
    w = Math.max(4, Math.floor(w / 2)); h = Math.max(4, Math.floor(h / 2));
  }
  return out;
}
