import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { parseGimpshopProject } from '@/lib/project/gimpshop';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeLocalMethodOutputs, encodeMaskRgbaPng } from './methodOutputs';
import type { LocalMethodCandidate, LocalMethodReceipt } from './methodLocalRunner';
import type { GeneralImageMethodDefinition } from './methodTypes';

function noise(width: number, height: number, seed: number, channels = 4) {
  const data = new Uint8Array(width * height * channels);
  let s = seed;
  for (let i = 0; i < data.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; data[i] = (s >> 16) & 255; }
  if (channels === 4) for (let i = 3; i < data.length; i += 4) data[i] = i % 7 === 0 ? 0 : 255;
  return data;
}
function fixture(width: number, height: number, hardMask = false) {
  // A noisy mask exercises every Up residual (including wrap-around); the soft disc is the realistic shape.
  const mask = hardMask ? noise(width, height, 5, 1) : new Uint8Array(width * height);
  if (!hardMask) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const d = Math.hypot(x - width / 2, y - height / 2), r = Math.min(width, height) * 0.35;
    mask[y * width + x] = d < r - 3 ? 255 : d > r + 3 ? 0 : Math.round((r + 3 - d) / 6 * 255);
  }
  const candidate = { source: { width, height, rgba: noise(width, height, 3) }, width: 40, height: 40, mask,
    transform: { scale: 40 / Math.max(width, height), translateX: 0, translateY: 0 }, background: null, shadow: 'none', shadowAlpha: null, effects: [],
    preview: { width: 40, height: 40, rgba: noise(40, 40, 11) } } as unknown as LocalMethodCandidate;
  return { candidate, method: { name: 'Synthetic' } as unknown as GeneralImageMethodDefinition,
    receipt: { methodDigest: 'a'.repeat(64), failures: [], checks: [] } as unknown as LocalMethodReceipt };
}
/** What main wrote for the mask: R=G=B=value, A=255. */
function expandedMask(mask: Uint8Array) {
  const out = new Uint8Array(mask.length * 4);
  for (let i = 0; i < mask.length; i++) { out[i * 4] = mask[i]!; out[i * 4 + 1] = mask[i]!; out[i * 4 + 2] = mask[i]!; out[i * 4 + 3] = 255; }
  return out;
}

// Pinned from main: result.png is encodeRgba8Png(preview) of this synthetic preview; the writer is untouched.
const MAIN_RESULT_PNG_SHA256 = 'e863782c528f717fb5cfe4f1c688aa51fd16d35c621eac652a9ca9290960d037';

describe('encodeLocalMethodOutputs hidden layer encode', () => {
  it('keeps result.png bytes identical to the plain encoder', async () => {
    const { candidate, method, receipt } = fixture(64, 48);
    const outputs = await encodeLocalMethodOutputs(candidate, method, receipt);
    const png = outputs.find(o => o.name === 'result.png')!;
    const expected = encodeRgba8Png({ width: 40, height: 40, data: candidate.preview.rgba });
    expect(png.sha256).toBe(await sha256Bytes(expected));
    expect(png.sha256).toBe(MAIN_RESULT_PNG_SHA256);
  });

  it.each([[37, 23, false], [160, 120, false], [301, 199, true], [1, 9, true]] as const)('decodes the layers and mask exactly through the strict reader at %ix%i', async (width, height, hardMask) => {
    const { candidate, method, receipt } = fixture(width, height, hardMask);
    const outputs = await encodeLocalMethodOutputs(candidate, method, receipt);
    const files = unzipSync(outputs.find(o => o.name === 'result.gimpshop')!.bytes);
    const source = await decodeRgba8Png(files['layers/source.png']!);
    const mask = await decodeRgba8Png(files['masks/source.png']!);
    const result = await decodeRgba8Png(files['layers/result.png']!);
    expect([source.width, source.height, mask.width, mask.height]).toEqual([width, height, width, height]);
    expect(Buffer.from(source.data).equals(Buffer.from(candidate.source.rgba))).toBe(true);
    expect(Buffer.from(mask.data).equals(Buffer.from(expandedMask(candidate.mask)))).toBe(true);
    expect(Buffer.from(result.data).equals(Buffer.from(candidate.preview.rgba))).toBe(true);
    // The mask is the same pixels the main-branch encoder would have stored.
    const viaMain = await decodeRgba8Png(encodeRgba8Png({ width, height, data: expandedMask(candidate.mask) }));
    expect(Buffer.from(mask.data).equals(Buffer.from(viaMain.data))).toBe(true);
  });

  it('writes the mask as a colour-type-6 8-bit PNG (the only shape the native reader accepts)', () => {
    const mask = noise(9, 5, 2, 1);
    const bytes = encodeMaskRgbaPng(mask, 9, 5, 1);
    expect([bytes[24], bytes[25], bytes[26], bytes[27], bytes[28]]).toEqual([8, 6, 0, 0, 0]);
  });

  it('opens through parseGimpshopProject with both layers and the mask asset', async () => {
    const { candidate, method, receipt } = fixture(64, 48);
    const archive = (await encodeLocalMethodOutputs(candidate, method, receipt)).find(o => o.name === 'result.gimpshop')!.bytes;
    const parsed = await parseGimpshopProject(new File([Uint8Array.from(archive).buffer], 'result.gimpshop'));
    expect(parsed.document.layers.length).toBe(2);
    expect(Object.keys(parsed.files)).toContain('masks/source.png');
  });
});

describe('measure.ts label validation', () => {
  it('refuses a label that escapes the bench directory and leaves an existing file alone', () => {
    mkdirSync('.tmp', { recursive: true });
    const sentinel = '.tmp/review-archiveencode-sentinel.json';
    writeFileSync(sentinel, 'keep-this-record');
    try {
      const run = spawnSync('npx', ['vite-node', 'scripts/bench/methodOutputs/measure.ts', '../../../.tmp/review-archiveencode-sentinel'], { encoding: 'utf8' });
      expect(run.status).not.toBe(0);
      expect(readFileSync(sentinel, 'utf8')).toBe('keep-this-record');
    } finally { rmSync(sentinel, { force: true }); }
  }, 120_000);

  it('refuses to overwrite an existing record for a valid label', () => {
    mkdirSync('.tmp/bench/methodOutputs', { recursive: true });
    const record = '.tmp/bench/methodOutputs/review2-existing.json';
    writeFileSync(record, 'preserve-this-record');
    try {
      const run = spawnSync('npx', ['vite-node', 'scripts/bench/methodOutputs/measure.ts', 'review2-existing'], { encoding: 'utf8' });
      expect(run.status).not.toBe(0);
      expect(readFileSync(record, 'utf8')).toBe('preserve-this-record');
    } finally { rmSync(record, { force: true }); }
  }, 120_000);
  it('a crash while writing leaves no partial record at the final path', () => {
    mkdirSync('.tmp/bench/methodOutputs', { recursive: true });
    const record = '.tmp/bench/methodOutputs/review3-crash.json';
    // Preload: any write into the bench directory creates its file empty and then kills the process (a crash mid-write).
    const preload = resolve('.tmp/bench/review3-crash-preload.cjs');
    writeFileSync(preload, `const fs = require('node:fs');
const real = fs.writeFileSync;
fs.writeFileSync = function (file, data, opts) {
  if (String(file).includes('bench/methodOutputs/')) { fs.closeSync(fs.openSync(file, 'wx')); process.exit(9); }
  return real.call(this, file, data, opts);
};
require('node:module').syncBuiltinESMExports();
`);
    const clean = () => {
      for (const f of readdirSync('.tmp/bench/methodOutputs')) if (f.startsWith('review3-crash.json')) rmSync(`.tmp/bench/methodOutputs/${f}`, { force: true });
    };
    clean();
    try {
      const run = spawnSync('npx', ['vite-node', 'scripts/bench/methodOutputs/measure.ts', 'review3-crash'], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require "${preload}"`.trim() } });
      expect(run.status).toBe(9);
      expect(existsSync(record)).toBe(false);
    } finally { clean(); rmSync(preload, { force: true }); }
  }, 180_000);
});
