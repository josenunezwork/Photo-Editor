// Hand-run: npx vite-node scripts/bench/methodOutputs/measure.ts [label]
// Times encodeLocalMethodOutputs on synthetic inputs (median of 5 after one warm-up) and writes numbers only
// under .tmp/bench/methodOutputs/. Synthetic pixels; no photo is read.
import { existsSync, linkSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { encodeLocalMethodOutputs } from '@/lib/automation/generalImage/methodOutputs';
import type { LocalMethodCandidate, LocalMethodReceipt } from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';

const label = process.argv[2] ?? 'run';
// The label becomes a file name under .tmp/bench/methodOutputs/; refuse anything that could leave that directory.
if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(label) || label.includes('..')) {
  console.error(`measure.ts: invalid label "${label}" (use letters, digits, dot, dash, underscore)`);
  process.exit(2);
}
// Never replace an earlier benchmark record: pick a new label (or delete the old file by hand).
const outFile = `.tmp/bench/methodOutputs/${label}.json`;
if (existsSync(outFile)) {
  console.error(`measure.ts: ${outFile} already exists; use a new label or remove it first`);
  process.exit(2);
}
const SIZES: ReadonlyArray<readonly [string, number, number]> = [['2MP', 1600, 1200], ['4MP', 2400, 1700], ['12MP', 4000, 3000]];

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
function fixture(width: number, height: number) {
  const mask = new Uint8Array(width * height);
  const cx = width / 2, cy = height / 2, r = Math.min(width, height) * 0.4;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const d = Math.hypot(x - cx, y - cy);
    mask[y * width + x] = d < r - 6 ? 255 : d > r + 6 ? 0 : Math.round((r + 6 - d) / 12 * 255);
  }
  const pw = 1200, ph = 1200;
  const candidate = { source: { width, height, rgba: photo(width, height, 7) }, width: pw, height: ph, mask,
    transform: { scale: pw / width, translateX: 0, translateY: (ph - height * pw / width) / 2 }, background: null, shadow: 'none', shadowAlpha: null,
    effects: [], preview: { width: pw, height: ph, rgba: photo(pw, ph, 11) } } as unknown as LocalMethodCandidate;
  return candidate;
}
const method = { name: 'Synthetic' } as unknown as GeneralImageMethodDefinition;
const receipt = { methodDigest: 'a'.repeat(64), failures: [], checks: [] } as unknown as LocalMethodReceipt;

const rows: Array<Record<string, unknown>> = [];
for (const [name, w, h] of SIZES) {
  const candidate = fixture(w, h);
  await encodeLocalMethodOutputs(candidate, method, receipt);
  const times: number[] = [];
  let archiveBytes = 0;
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    const outputs = await encodeLocalMethodOutputs(candidate, method, receipt);
    times.push(performance.now() - t);
    archiveBytes = outputs.find(o => o.name === 'result.gimpshop')!.bytes.length;
  }
  times.sort((a, b) => a - b);
  rows.push({ size: name, medianMs: Math.round(times[2]!), minMs: Math.round(times[0]!), archiveBytes });
  console.log(label, name, 'median', Math.round(times[2]!), 'ms', 'archive', archiveBytes);
}
mkdirSync('.tmp/bench/methodOutputs', { recursive: true });
// Write the whole record to a private temp file, then publish it with a hard link: linkSync is atomic and fails if
// outFile exists, so a crash never leaves a partial record at outFile and an existing record is never replaced.
const tmpFile = `${outFile}.${process.pid}.tmp`;
writeFileSync(tmpFile, JSON.stringify({ label, rows }, null, 2), { flag: 'wx' });
try { linkSync(tmpFile, outFile); } finally { unlinkSync(tmpFile); }
