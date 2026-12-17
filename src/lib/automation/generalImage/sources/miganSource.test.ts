import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { PixelRect, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import {
  isLocalLearnedInpaintEnabled,
  LOCAL_LEARNED_INPAINT_STORAGE_KEY,
  readLocalLearnedInpaintPreference,
  useLocalInpaintPreference,
} from '@/lib/shell/localInpaintPreference';
import type { LiteRtModule } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';
import {
  MIGAN_MODEL,
  MiganLiteRtRuntime,
  type MiganModelDescriptor,
} from '@/ui/canvas/segmentation-lazy/miganRuntime';
import {
  evaluateMiganPrintGuards,
  executeOfferedMiganDraft,
  isMiganDraftSourceOffered,
  runMiganDraftSource,
  type MiganInpaintPort,
} from './miganSource';
import { SourceUnavailableError } from './types';

function makeFlatSceneWithHole(width = 64, height = 64, bg: readonly [number, number, number] = [210, 210, 210]) {
  const data = new Uint8Array(width * height * 4);
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const inHole = x >= 20 && x < 44 && y >= 20 && y < 44;
      alpha[i] = inHole ? 255 : 0;
      const o = i * 4;
      data[o] = inHole ? 225 : bg[0];
      data[o + 1] = inHole ? 30 : bg[1];
      data[o + 2] = inHole ? 60 : bg[2];
      data[o + 3] = 255;
    }
  }
  const roi: PixelRect = { x: 0, y: 0, width, height };
  const crop: RgbCrop = { width, height, roi, data };
  const ring = computeRing(alpha, width, height, DEFAULT_MATTE_BAND_PX);
  return { crop, alpha, ring };
}

afterEach(() => {
  useLocalInpaintPreference.setState({ enabled: false });
  vi.restoreAllMocks();
});

describe('localInpaintPreference setting (defaults off)', () => {
  it('defaults off when storage is missing, malformed, or throws', () => {
    expect(isLocalLearnedInpaintEnabled()).toBe(false);
    expect(readLocalLearnedInpaintPreference(null)).toBe(false);
    expect(readLocalLearnedInpaintPreference({ getItem: () => null })).toBe(false);
    expect(readLocalLearnedInpaintPreference({ getItem: () => 'false' })).toBe(false);
    expect(readLocalLearnedInpaintPreference({ getItem: () => '1' })).toBe(false);
    expect(readLocalLearnedInpaintPreference({ getItem: () => { throw new Error('denied'); } })).toBe(false);
    expect(readLocalLearnedInpaintPreference({ getItem: key => (key === LOCAL_LEARNED_INPAINT_STORAGE_KEY ? 'true' : null) }))
      .toBe(true);
  });

  it('only offers MI-GAN draft source when the setting is turned on', () => {
    expect(isMiganDraftSourceOffered()).toBe(false);
    useLocalInpaintPreference.getState().setEnabled(true);
    expect(isMiganDraftSourceOffered()).toBe(true);
    useLocalInpaintPreference.getState().setEnabled(false);
    expect(isMiganDraftSourceOffered()).toBe(false);
  });
});

describe('miganSource setting-off guard (zero model code loaded)', () => {
  it('contains zero static or dynamic imports of miganRuntime, migan.worker, or @litertjs/core', async () => {
    const sourceText = await readFile(resolve(import.meta.dirname, 'miganSource.ts'), 'utf8');
    expect(sourceText).not.toMatch(/from\s+['"][^'"]*miganRuntime/);
    expect(sourceText).not.toMatch(/import\(\s*['"][^'"]*miganRuntime/);
    expect(sourceText).not.toMatch(/migan\.worker/);
    expect(sourceText).not.toMatch(/@litertjs\/core/);
  });

  it('never calls loadRuntime and falls back to classical fill when the setting is off', async () => {
    const { crop, alpha, ring } = makeFlatSceneWithHole();
    const loadRuntime = vi.fn(async (): Promise<MiganInpaintPort> => {
      throw new Error('Model loader must never be invoked when setting is off');
    });

    const result = await runMiganDraftSource(crop, alpha, ring, {}, { loadRuntime });
    expect(loadRuntime).not.toHaveBeenCalled();
    expect(result.usedModel).toBe(false);
    expect(result.fallbackReason).toBe('setting-off');
    // Classical fill recovered the flat [210, 210, 210] surround inside the hole.
    const center = (32 * 64 + 32) * 4;
    expect(Math.abs(result.crop.data[center]! - 210)).toBeLessThanOrEqual(4);
    expect(Math.abs(result.crop.data[center + 1]! - 210)).toBeLessThanOrEqual(4);
    expect(Math.abs(result.crop.data[center + 2]! - 210)).toBeLessThanOrEqual(4);

    // Direct strict entry point refuses without calling loadRuntime.
    await expect(executeOfferedMiganDraft(crop, alpha, ring, {}, { loadRuntime }))
      .rejects.toThrow(SourceUnavailableError);
    expect(loadRuntime).not.toHaveBeenCalled();
  });
});

describe('miganSource hash-mismatch, unpinned, and WebGPU-missing fallbacks', () => {
  it('falls back to classical fill when real MiganLiteRtRuntime hits a SHA-256 hash mismatch', async () => {
    useLocalInpaintPreference.getState().setEnabled(true);
    const { crop, alpha, ring } = makeFlatSceneWithHole();

    const expectedBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const tamperedBytes = new Uint8Array([9, 2, 3, 4, 5, 6, 7, 8]);
    const model: MiganModelDescriptor = {
      id: 'migan-hash-test',
      fileName: 'migan-512.tflite',
      url: 'https://huggingface.co/Picsart-AI-Research/MI-GAN/resolve/deadbeef/migan-512.tflite',
      byteLength: expectedBytes.byteLength,
      sha256: await sha256Bytes(expectedBytes),
      licence: 'MIT',
      size: 8,
      layout: 'nhwc',
    };
    const fakeLiteRt = {
      loadLiteRt: vi.fn(async () => undefined),
      isWebGPUSupported: vi.fn(() => true),
      loadAndCompile: vi.fn(),
    } as unknown as LiteRtModule;
    const runtime = new MiganLiteRtRuntime({
      model,
      wasmUrl: 'http://localhost/litert-wasm/',
      fetch: (async () => new Response(tamperedBytes)) as unknown as typeof fetch,
      caches: null,
      loadModule: async () => fakeLiteRt,
    });

    const result = await runMiganDraftSource(crop, alpha, ring, {}, {
      loadRuntime: async () => runtime,
    });
    expect(result.usedModel).toBe(false);
    expect(result.fallbackReason).toBe('hash-mismatch');
    // LiteRT must never be compiled on tampered weights.
    expect(fakeLiteRt.loadAndCompile).not.toHaveBeenCalled();
    // Classical fill filled the hole cleanly to ~210.
    const center = (32 * 64 + 32) * 4;
    expect(Math.abs(result.crop.data[center]! - 210)).toBeLessThanOrEqual(4);
    runtime.dispose();
  });

  it('falls back to classical fill when the default model is unpinned (zero fetches)', async () => {
    useLocalInpaintPreference.getState().setEnabled(true);
    const { crop, alpha, ring } = makeFlatSceneWithHole();
    const fetchSpy = vi.fn();
    const runtime = new MiganLiteRtRuntime({
      model: MIGAN_MODEL,
      fetch: fetchSpy as unknown as typeof fetch,
      caches: null,
    });

    const result = await runMiganDraftSource(crop, alpha, ring, {}, {
      loadRuntime: async () => runtime,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.usedModel).toBe(false);
    expect(result.fallbackReason).toBe('model-unpinned');
    runtime.dispose();
  });

  it('falls back to classical fill when WebGPU is missing', async () => {
    useLocalInpaintPreference.getState().setEnabled(true);
    const { crop, alpha, ring } = makeFlatSceneWithHole();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const model: MiganModelDescriptor = {
      id: 'migan-nowebgpu-test',
      fileName: 'migan-512.tflite',
      url: 'https://huggingface.co/Picsart-AI-Research/MI-GAN/resolve/deadbeef/migan-512.tflite',
      byteLength: bytes.byteLength,
      sha256: await sha256Bytes(bytes),
      licence: 'MIT',
      size: 8,
      layout: 'nhwc',
    };
    const fakeLiteRt = {
      loadLiteRt: vi.fn(async () => undefined),
      isWebGPUSupported: vi.fn(() => false),
      loadAndCompile: vi.fn(),
    } as unknown as LiteRtModule;
    const runtime = new MiganLiteRtRuntime({
      model,
      wasmUrl: 'http://localhost/litert-wasm/',
      loadModelBytes: async () => bytes,
      loadModule: async () => fakeLiteRt,
    });

    const result = await runMiganDraftSource(crop, alpha, ring, {}, {
      loadRuntime: async () => runtime,
    });
    expect(result.usedModel).toBe(false);
    expect(result.fallbackReason).toBe('webgpu-unavailable');
    expect(fakeLiteRt.loadAndCompile).not.toHaveBeenCalled();
    runtime.dispose();
  });
});

describe('miganSource print, landmark, hallucination, and matte-lock guards', () => {
  it('accepts a clean MI-GAN fill when setting is on and guards pass, locking outside pixels byte-exact', async () => {
    useLocalInpaintPreference.getState().setEnabled(true);
    const { crop, alpha, ring } = makeFlatSceneWithHole();

    const runtime: MiganInpaintPort = {
      inpaint: async input => {
        // Hostilely write 0 outside the hole, clean [212, 210, 208] inside: matte lock must keep outside byte-exact.
        const out = new Uint8Array(input.data.length);
        for (let i = 0; i < input.width * input.height; i += 1) {
          const o = i * 4;
          out[o] = alpha[i]! ? 212 : 0;
          out[o + 1] = alpha[i]! ? 210 : 0;
          out[o + 2] = alpha[i]! ? 208 : 0;
          out[o + 3] = 255;
        }
        return { ...input, data: out };
      },
    };

    const result = await runMiganDraftSource(crop, alpha, ring, {}, { loadRuntime: async () => runtime });
    expect(result.usedModel).toBe(true);
    expect(result.fallbackReason).toBeNull();
    expect(result.guard?.accepted).toBe(true);
    expect(result.guard?.outsideViolatedPixels).toBe(0);
    // Inside pixel matches MI-GAN output [212, 210, 208].
    const center = (32 * 64 + 32) * 4;
    expect([result.crop.data[center], result.crop.data[center + 1], result.crop.data[center + 2]]).toEqual([212, 210, 208]);
    // Outside pixel is byte-identical to original [210, 210, 210].
    expect([result.crop.data[0], result.crop.data[1], result.crop.data[2]]).toEqual([210, 210, 210]);
  });

  it('rejects a MI-GAN draft that rewrites untargeted product print (protectedPrintMask) and falls back', async () => {
    useLocalInpaintPreference.getState().setEnabled(true);
    const { crop, alpha, ring } = makeFlatSceneWithHole();
    const protectedPrintMask = new Uint8Array(crop.width * crop.height);
    // Mark a 5x5 native print patch inside the matte as untargeted protected print.
    for (let y = 24; y < 29; y += 1) {
      for (let x = 24; x < 29; x += 1) {
        const i = y * crop.width + x;
        protectedPrintMask[i] = 255;
        crop.data[i * 4] = 25;
        crop.data[i * 4 + 1] = 25;
        crop.data[i * 4 + 2] = 25;
      }
    }

    const runtime: MiganInpaintPort = {
      inpaint: async input => {
        // MI-GAN erases the untargeted black print to flat [210, 210, 210].
        const out = input.data.slice();
        for (let i = 0; i < alpha.length; i += 1) {
          if (!alpha[i]) continue;
          const o = i * 4;
          out[o] = 210; out[o + 1] = 210; out[o + 2] = 210;
        }
        return { ...input, data: out };
      },
    };

    const result = await runMiganDraftSource(crop, alpha, ring, {}, {
      loadRuntime: async () => runtime,
      protectedPrintMask,
    });
    expect(result.usedModel).toBe(false);
    expect(result.fallbackReason).toBe('print-guard-rejected');
    expect(result.guard?.reason).toBe('untargeted-print-rewritten');
    expect(result.guard?.protectedPrintChangedPixels).toBeGreaterThan(8);
  });

  it('rejects a MI-GAN draft that corrupts a product print landmark box and falls back', async () => {
    useLocalInpaintPreference.getState().setEnabled(true);
    const { crop, alpha, ring } = makeFlatSceneWithHole();
    // Draw a crisp dark checkerboard print landmark overlapping the hole at (22..34, 22..34).
    const landmark: PixelRect = { x: 22, y: 22, width: 12, height: 12 };
    for (let y = landmark.y; y < landmark.y + landmark.height; y += 1) {
      for (let x = landmark.x; x < landmark.x + landmark.width; x += 1) {
        const o = (y * crop.width + x) * 4;
        const dark = ((x + y) & 1) === 0;
        const v = dark ? 20 : 210;
        crop.data[o] = v; crop.data[o + 1] = v; crop.data[o + 2] = v;
      }
    }

    const runtime: MiganInpaintPort = {
      inpaint: async input => {
        // MI-GAN smears the landmark flat to 210.
        const out = input.data.slice();
        for (let i = 0; i < alpha.length; i += 1) {
          if (!alpha[i]) continue;
          const o = i * 4;
          out[o] = 210; out[o + 1] = 210; out[o + 2] = 210;
        }
        return { ...input, data: out };
      },
    };

    const result = await runMiganDraftSource(crop, alpha, ring, {}, {
      loadRuntime: async () => runtime,
      landmarks: [landmark],
    });
    expect(result.usedModel).toBe(false);
    expect(result.fallbackReason).toBe('print-guard-rejected');
    expect(result.guard?.reason).toBe('landmark-corrupted');
    expect(result.guard?.landmarksCorrupted).toBe(1);
  });

  it('rejects a MI-GAN draft that hallucinates high-contrast strokes on a flat surround', async () => {
    useLocalInpaintPreference.getState().setEnabled(true);
    const { crop, alpha, ring } = makeFlatSceneWithHole(80, 80);

    const runtime: MiganInpaintPort = {
      inpaint: async input => {
        const out = input.data.slice();
        for (let i = 0; i < alpha.length; i += 1) {
          if (!alpha[i]) continue;
          const o = i * 4;
          out[o] = 210; out[o + 1] = 210; out[o + 2] = 210;
        }
        // Hallucinate a row of 4 dark letter-like strokes inside the clean flat hole.
        for (let k = 0; k < 4; k += 1) {
          const sx = 23 + k * 5;
          for (let y = 28; y < 38; y += 1) {
            for (let x = sx; x < sx + 3; x += 1) {
              const o = (y * input.width + x) * 4;
              out[o] = 15; out[o + 1] = 15; out[o + 2] = 15;
            }
          }
        }
        return { ...input, data: out };
      },
    };

    const result = await runMiganDraftSource(crop, alpha, ring, {}, { loadRuntime: async () => runtime });
    expect(result.usedModel).toBe(false);
    expect(result.fallbackReason).toBe('print-guard-rejected');
    expect(result.guard?.reason).toBe('hallucination-flagged');
  });

  it('detects outside-matte violations directly in evaluateMiganPrintGuards', () => {
    const { crop, alpha, ring } = makeFlatSceneWithHole();
    const mutated: RgbCrop = { ...crop, data: crop.data.slice() };
    mutated.data[0] = 0; // Pixel (0, 0) is outside alpha.
    const decision = evaluateMiganPrintGuards({ before: crop, candidate: mutated, alpha, ring });
    expect(decision.accepted).toBe(false);
    expect(decision.reason).toBe('outside-matte-violation');
    expect(decision.outsideViolatedPixels).toBe(1);
  });

  it('rejects a MI-GAN draft that leaves a coherent mark contour intact inside markCore', async () => {
    useLocalInpaintPreference.getState().setEnabled(true);
    const { crop, alpha, ring } = makeFlatSceneWithHole();
    // Mark core matches the planted red mark inside the hole.
    const markCore = alpha.slice();

    const runtime: MiganInpaintPort = {
      inpaint: async input => {
        // MI-GAN barely shifts the red mark by 16 levels so the sharp mark silhouette still dominates.
        const out = input.data.slice();
        for (let i = 0; i < alpha.length; i += 1) {
          if (!alpha[i]) continue;
          const o = i * 4;
          out[o] = 205; out[o + 1] = 46; out[o + 2] = 76;
        }
        return { ...input, data: out };
      },
    };

    const result = await runMiganDraftSource(crop, alpha, ring, {}, {
      loadRuntime: async () => runtime,
      markCore,
    });
    expect(result.usedModel).toBe(false);
    expect(result.fallbackReason).toBe('print-guard-rejected');
    expect(result.guard?.reason).toBe('retained-mark-contour');
    expect(result.guard?.retainedContour).toBeGreaterThan(0.28);
  });
});
