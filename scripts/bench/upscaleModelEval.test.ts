import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  bicubicUpscaleRgba,
  computeLaplacianSharpness,
  computePsnr,
  computeSobelSharpness,
  computeSsim,
  evaluatePrintGuards,
  generateSyntheticUpscaleSuite,
  refuseForbiddenEvalPath,
} from './upscaleModelEval';
import { loadLiteRtInNode, unloadLiteRtInNode } from '../marketplaceBatch/liteRtNode';

function findTorchPython(): string | null {
  const candidates = [process.env.SRVGG_PYTHON, 'python3'].filter((v): v is string => Boolean(v));
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['-c', 'import torch, numpy'], { stdio: 'ignore' });
      return bin;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

const TORCH_PYTHON = findTorchPython();

describe('upscaleModelEval synthetic suite, metrics, and guards', () => {
  it('generates all 5 required synthetic scenes with exact 4x HR/LR pairs', () => {
    const suite = generateSyntheticUpscaleSuite(128);
    expect(suite.map(s => s.id)).toEqual([
      'sharp-edges',
      'text-strokes',
      'fine-texture',
      'smooth-gradient',
      'printed-logo-backdrop',
    ]);
    for (const scene of suite) {
      expect(scene.hr).toMatchObject({ width: 128, height: 128 });
      expect(scene.lr).toMatchObject({ width: 32, height: 32 });
      expect(scene.hr.data.length).toBe(128 * 128 * 4);
      expect(scene.lr.data.length).toBe(32 * 32 * 4);
    }
    const logoScene = suite.find(s => s.id === 'printed-logo-backdrop')!;
    expect(logoScene.logoRect).toBeDefined();
  });

  it('computes PSNR, SSIM, Laplacian sharpness, and Sobel sharpness accurately', () => {
    const [edges, , , gradient] = generateSyntheticUpscaleSuite(128);
    expect(computePsnr(edges!.hr, edges!.hr)).toBe(99);
    expect(computeSsim(edges!.hr, edges!.hr)).toBeCloseTo(1, 5);

    const bicubic = bicubicUpscaleRgba(edges!.lr, { width: 128, height: 128 });
    const psnr = computePsnr(edges!.hr, bicubic);
    const ssim = computeSsim(edges!.hr, bicubic);
    expect(psnr).toBeGreaterThan(15);
    expect(psnr).toBeLessThan(50);
    expect(ssim).toBeGreaterThan(0.5);
    expect(ssim).toBeLessThan(1);

    // Sharp edges have much higher Laplacian & Sobel sharpness than smooth gradient
    expect(computeLaplacianSharpness(edges!.hr)).toBeGreaterThan(computeLaplacianSharpness(gradient!.hr) * 5);
    expect(computeSobelSharpness(edges!.hr)).toBeGreaterThan(computeSobelSharpness(gradient!.hr) * 3);
  });

  it('verifies existing print & hallucination guards pass clean upscale and gate hallucinated texture', () => {
    const logoScene = generateSyntheticUpscaleSuite(256).find(s => s.id === 'printed-logo-backdrop')!;
    const cleanUpscale = bicubicUpscaleRgba(logoScene.lr, { width: 256, height: 256 });
    const report = evaluatePrintGuards(logoScene, cleanUpscale);
    expect(report.cleanFidelityPassed).toBe(true);
    expect(report.cleanHallucinationFlagged).toBe(false);
    expect(report.cleanLandmarksCorrupted).toBe(0);
    expect(report.hallucinatedFidelityPassed).toBe(false);
    expect(report.hallucinatedHallucinationFlagged).toBe(true);
    expect(report.hallucinatedLandmarksCorrupted).toBeGreaterThan(0);
    expect(report.guardsGateHallucination).toBe(true);
  });

  it('refuses held-out and photo fixture paths', () => {
    expect(() => refuseForbiddenEvalPath('tests/fixtures/photos/smb/foo.jpg')).toThrow();
    expect(() => refuseForbiddenEvalPath('/tmp/heldout/model.tflite')).toThrow();
    expect(() => refuseForbiddenEvalPath('/tmp/hold-out/eval.json')).toThrow();
    expect(() => refuseForbiddenEvalPath('/tmp/synthetic/eval.json')).not.toThrow();
  });

  it.skipIf(!TORCH_PYTHON)('converts SRVGGNetCompact .pth to .tflite offline with exact LiteRT numerical parity vs PyTorch', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'srvgg-parity-'));
    try {
      const converter = resolve(process.cwd(), 'scripts/bench/convertSrvggToTflite.py');
      const pthPath = join(dir, 'synthetic_srvgg.pth');
      const tfliteFromSynth = join(dir, 'from_synth.tflite');
      const tfliteFromPth = join(dir, 'from_pth.tflite');
      const refJson = join(dir, 'ref.json');

      execFileSync(TORCH_PYTHON!, [
        converter,
        '--synthetic', 'random',
        '--num-feat', '16',
        '--num-conv', '4',
        '--tile-size', '16',
        '--save-pth', pthPath,
        '--out', tfliteFromSynth,
        '--emit-reference', refJson,
      ], { encoding: 'utf8' });

      const pthOut = JSON.parse(execFileSync(TORCH_PYTHON!, [
        converter,
        '--pth', pthPath,
        '--tile-size', '16',
        '--out', tfliteFromPth,
      ], { encoding: 'utf8' })) as { byteLength: number; sha256: string; paramCount: number };

      expect(pthOut.byteLength).toBeGreaterThan(60_000);
      expect(pthOut.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(pthOut.paramCount).toBe(16_768);

      const ref = JSON.parse(readFileSync(refJson, 'utf8')) as {
        tileSize: number;
        channels: number;
        inPath: string;
        outPath: string;
      };
      const inRaw = readFileSync(ref.inPath);
      const outRaw = readFileSync(ref.outPath);
      const inp = new Float32Array(inRaw.buffer, inRaw.byteOffset, inRaw.byteLength / 4);
      const expected = new Float32Array(outRaw.buffer, outRaw.byteOffset, outRaw.byteLength / 4);
      const tfliteBytes = new Uint8Array(readFileSync(tfliteFromPth));

      const litert = await loadLiteRtInNode({ threads: 1 });
      try {
        const model = await litert.loadAndCompile(tfliteBytes, { accelerator: 'wasm', cpuOptions: { numThreads: 1 } });
        const tensor = new litert.Tensor(inp, [1, ref.tileSize, ref.tileSize, ref.channels]);
        try {
          const outputs = await model.run(tensor);
          try {
            const actual = (await outputs[0]!.data()) as Float32Array;
            expect(actual.length).toBe(expected.length);
            let maxDiff = 0;
            for (let i = 0; i < expected.length; i += 1) {
              const d = Math.abs(actual[i]! - expected[i]!);
              if (d > maxDiff) maxDiff = d;
            }
            expect(maxDiff).toBeLessThan(1e-4);
          } finally {
            outputs.forEach(o => o.delete());
          }
        } finally {
          tensor.delete();
          model.delete();
        }
      } finally {
        await unloadLiteRtInNode();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
