// Hand-run: npx vite-node scripts/bench/pngWasm/measure.ts <label> [path/to/png_encoder.wasm]
// JS vs WASM PNG encoding for the Method save: per entry (result PNG, hidden original, mask), the whole
// encodeLocalMethodOutputs call, and the editor's PNG export path (encodeRgba8Png at level 1 and 6). Median of 5 after
// one warm-up, routes interleaved, WASM times include the copy into linear memory. Instantiates the wasm itself, so it
// needs no product wiring; with no path it builds native/png-wasm into .tmp/png-wasm/ first (needs cargo and the
// wasm32-unknown-unknown target, see native/png-wasm/build.sh). Writes numbers only under .tmp/bench/pngWasm/.
// Synthetic pixels; no photo is read.
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { encodeLocalMethodOutputs, encodeMaskRgbaPng } from '@/lib/automation/generalImage/methodOutputs';
import { encodeRgba8Png, type Rgba8Pixels } from '@/lib/export/pngWriter';
import type { LocalMethodCandidate, LocalMethodReceipt } from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';

const label = process.argv[2] ?? 'run';
// The label becomes a file name under .tmp/bench/pngWasm/; refuse anything that could leave that directory.
if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(label) || label.includes('..')) {
  console.error(`measure.ts: invalid label "${label}" (use letters, digits, dot, dash, underscore)`);
  process.exit(2);
}
const wasmPath = process.argv[3] ?? '.tmp/png-wasm/png_encoder.wasm';
if (/holdout|heldout/i.test(wasmPath)) { console.error('measure.ts: refusing a held-out path'); process.exit(2); }
if (!process.argv[3]) {
  mkdirSync('.tmp/png-wasm', { recursive: true });
  execFileSync('native/png-wasm/build.sh', [wasmPath], { stdio: ['ignore', 'inherit', 'inherit'] });
}
// Never replace an earlier benchmark record: pick a new label (or delete the old file by hand).
const outFile = `.tmp/bench/pngWasm/${label}.json`;
if (existsSync(outFile)) {
  console.error(`measure.ts: ${outFile} already exists; use a new label or remove it first`);
  process.exit(2);
}

// --- wasm (same protocol as scripts/catalogue/pngWasmEncoder.ts; copy-in timed separately) ---
const wasmBytes = readFileSync(wasmPath);
const wasm = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), {}).exports as unknown as {
  memory: WebAssembly.Memory; alloc(n: number): number; free(p: number, n: number): void; out_ptr(): number; out_len(): number;
  encode_rgba8(p: number, n: number, w: number, h: number, m: number): number; encode_mask(p: number, n: number, w: number, h: number, m: number): number;
};
let inPtr = 0, inCap = 0, copyMs = 0;
function wasmRun(data: Uint8Array, call: (p: number) => number): Uint8Array {
  const t = performance.now();
  if (data.length > inCap) { if (inPtr) wasm.free(inPtr, inCap); inPtr = wasm.alloc(data.length); inCap = data.length; }
  new Uint8Array(wasm.memory.buffer, inPtr, data.length).set(data);
  copyMs += performance.now() - t;
  if (call(inPtr) !== 1) throw new Error('wasm encode failed');
  return new Uint8Array(wasm.memory.buffer, wasm.out_ptr(), wasm.out_len()).slice();
}
const mode = (filter: number, deflate: number) => (deflate << 8) | filter;
const wasmRgba = (p: Rgba8Pixels, m: number) => wasmRun(p.data, ptr => wasm.encode_rgba8(ptr, p.data.length, p.width, p.height, m));
const wasmMask = (mask: Uint8Array, w: number, h: number, m: number) => wasmRun(mask, ptr => wasm.encode_mask(ptr, mask.length, w, h, m));

// --- synthetic inputs (generator style of scripts/bench/methodOutputs/measure.ts) ---
function photo(width: number, height: number, seed: number) {
  const data = new Uint8Array(width * height * 4);
  let s = seed;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const o = (y * width + x) * 4, n = (s >> 16) & 7;
    data[o] = ((x >> 2) + (y >> 3) + n) & 255; data[o + 1] = ((y >> 2) + (x >> 4) + n) & 255; data[o + 2] = (((x + y) >> 3) + n) & 255; data[o + 3] = 255;
  }
  return data;
}
function maskOf(width: number, height: number) {
  const mask = new Uint8Array(width * height);
  const cx = width / 2, cy = height / 2, r = Math.min(width, height) * 0.4;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const d = Math.hypot(x - cx, y - cy);
    mask[y * width + x] = d < r - 6 ? 255 : d > r + 6 ? 0 : Math.round((r + 6 - d) / 12 * 255);
  }
  return mask;
}
const method = { name: 'Synthetic' } as unknown as GeneralImageMethodDefinition;
const receipt = { methodDigest: 'a'.repeat(64), failures: [], checks: [] } as unknown as LocalMethodReceipt;

function median(xs: number[]) { const s = [...xs].sort((a, b) => a - b); return Math.round(s[s.length >> 1]! * 10) / 10; }
/** One warm-up, then 5 interleaved rounds over every arm; returns median ms, min ms and the last output size. */
async function interleaved(arms: Record<string, () => Uint8Array | Promise<number>>) {
  const names = Object.keys(arms), times: Record<string, number[]> = {}, bytes: Record<string, number> = {}, copy: Record<string, number[]> = {};
  for (const name of names) { await arms[name]!(); times[name] = []; copy[name] = []; }
  for (let round = 0; round < 5; round++) for (const name of names) {
    copyMs = 0;
    const t = performance.now();
    const out = await arms[name]!();
    times[name]!.push(performance.now() - t); copy[name]!.push(copyMs);
    bytes[name] = typeof out === 'number' ? out : out.length;
  }
  return Object.fromEntries(names.map(n => [n, { medianMs: median(times[n]!), minMs: Math.round(Math.min(...times[n]!) * 10) / 10,
    copyInMs: median(copy[n]!), bytes: bytes[n]! }]));
}

const RESULT_MODES: Record<string, number> = {
  'fdeflate-adaptive': mode(5, 0), 'fdeflate-paeth': mode(4, 0), 'fdeflate-minentropy': mode(6, 0),
  'z1-adaptive': mode(5, 1), 'z2-adaptive': mode(5, 2), 'z3-adaptive': mode(5, 3), 'z6-adaptive': mode(5, 6),
};
const SIZES: ReadonlyArray<readonly [string, number, number]> = [['2MP', 1600, 1200], ['4MP', 2400, 1700], ['12MP', 4000, 3000]];
const rows: Array<Record<string, unknown>> = [];
for (const [name, w, h] of SIZES) {
  const source = { width: w, height: h, data: photo(w, h, 7) }, mask = maskOf(w, h);
  // The delivered result at the source size (a catalogue Look keeps the photo's size).
  const delivered = { width: w, height: h, data: photo(w, h, 11) };
  const resultArms: Record<string, () => Uint8Array> = { 'js-level6': () => encodeRgba8Png(delivered) };
  for (const [m, v] of Object.entries(RESULT_MODES)) resultArms[`wasm-${m}`] = () => wasmRgba(delivered, v);
  const hiddenArms = { 'js-level1': () => encodeRgba8Png(source, { level: 1 }), 'wasm-fdeflate-adaptive': () => wasmRgba(source, mode(5, 0)),
    'wasm-fdeflate-paeth': () => wasmRgba(source, mode(4, 0)), 'wasm-z1-adaptive': () => wasmRgba(source, mode(5, 1)),
    'wasm-z2-adaptive': () => wasmRgba(source, mode(5, 2)) };
  const maskArms = { 'js-level1': () => encodeMaskRgbaPng(mask, w, h, 1), 'wasm-fdeflate-up': () => wasmMask(mask, w, h, mode(2, 0)),
    'wasm-z1-up': () => wasmMask(mask, w, h, mode(2, 1)) };
  const candidate = { source: { width: w, height: h, rgba: source.data }, width: w, height: h, mask,
    transform: { scale: 1, translateX: 0, translateY: 0 }, background: null, shadow: 'none', shadowAlpha: null,
    effects: [], preview: { width: w, height: h, rgba: delivered.data } } as unknown as LocalMethodCandidate;
  const archiveBytes = async () => (await encodeLocalMethodOutputs(candidate, method, receipt)).find(o => o.name === 'result.gimpshop')!.bytes.length;
  const js = await interleaved({ js: archiveBytes });
  const result = await interleaved(resultArms), hidden = await interleaved(hiddenArms), maskRow = await interleaved(maskArms);
  // The product has no wasm hook, so the WASM whole call is derived: the measured JS call with its three JS entries
  // swapped for the chosen WASM entries (result z3-adaptive, hidden z2-adaptive, mask z1-up).
  const chosen = [result['wasm-z3-adaptive']!, hidden['wasm-z2-adaptive']!, maskRow['wasm-z1-up']!];
  const jsEntries = [result['js-level6']!, hidden['js-level1']!, maskRow['js-level1']!];
  const sum = (xs: typeof chosen, key: 'medianMs' | 'bytes') => xs.reduce((n, x) => n + x[key], 0);
  const wholeCall = { js: js.js, wasmDerived: { medianMs: Math.round((js.js!.medianMs - sum(jsEntries, 'medianMs') + sum(chosen, 'medianMs')) * 10) / 10,
    bytes: js.js!.bytes - sum(jsEntries, 'bytes') + sum(chosen, 'bytes') } };
  const row = { size: name, width: w, height: h, result, hidden, mask: maskRow, wholeCall };
  rows.push(row);
  console.log(label, name, JSON.stringify(row));
}
// Editor PNG export (encodeRgba8Png at its two levels) vs the closest wasm settings, 12 and 24 MP.
const exportRows: Array<Record<string, unknown>> = [];
for (const [name, w, h] of [['12MP', 4000, 3000], ['24MP', 6000, 4000]] as const) {
  const p = { width: w, height: h, data: photo(w, h, 13) };
  const row = { size: name, ...(await interleaved({ 'js-level1': () => encodeRgba8Png(p, { level: 1 }), 'js-level6': () => encodeRgba8Png(p),
    'wasm-fdeflate-adaptive': () => wasmRgba(p, mode(5, 0)), 'wasm-z6-adaptive': () => wasmRgba(p, mode(5, 6)) })) };
  exportRows.push(row);
  console.log(label, 'export', JSON.stringify(row));
}
mkdirSync('.tmp/bench/pngWasm', { recursive: true });
const record = { label, wasmSha256: createHash('sha256').update(wasmBytes).digest('hex'), wasmBytes: wasmBytes.length,
  wasmLinearMemoryBytes: wasm.memory.buffer.byteLength, rows, exportRows };
// Write the whole record to a private temp file, then publish it with a hard link: linkSync is atomic and fails if
// outFile exists, so a crash never leaves a partial record at outFile and an existing record is never replaced.
const tmpFile = `${outFile}.${process.pid}.tmp`;
writeFileSync(tmpFile, JSON.stringify(record, null, 2), { flag: 'wx' });
try { linkSync(tmpFile, outFile); } finally { unlinkSync(tmpFile); }
