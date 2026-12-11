// Hand-run: npx vite-node scripts/bench/jpegEncode/measure.ts <label> [path/to/jpeg_encoder.wasm]
// jpeg-js q95 (the CLI's JPEG encoder before w-rustjpeg) vs the Rust/WASM jpeg-encoder at q95 and at the lowest
// quality whose luma SSIM (11x11 Gaussian, sigma 1.5) is >= jpeg-js q95's on every image. Encode ms (WASM includes the
// copy into linear memory), bytes and SSIM; median of 5 after one warm-up, routes interleaved. 8 synthetic 4000x3000
// and 8 synthetic 2000x2000 product-like RGBA images (flat 255 background, gradients, a textured object, text edges);
// no photo is read. With no wasm path it uses the committed native/jpeg-wasm/jpeg_encoder.wasm.
// Writes numbers only under .tmp/bench/jpegEncode/.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { instantiateJpegWasm, jpegWasmMode, JPEG_WASM_URL } from '../../marketplaceBatch/jpegWasmEncoder';
import { jpegSamplingFactors } from '../../marketplaceBatch/exportImage';

/** Product-like synthetic RGBA: white background, soft gradient floor shadow, a textured object, dark text strokes. */
export function productImage(width: number, height: number, seed: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  let s = seed >>> 0;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const cx = width * (0.35 + 0.3 * rand()), cy = height * (0.4 + 0.2 * rand());
  const rx = width * (0.18 + 0.1 * rand()), ry = height * (0.2 + 0.1 * rand());
  const hue = [60 + 150 * rand(), 40 + 150 * rand(), 30 + 150 * rand()];
  const textTop = Math.floor(height * 0.82), textH = Math.max(12, Math.floor(height * 0.05));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4;
    let r = 255, g = 255, b = 255;
    const dx = (x - cx) / rx, dy = (y - cy) / ry, d = dx * dx + dy * dy;
    const shadow = (x - cx) / (rx * 1.3), sy = (y - cy - ry) / (ry * 0.25), sd = shadow * shadow + sy * sy;
    if (sd < 1) { const k = 1 - 0.25 * (1 - sd); r *= k; g *= k; b *= k; }
    if (d < 1) {
      const shade = 0.55 + 0.45 * (1 - dy) / 2;
      const tex = ((Math.sin(x * 0.21 + seed) * Math.cos(y * 0.17)) * 18) + (rand() - 0.5) * 24;
      r = hue[0]! * shade + tex; g = hue[1]! * shade + tex; b = hue[2]! * shade + tex;
    } else if (y >= textTop && y < textTop + textH && x > width * 0.1 && x < width * 0.9) {
      // Glyph-like strokes: vertical bars and horizontal rules on a character grid.
      const cell = Math.max(6, Math.floor(textH * 0.6)), u = (x % cell) / cell, v = (y - textTop) / textH;
      const glyph = (Math.floor(x / cell) * 7 + seed) % 5;
      if (glyph !== 0 && (u < 0.18 || (glyph > 2 && (v < 0.15 || v > 0.85)) || (glyph === 4 && Math.abs(v - 0.5) < 0.08))) r = g = b = 30;
    }
    data[o] = Math.max(0, Math.min(255, Math.round(r)));
    data[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
    data[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
    data[o + 3] = 255;
  }
  return data;
}

const luma = (rgba: Uint8Array, n: number) => {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = 0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!;
  return out;
};
const KERNEL = (() => { const k = Array.from({ length: 11 }, (_, i) => Math.exp(-((i - 5) ** 2) / (2 * 1.5 * 1.5))); const t = k.reduce((a, v) => a + v); return k.map(v => v / t); })();
function blur(src: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let acc = 0; for (let k = -5; k <= 5; k++) acc += KERNEL[k + 5]! * src[y * w + Math.min(w - 1, Math.max(0, x + k))]!;
    tmp[y * w + x] = acc;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let acc = 0; for (let k = -5; k <= 5; k++) acc += KERNEL[k + 5]! * tmp[Math.min(h - 1, Math.max(0, y + k)) * w + x]!;
    out[y * w + x] = acc;
  }
  return out;
}
/** Mean luma SSIM, 11x11 Gaussian (sigma 1.5), C1=(0.01*255)^2, C2=(0.03*255)^2, edge-clamped. */
export function ssimLuma(a: Uint8Array, b: Uint8Array, w: number, h: number): number {
  const n = w * h, x = luma(a, n), y = luma(b, n);
  const xx = new Float32Array(n), yy = new Float32Array(n), xy = new Float32Array(n);
  for (let i = 0; i < n; i++) { xx[i] = x[i]! * x[i]!; yy[i] = y[i]! * y[i]!; xy[i] = x[i]! * y[i]!; }
  const mx = blur(x, w, h), my = blur(y, w, h), sxx = blur(xx, w, h), syy = blur(yy, w, h), sxy = blur(xy, w, h);
  const c1 = (0.01 * 255) ** 2, c2 = (0.03 * 255) ** 2;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const vx = sxx[i]! - mx[i]! ** 2, vy = syy[i]! - my[i]! ** 2, cov = sxy[i]! - mx[i]! * my[i]!;
    total += ((2 * mx[i]! * my[i]! + c1) * (2 * cov + c2)) / ((mx[i]! ** 2 + my[i]! ** 2 + c1) * (vx + vy + c2));
  }
  return total / n;
}

// Run only as a script (vite-node puts the script at argv[1]); the test imports the helpers above.
if (/measure\.ts$/u.test(process.argv[1] ?? '')) process.exitCode = main();

function main(): number {
  const label = process.argv[2] ?? 'run';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(label) || label.includes('..')) {
    console.error(`measure.ts: invalid label "${label}"`); return 2;
  }
  const wasmPath = process.argv[3];
  if (wasmPath && /holdout|heldout/i.test(wasmPath)) { console.error('measure.ts: refusing a held-out path'); return 2; }
  const outFile = `.tmp/bench/jpegEncode/${label}.json`;
  if (existsSync(outFile)) { console.error(`measure.ts: ${outFile} already exists`); return 2; }
  const wasm = instantiateJpegWasm(new Uint8Array(readFileSync(wasmPath ?? JPEG_WASM_URL)));

  const decode = (bytes: Uint8Array) => jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 100, maxMemoryUsageInMB: 2048 }).data;
  const encodeJs = (d: Uint8Array, w: number, h: number) => { const e = jpeg.encode({ width: w, height: h, data: d }, 95).data; return new Uint8Array(e.buffer, e.byteOffset, e.byteLength); };
  const encodeWasm = (mode: number) => (d: Uint8Array, w: number, h: number) => {
    const out = wasm.encodeRgba8(d, w, h, mode); if (!out) throw new Error('wasm encode failed'); return out;
  };
  const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]!;

  const images = [
    ...Array.from({ length: 8 }, (_, i) => ({ id: `12mp-${i}`, width: 4000, height: 3000, seed: 101 + i })),
    ...Array.from({ length: 8 }, (_, i) => ({ id: `4mp-${i}`, width: 2000, height: 2000, seed: 201 + i })),
  ];
  const OPT = { optimizeHuffman: true };
  const routes: Record<string, (d: Uint8Array, w: number, h: number) => Uint8Array> = {
    'jpeg-js q95': encodeJs,
    'wasm q95 fixed-huffman': encodeWasm(jpegWasmMode(95)),
    'wasm q95 optimised-huffman': encodeWasm(jpegWasmMode(95, OPT)),
    'wasm q95 optimised progressive': encodeWasm(jpegWasmMode(95, { ...OPT, progressive: true })),
  };

  // Pass 1: SSIM of every route and of q94..q88 (optimised, baseline) to find the SSIM-matched quality.
  const MATCH_QUALITIES = [94, 93, 92, 91, 90, 89, 88];
  const quality: Record<string, { ssim: Record<string, number>; bytes: Record<string, number> }> = {};
  for (const image of images) {
    const data = productImage(image.width, image.height, image.seed);
    const row = quality[image.id] = { ssim: {} as Record<string, number>, bytes: {} as Record<string, number> };
    const all = { ...routes, ...Object.fromEntries(MATCH_QUALITIES.map(q => [`wasm q${q} optimised-huffman`, encodeWasm(jpegWasmMode(q, OPT))])) };
    for (const [name, encode] of Object.entries(all)) {
      const bytes = encode(data, image.width, image.height);
      if (!name.includes('progressive')) {
        const sampling = jpegSamplingFactors(bytes);
        if (!sampling || sampling.some(v => v !== 0x11)) throw new Error(`${name}: not 4:4:4 (${sampling})`);
      }
      row.bytes[name] = bytes.length;
      row.ssim[name] = ssimLuma(data, decode(bytes), image.width, image.height);
    }
    console.log(image.id, JSON.stringify(row));
  }
  // Only qualities reachable from 95 without a gap count (a lower q passing while a higher one fails is noise).
  let matchedQuality = null as number | null;
  for (const q of [95, ...MATCH_QUALITIES]) {
    const ok = images.every(image => { const r = quality[image.id]!; return r.ssim[q === 95 ? 'wasm q95 optimised-huffman' : `wasm q${q} optimised-huffman`]! >= r.ssim['jpeg-js q95']!; });
    if (!ok) break; matchedQuality = q;
  }
  console.log('SSIM-matched quality', matchedQuality);
  if (matchedQuality !== null && matchedQuality !== 95) routes[`wasm q${matchedQuality} optimised-huffman`] = encodeWasm(jpegWasmMode(matchedQuality, OPT));

  // Pass 2: timing, median of 5 after one warm-up, routes interleaved.
  const timing: Record<string, Record<string, number>> = {};
  for (const image of images) {
    const data = productImage(image.width, image.height, image.seed);
    const samples: Record<string, number[]> = {};
    for (let run = 0; run < 6; run++) for (const [name, encode] of Object.entries(routes)) {
      const t = performance.now(); encode(data, image.width, image.height); const ms = performance.now() - t;
      if (run > 0) (samples[name] ??= []).push(ms);
    }
    timing[image.id] = Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, Math.round(median(v) * 10) / 10]));
    console.log(image.id, JSON.stringify(timing[image.id]));
  }

  const summary: Record<string, Record<string, unknown>> = {};
  for (const group of ['12mp', '4mp']) {
    const ids = images.filter(i => i.id.startsWith(group)).map(i => i.id);
    summary[group] = Object.fromEntries(Object.keys(routes).map(name => [name, {
      medianMs: median(ids.map(id => timing[id]![name]!)),
      totalBytes: ids.reduce((a, id) => a + quality[id]!.bytes[name]!, 0),
      meanSsim: Math.round(ids.reduce((a, id) => a + quality[id]!.ssim[name]!, 0) / ids.length * 1e6) / 1e6,
      minSsimDelta: Math.round(Math.min(...ids.map(id => quality[id]!.ssim[name]! - quality[id]!.ssim['jpeg-js q95']!)) * 1e6) / 1e6,
    }]));
  }
  console.table(Object.fromEntries(Object.entries(summary).flatMap(([g, r]) => Object.entries(r).map(([n, v]) => [`${g} ${n}`, v]))));
  mkdirSync('.tmp/bench/jpegEncode', { recursive: true });
  writeFileSync(outFile, JSON.stringify({ label, node: process.version, matchedQuality, summary, quality, timing }, null, 2));
  console.log('wrote', outFile);
  return 0;
}
