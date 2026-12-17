import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import {
  GZIP_MEASURER_ID,
  gzipMeasureStats,
  measureGzipBytes,
  readBundleReport,
} from './check-bundle-budget';

// Deterministic JS-like text: keywords, identifiers and punctuation from a
// fixed LCG, so the table below never depends on the machine.
function jsLikeText(bytes: number, seed: number): Uint8Array {
  const words = ['const', 'let', 'function', 'return', 'export', 'import', 'from', 'if', 'else', 'for', 'width', 'height',
    'pixels', 'layer', 'mask', 'alpha', 'canvas', 'gl', 'texture', 'buffer', '=>', '{', '}', '(', ')', ';', '=', '+', '*',
    '0', '1', '255', 'null', 'true'];
  let state = seed >>> 0;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };
  let out = '';
  while (out.length < bytes) {
    out += words[next() % words.length]!;
    out += next() % 7 === 0 ? '\n' : ' ';
    if (next() % 11 === 0) out += `v${(next() % 4096).toString(36)}`;
  }
  return new TextEncoder().encode(out.slice(0, bytes));
}

// High-entropy bytes stand in for already-compressed payloads (WASM, images).
function noiseBytes(bytes: number, seed: number): Uint8Array {
  const out = new Uint8Array(bytes);
  let state = seed >>> 0;
  for (let i = 0; i < bytes; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = state >>> 24;
  }
  return out;
}

// Sizes pinned from pako 2.1.0 level 6 (equal to stock zlib 1.2.12). Node 24's
// node:zlib (1.3.2.1) gives 441 / 18,013 / 139,358 / 543,297 for the JS rows, so
// a node:zlib measurer fails this table on one of the two Nodes.
const PINNED: readonly (readonly [label: string, input: () => Uint8Array, gzipBytes: number])[] = [
  ['empty', () => new Uint8Array(0), 20],
  ['js 1 kB', () => jsLikeText(1_000, 1), 448],
  ['js 64 kB', () => jsLikeText(64_000, 2), 18_100],
  ['js 512 kB', () => jsLikeText(512_000, 3), 140_223],
  ['js 2 MB', () => jsLikeText(2_000_000, 4), 546_799],
  ['incompressible 64 kB', () => noiseBytes(64_000, 5), 64_038],
];

describe('measureGzipBytes (Node-independent gzip measuring)', () => {
  it('gives the pinned size for every synthetic input, whatever process.versions.zlib is', () => {
    const measured = PINNED.map(([label, input]) => [label, measureGzipBytes(input())] as const);
    expect(Object.fromEntries(measured)).toEqual(Object.fromEntries(PINNED.map(([label, , bytes]) => [label, bytes])));
    expect(GZIP_MEASURER_ID).toBe('pako-2.1.0/level-6');
  });

  it('measures a real gzip stream of the input', () => {
    const input = jsLikeText(4_096, 9);
    const fromAgPsd = createRequire(createRequire(import.meta.url).resolve('ag-psd/package.json'));
    const pako = fromAgPsd('pako') as { gzip: (data: Uint8Array, options: { level: number }) => Uint8Array };
    const stream = pako.gzip(input, { level: 6 });
    // node:zlib only checks the stream is valid gzip; sizes never come from it.
    expect(gunzipSync(stream)).toEqual(Buffer.from(input));
    expect(measureGzipBytes(input)).toBe(stream.byteLength);
  });

  it('is what the production dist reader uses for every chunk', () => {
    const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-gzip-stable-'));
    try {
      mkdirSync(resolve(dist, 'assets'), { recursive: true });
      writeFileSync(
        resolve(dist, 'index.html'),
        '<!doctype html><head><script type="module" src="./assets/index-abc.js"></script></head>',
      );
      const files = {
        'index-abc.js': jsLikeText(20_000, 11),
        'feature-def.js': jsLikeText(70_000, 12),
        'vendor-ghi.js': jsLikeText(3_000, 13),
      };
      for (const [name, bytes] of Object.entries(files)) writeFileSync(resolve(dist, 'assets', name), bytes);
      const before = gzipMeasureStats.calls;
      const report = readBundleReport(dist);
      const calls = gzipMeasureStats.calls - before;
      expect(calls).toBeGreaterThanOrEqual(Object.keys(files).length);
      for (const name of Object.keys(files)) {
        expect(report.chunkGzipBytes[name]).toBe(measureGzipBytes(readFileSync(resolve(dist, 'assets', name))));
      }
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});
