import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  detectHeicEncoder,
  diffRgba,
  generateSyntheticRgba,
  medianMs,
  parseCliArgs,
  refuseBenchPath,
  runHeicDecodeTrial,
} from './heicDecodeTrial';

const repoRoot = resolve(import.meta.dirname, '../..');

describe('heicDecodeTrial harness', () => {
  it('refuses held-out and photo fixture paths', () => {
    for (const bad of [
      '/tmp/holdout/a.json',
      'foo/heldout/out.json',
      'tests/fixtures/photos/smb/a.heic',
      '/data/smb/item.wasm',
    ]) {
      expect(() => refuseBenchPath(bad)).toThrow(/Refusing/);
    }
    expect(refuseBenchPath('/tmp/bench/heic-report.json')).toBe('/tmp/bench/heic-report.json');
  });

  it('skips cleanly with a clear message when neither sips nor heif-enc is available', async () => {
    const result = await runHeicDecodeTrial({ detectEncoder: () => null });
    expect(result.status).toBe('skipped');
    if (result.status !== 'skipped') throw new Error('expected skipped');
    expect(result.reason).toContain('sips');
    expect(result.reason).toContain('heif-enc');
  });

  it('times Node and worker paths, verifies colr ICC parity, and checks candidate WASM pixel identity', async () => {
    const encoder = detectHeicEncoder();
    const outDir = mkdtempSync(join(tmpdir(), 'gimpshop-heic-trial-test-'));
    const outPath = join(outDir, 'trial.json');
    try {
      const wasmPath = resolve(repoRoot, 'node_modules/libheif-js/libheif-wasm/libheif.wasm');
      const result = await runHeicDecodeTrial({
        width: 64,
        height: 48,
        runs: 2,
        warmup: 0,
        candidateWasmPath: wasmPath,
        outPath,
        ...(encoder
          ? {}
          : {
              detectEncoder: () => ({ kind: 'heif-enc', bin: 'stub-heif-enc' }),
              runEncoder: (_enc, pngPath, heicPath) => {
                const fixtureName = pngPath.includes('p3') ? 'heic-display-p3.heic' : 'heic.heic';
                copyFileSync(resolve(repoRoot, 'tests/fixtures/formats', fixtureName), heicPath);
              },
            }),
      });
      expect(result.status).toBe('ok');
      if (result.status !== 'ok') throw new Error('expected ok');
      expect(result.dimensions).toEqual({ width: 64, height: 48 });
      expect(result.nodeDecodeHeic.untagged.runsMs).toHaveLength(2);
      expect(result.nodeDecodeHeic.displayP3.runsMs).toHaveLength(2);
      expect(result.workerOpenPath.untaggedMatchesNode).toBe(true);
      expect(result.colrProfileParity).toEqual({ untagged: true, displayP3: true });
      expect(result.files.displayP3IccBytes).toBeGreaterThan(128);
      expect(result.candidate).not.toBeNull();
      expect(result.candidate!.untagged.diff).toEqual({
        identical: true,
        maxChannelDiff: 0,
        differingPixels: 0,
        iccIdentical: true,
      });
      expect(result.candidate!.displayP3.diff).toEqual({
        identical: true,
        maxChannelDiff: 0,
        differingPixels: 0,
        iccIdentical: true,
      });
      expect(existsSync(outPath)).toBe(true);
      expect(JSON.parse(readFileSync(outPath, 'utf8')).status).toBe('ok');
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });

  it('reports pixel, length and ICC differences accurately', () => {
    const a = new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]);
    const b = new Uint8Array([10, 20, 30, 255, 40, 55, 60, 255]);
    const icc1 = new Uint8Array([1, 2, 3]);
    const icc2 = new Uint8Array([1, 2, 4]);
    expect(diffRgba(a, a, icc1, icc1)).toEqual({ identical: true, maxChannelDiff: 0, differingPixels: 0, iccIdentical: true });
    expect(diffRgba(a, b, icc1, icc1)).toEqual({ identical: false, maxChannelDiff: 5, differingPixels: 1, iccIdentical: true });
    expect(diffRgba(a, a, icc1, icc2)).toEqual({ identical: false, maxChannelDiff: 0, differingPixels: 0, iccIdentical: false });
    expect(diffRgba(a, new Uint8Array(4), null, null).identical).toBe(false);
  });

  it('computes medians, deterministic synthetic pixels, and parses CLI flags', () => {
    expect(medianMs([50, 10, 30, 40, 20])).toBe(30);
    expect(medianMs([10, 20, 30, 40])).toBe(25);
    expect(medianMs([])).toBe(0);
    expect(generateSyntheticRgba(16, 12, 7)).toEqual(generateSyntheticRgba(16, 12, 7));
    expect(parseCliArgs(['--width', '640', '--height', '480', '--runs', '5', '--warmup', '1'])).toEqual({
      width: 640,
      height: 480,
      runs: 5,
      warmup: 1,
      candidateWasmPath: undefined,
      outPath: undefined,
    });
    expect(() => parseCliArgs(['--bogus'])).toThrow(/Unknown flag/);
  });
});
