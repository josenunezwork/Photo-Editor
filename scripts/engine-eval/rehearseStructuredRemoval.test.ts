import { describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel, type SceneRawSegmentMask } from '@/lib/automation/generalImage/sceneModel';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { GENERAL_IMAGE_DOCKER_LIMITS } from '../generalImageWorker/dockerRunner';
import {
  ASK_TIER_DOCKER_MEMORY,
  groundRehearsalMark,
  identityWorkerReplyKey,
  landingUsesRemovalWorker,
  rehearsalDockerMemory,
  rehearsalWorkingRaster,
  replayRehearsalCandidate,
} from './rehearseStructuredRemoval';

it('bounds sandbox work on the working grid and always exercises the sandbox on the native probe', () => {
  expect(landingUsesRemovalWorker({ width: 128, height: 128 }, false)).toBe(true);
  expect(landingUsesRemovalWorker({ width: 129, height: 128 }, false)).toBe(false);
  expect(landingUsesRemovalWorker({ width: 1024, height: 1024 }, true)).toBe(true);
});

it('only reuses a landing worker reply with the same image, packed program and request bytes', () => {
  const image = 'sha256:worker';
  const packed = JSON.stringify({ program: 'return clean', assets: [{ rgba: 'AA==' }] });
  const key = identityWorkerReplyKey(image, packed);
  expect(identityWorkerReplyKey(image, packed)).toBe(key);
  expect(identityWorkerReplyKey('sha256:other-worker', packed)).not.toBe(key);
  expect(identityWorkerReplyKey(image, packed.replace('return clean', 'return changed'))).not.toBe(key);
  expect(identityWorkerReplyKey(image, packed.replace('AA==', 'AQ=='))).not.toBe(key);
});

it('prepares the native probe with the editor’s linear-light downsample', () => {
  const width = 2048, height = 8;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const value = i % 2 === 0 ? 255 : 0;
    data.set([value, value, value, 255], i * 4);
  }
  expect(rehearsalWorkingRaster({ width, height, data }, true).data[0])
    .toBe(downsampleWholePhotoRgba(data, width, height, 1024, 4)[0]);
});

it('measures native replay support without admitting the entire edge band or projected preview edge', () => {
  const width = 256, height = 256;
  const rgba = (w: number, h: number, value: number): Raster => {
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < data.length; i += 4) data.set([value, value, value, 255], i);
    return { width: w, height: h, data };
  };
  const working = rgba(width, height, 220);
  const native = rgba(width * 4, height * 4, 220);
  const patch = rgba(width, height, 245);
  const rect = (left: number, top: number, extent: number) =>
    Uint8Array.from({ length: width * height }, (_, i) => {
      const x = i % width, y = Math.floor(i / width);
      return x >= left && x < left + extent && y >= top && y < top + extent ? 255 : 0;
    });
  const alpha = rect(86, 86, 42);
  const band = rect(82, 82, 50).map((value, i) => alpha[i] ? 0 : value);
  const preview = rect(85, 85, 44);
  const roi = { x: 0, y: 0, width, height };
  const matte: ResolvedMatte = { roi, alpha, band, edge: 'open', reliable: true };
  const nativeReplay = { kind: 'edge', treatment: 'repair', matte: { alpha, band, edge: 'open' }, patch } as const;
  const measured = replayRehearsalCandidate({
    alpha: preview, nativeReplay, crop: { ...patch, roi },
    proposal: { id: 'remove', label: 'A', source: { fill: 'match-ring' }, detail: 'preserve-hf',
      sourceKind: 'fill:match-ring', rationale: 'Surround match.' },
  }, matte, working, native);
  const result = applyRetainedMaskedPatch(native, { sourceSize: working, roi, patch, mask: preview,
    band, detail: 'preserve-hf', nativeReplay, featherPx: 0 });
  const written = result.data.filter((value, i) => i % 4 === 0 && value !== native.data[i]).length;
  expect(measured.result.data).toEqual(result.data);
  if (measured.admitted) {
    expect(measured.admitted.filter(Boolean)).toHaveLength(written);
  } else {
    expect(measured.envelope!.filter(Boolean).length).toBeGreaterThan(written);
    expect(result.data.some((value, i) => value !== native.data[i] && !measured.envelope![i >>> 2])).toBe(false);
  }
});

it('passes the resolved write scope to the native solver replay', () => {
  const raster = (width: number, height: number, value: number): Raster => ({
    width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : value),
  });
  const working = raster(6, 6, 80);
  const native = raster(12, 12, 80);
  const patch = raster(6, 6, 160);
  const roi = { x: 0, y: 0, width: 6, height: 6 };
  const alpha = new Uint8Array(36).fill(255);
  const matte: ResolvedMatte = {
    roi, alpha, band: new Uint8Array(36), reliable: true,
    writeScope: (grid, area) => Uint8Array.from({ length: area.width * area.height }, (_, i) =>
      area.x + i % area.width >= (grid === 'working' ? 3 : 6) ? 255 : 0),
  };
  const { result, admitted, envelope } = replayRehearsalCandidate({
    alpha, crop: { ...patch, roi },
    proposal: { id: 'remove', label: 'A', source: { fill: 'match-ring' }, detail: 'none',
      sourceKind: 'fill:match-ring', rationale: 'Surround match.' },
  }, matte, working, native);
  expect(result.data[5 * 4]).toBe(80);
  expect(result.data[6 * 4]).toBe(160);
  const writable = admitted ?? envelope;
  expect(writable?.[5]).toBe(0);
  expect(writable?.[6]).toBe(255);
});

it('defaults physics-v2 rehearsal Docker memory to the Ask tier derived from GENERAL_IMAGE_DOCKER_LIMITS while preserving --memory override', () => {
  expect(ASK_TIER_DOCKER_MEMORY).toBe(`${Math.round(GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes / (1024 * 1024))}m`);
  expect(ASK_TIER_DOCKER_MEMORY).toBe('512m');
  expect(rehearsalDockerMemory(undefined)).toBe('512m');
  expect(rehearsalDockerMemory('1024m')).toBe('1024m');
});

describe('grounding the planted mark with the live removal context', () => {
  // Letters plus their offset cast; SAM's box prompt offers a weak letters-only mask and a 0.8 letters+cast mask.
  // Only a removal takes the 0.8-floor mask when its extra area reads as the cast (castChoice), so the context decides.
  const width = 160, height = 120;
  const blank = () => new Uint8Array(width * height);
  const fill = (alpha: Uint8Array, x: number, y: number, w: number, h: number) => {
    for (let yy = y; yy < y + h; yy++) alpha.fill(255, yy * width + x, yy * width + x + w);
    return alpha;
  };
  const letters = blank();
  for (const x of [40, 60, 80]) {
    fill(letters, x, 40, 16, 20);
    fill(blank(), x + 5, 46, 6, 8).forEach((value, i) => { if (value) letters[i] = 0; });
  }
  const cast = blank();
  for (let y = 10; y < height; y++) for (let x = 8; x < width; x++) {
    if (letters[(y - 10) * width + x - 8] && !letters[y * width + x]) cast[y * width + x] = 255;
  }
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data.set([...(letters[i] ? [205, 30, 35] : cast[i] ? [120, 114, 102] : [200, 190, 170]), 255], i * 4);
  }
  const mask = (alpha: Uint8Array, score: number): SceneRawSegmentMask => ({ alpha, width, height, score, scoreKind: 'predicted-iou' });
  const near = { left: 2500, top: 3333, right: 6000, bottom: 5000 };
  const castCoverage = async (options?: { legacyNoRemovalContext: true }) => {
    let boxCalls = 0;
    const scene = buildTier0SceneModel({
      pixels: encodeGeneralImagePixels(width, height, data)!, nativeSize: { width, height }, documentRevision: 'ground-context',
      tools: {
        segmentText: async () => [],
        segmentBox: async () => {
          boxCalls++;
          return [mask(letters, 0.78), mask(Uint8Array.from(letters, (v, i) => (v || cast[i] ? 255 : 0)), 0.8)];
        },
      },
    })!;
    const grounded = await groundRehearsalMark(scene, { kind: 'find', noun: 'red overlay text', count: 'all', near }, near, options);
    expect(grounded.status).toBe('resolved');
    const alpha = scene.getPart('planted-mark')!.mask.resolveWorkingMask();
    let inside = 0, total = 0;
    for (let i = 0; i < cast.length; i++) if (cast[i]) { total++; if (alpha[i]! >= 128) inside++; }
    return { cast: inside / total, boxCalls };
  };

  it('runs the removal-only cast choice by default and not under the legacy switch', async () => {
    const live = await castCoverage();
    const legacy = await castCoverage({ legacyNoRemovalContext: true });
    expect(live.boxCalls).toBeGreaterThan(0);
    expect(legacy.boxCalls).toBeGreaterThan(0);
    expect(legacy.cast, 'no context keeps the weak letters-only mask').toBe(0);
    expect(live.cast, 'the live removal context takes the letters+cast mask').toBe(1);
  });
});
