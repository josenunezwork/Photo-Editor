import { describe, expect, it, vi } from 'vitest';
import { computeOutsideChangeReport, type RgbaImage, readImageRgba, writePngRgba } from './imageIo';
import { compareFollowupMeasures, scoreEvalMeasures, type EvalMeasure } from './measures';
import type { EvalTaskDefinition } from './types';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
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
import * as taskController from '@/automationRuntime/generalImage/generalImageTaskController';
import * as localUpscale from './localUpscale';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { GeneralImageTaskController, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { EvalBudgetTracker } from './budget';
import { runSingleTask } from './run';

const rgb = (value: number) => [value, value, value] as const;
const raster = (fn: (x: number, y: number) => readonly [number, number, number], width = 24, height = 24): RgbaImage => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set([...fn(x, y), 255], (y * width + x) * 4);
  }
  return { width, height, data };
};

const detail = { label: 'detail', x: 3, y: 3, width: 14, height: 14 };
const task: EvalTaskDefinition = {
  id: 'test', status: 'frontier', category: 'overlay-text', photoPaths: ['test.png'], prompt: 'Test the metrics.',
  approvedArea: 'engine-finds-it', evaluationTargetBoxes: [detail], cropBoxes: [detail], paidCallCap: 0, rubric: [],
};
const diff = (source: RgbaImage, result: RgbaImage) => computeOutsideChangeReport(source, result, {
  approvedBoxes: null, evaluationTargetBoxes: [detail], engineMaskAlpha8: null,
});
const calculate = (measure: EvalMeasure, source: RgbaImage, result: RgbaImage) =>
  scoreEvalMeasures({ ...task, measures: [measure] }, source, result, measure.kind === 'outside' ? diff(source, result) : null)[0]!;

describe('deterministic bench measures', () => {
  it('counts a single changed pixel outside the approved evaluation box and ignores changes inside', () => {
    const source = raster(() => rgb(240));
    const inside = raster((x, y) => rgb(x === 4 && y === 4 ? 100 : 240));
    const spilled = raster((x, y) => rgb((x === 4 && y === 4) || (x === 22 && y === 22) ? 100 : 240));
    const rule = { id: 'outside', kind: 'outside', full: 0, zero: 0.25 } as const;
    expect(calculate(rule, source, inside)).toMatchObject({ value: 0, score: 1 });
    expect(calculate(rule, source, spilled)).toMatchObject({ score: 0, details: { changed: 1, pixels: 380 } });
    expect(calculate(rule, source, raster(() => rgb(240), 25))).toMatchObject({ value: null, score: 0 });
  });

  it('detects residual overlay color and reports count independently of color outside its crop', () => {
    const clean = raster((x, y) => x === 23 && y === 23 ? [200, 70, 50] : rgb(180));
    const marked = raster((x, y) => x === 7 && y === 7 ? [194, 74, 54] : rgb(180));
    const rule = { id: 'red', kind: 'overlay', crop: detail.label, color: [200, 70, 50], tolerance: 10, full: 0, zero: 0.4 } as const;
    expect(calculate(rule, marked, clean)).toMatchObject({ value: 0, score: 1 });
    expect(calculate(rule, marked, marked)).toMatchObject({ score: 0, details: { count: 1, pixels: 196 } });
  });

  it('flags lost edge energy in the named native crop', () => {
    const sharp = raster(x => rgb(x < 10 ? 40 : 200));
    const soft = raster(x => rgb(Math.min(200, Math.max(40, (x - 10) * 16 + 120))));
    const rule = { id: 'edges', kind: 'edge', crop: detail.label, full: 5, zero: 50 } as const;
    expect(calculate(rule, sharp, sharp)).toMatchObject({ value: 0, score: 1, details: { ratio: 1 } });
    const blurred = calculate(rule, sharp, soft);
    expect(blurred.score).toBe(0);
    expect(blurred.details!.ratio).toBeLessThan(0.5);
  });

  it('distinguishes balanced margins from an off-center or clipped product', () => {
    const centered = raster((x, y) => rgb(x >= 2 && x < 22 && y >= 4 && y < 20 ? 110 : 255));
    const shifted = raster((x, y) => rgb(x >= 4 && x < 24 && y >= 4 && y < 20 ? 110 : 255));
    const rule = { id: 'padding', kind: 'margin', inset: 8, full: 1, zero: 10 } as const;
    expect(calculate(rule, centered, centered)).toMatchObject({ score: 1, details: { imbalance: 0 } });
    expect(calculate(rule, centered, shifted)).toMatchObject({ score: 0, details: { right: 0 } });
    expect(calculate(rule, centered, raster(() => rgb(255)))).toMatchObject({ score: 0, value: null });
  });

  it('flags an off-target color at the median using CIEDE2000', () => {
    const target = [40, 70, 115] as const;
    const navy = raster(() => target);
    const brick = raster(() => [170, 58, 33]);
    const rule = { id: 'paint', kind: 'color', crop: detail.label, target, full: 1, zero: 12 } as const;
    expect(calculate(rule, brick, navy)).toMatchObject({ value: 0, score: 1, details: { r: 40, g: 70, b: 115 } });
    const offTarget = calculate(rule, brick, brick);
    expect(offTarget.score).toBe(0);
    expect(offTarget.value).toBeGreaterThan(30);
  });

  it('detects the wrong output dimension even for otherwise identical images', () => {
    const source = raster(() => rgb(50));
    const short = raster(() => rgb(50), 24, 23);
    const rule = { id: 'size', kind: 'size', width: 24, height: 24, full: 0, zero: 1 } as const;
    expect(calculate(rule, source, source)).toMatchObject({ value: 0, score: 1, details: { width: 24, height: 24 } });
    expect(calculate(rule, source, short)).toMatchObject({ value: 1, score: 0, details: { width: 24, height: 23 } });
  });

  it('detects a dirty white border and underexposed midtones', () => {
    const rule = { id: 'white', kind: 'white', full: 0, zero: 10 } as const;
    const white = raster(() => rgb(255));
    const dirty = raster((x, y) => rgb(x === 0 || y === 0 ? 215 : 255));
    expect(calculate(rule, white, white)).toMatchObject({ value: 0, score: 1 });
    expect(calculate(rule, white, dirty).score).toBe(0);
    const tone = { id: 'tone', kind: 'tone', crop: detail.label, target: 130, full: 1, zero: 10 } as const;
    expect(calculate(tone, white, raster(() => rgb(130))).score).toBe(1);
    expect(calculate(tone, white, raster(() => rgb(119))).score).toBe(0);
  });

  it('requires measured improvement over the saved draft and refuses new collateral', () => {
    const nearMiss = raster((x, y) => rgb(x === 10 && y === 10 ? 211 : 255));
    const fixed = raster(() => rgb(255));
    const spill = raster((x, y) => rgb(x === 22 && y === 22 ? 211 : 255));
    const rules = [
      { id: 'white', kind: 'white', crop: detail.label, full: 0, zero: 2 },
      { id: 'outside', kind: 'outside', full: 0, zero: 0.2 },
    ] as const;
    const read = (output: RgbaImage) => scoreEvalMeasures({ ...task, measures: rules }, nearMiss, output, diff(nearMiss, output));
    const before = read(nearMiss);
    expect(compareFollowupMeasures('white', before, read(fixed))).toMatchObject({ improved: true, primaryImproved: true, preservationHeld: true });
    expect(compareFollowupMeasures('white', before, read(spill))).toMatchObject({ improved: false, primaryImproved: true, preservationHeld: false });
    expect(compareFollowupMeasures('white', before, before)).toMatchObject({ improved: false, primaryImproved: false });
  });
});

describe('rehearseStructuredRemoval', () => {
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
});

describe('layerProgramKeep', () => {
  it.each(['published', 'invalid'] as const)('requires the native Keep outcome before exporting a patch-only generative draft (%s)', async expected => {
    const out = await mkdtemp(join(tmpdir(), 'engine-eval-layer-keep-'));
    const createController = taskController.createGeneralImageTaskController;
    const keep = vi.fn<GeneralImageTaskController['keep']>();
    const create = vi.spyOn(taskController, 'createGeneralImageTaskController').mockImplementation((...args) => {
      const controller = createController(...args);
      keep.mockImplementation(expected === 'published' ? controller.keep : async () => ({ status: 'invalid' }));
      return { ...controller, keep };
    });
    try {
      const width = 768, height = 2240;
      const data = new Uint8Array(width * height * 4).fill(255);
      for (let index = 0; index < data.length; index += 4) data[index] = 36;
      await writePngRgba(join(out, 'source.png'), { width, height, data });
      const status = { ...candidateFixtureStatus, imageService: {
        provider: 'openai', model: 'gpt-image-2.6-sunburst', maxCostMicrosPerCall: 500_000, executionRevision: 'fixture-v1',
      } };
      const baseWorker: GeneralImageWorkerPort = {
        async status() { return status; },
        async propose(request) {
          if (request.layerProgram?.mode === 'review') {
            return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Color checked.' });
          }
          return generalImageTestTurn(request, {
            kind: 'layer-program-plan',
            intent: [{ id: 'intent', say: 'Make the background neutral gray.', layerId: 'gray' }],
            queries: [],
            pre: [{ id: 'gray', kind: 'patch', where: { part: 'whole-photo' },
              source: { generative: { prompt: 'Make the background neutral gray.', refs: [] } }, detail: 'none' }],
            reframe: null, post: [], summary: 'Make the background neutral gray.',
          });
        },
        experiment: vi.fn(),
        async imageEdit(request) {
          const data = decodeGeneralImagePixels(request.source)!;
          for (let index = 0; index < data.length; index += 4) {
            data[index] = 97; data[index + 1] = 97; data[index + 2] = 97;
          }
          return {
            pixels: encodeGeneralImagePixels(request.source.width, request.source.height, data)!,
            summary: 'Generated neutral gray.', measurements: {}, chargedMicros: 32_000, costStatus: 'actual',
          };
        },
        cancel: vi.fn(),
      };
      const retireTask = vi.fn(async () => {});
      const receipt = await runSingleTask({
        task: {
          id: 'native-keep', status: 'frontier', category: 'background', photoPaths: ['source.png'],
          // Request the image model explicitly so turn-1 generative admission stays aligned with local-first defaults.
          prompt: 'Use the image model to make the background neutral gray.', approvedArea: 'engine-finds-it', cropBoxes: [],
          rubric: [{ id: 'neutral', check: 'The background is gray.' }], paidCallCap: 1,
        },
        photoRoot: out, nearMissRoot: null, photoIndex: 0, runKey: 'native-keep', runTag: null,
        outRoot: out, baseWorker, status, deliveryGateReady: false, retireTask,
        budget: new EvalBudgetTracker({ budgetMicros: 500_000 }), dryRun: false, skipJudge: true, judgeProvider: 'agy-cli',
        imageCostMicros: 500_000, taskTimeoutSec: 30, plannerTurnTimeoutSec: null,
        modelServiceTier: null, budgetScope: null,
      });
      expect(receipt).toMatchObject({ settledImageMicros: 32_000, paidImageCalls: 1 });
      expect(receipt.workingHeight).toBeLessThan(height);
      expect(receipt.wholePhotoPauses).toHaveLength(1);
      expect(keep).toHaveBeenCalledTimes(1);
      expect(keep.mock.invocationCallOrder[0]!).toBeLessThan(retireTask.mock.invocationCallOrder[0]!);
      expect(receipt.layerProgramKeep).toBe(expected);
      if (expected === 'published') {
        expect(receipt).toMatchObject({ finalPhase: 'ready', terminalReason: 'accepted' });
        const result = await readImageRgba(join(out, receipt.resultFile!));
        expect([result.width, result.height]).toEqual([width, height]);
        expect(Array.from(result.data.subarray(0, 4))).toEqual([97, 97, 97, 255]);
      } else {
        expect(receipt).toMatchObject({
          finalPhase: 'failed', terminalReason: 'result-not-saved', deliveryBasis: null, resultFile: null,
          selectedCandidateId: expect.any(String),
        });
        expect(receipt.error).toContain('Keep');
        await expect(access(join(out, 'runs/native-keep/result.png'))).rejects.toMatchObject({ code: 'ENOENT' });
      }
    } finally {
      create.mockRestore();
      await rm(out, { recursive: true, force: true });
    }
  }, 30_000);

  it.each([
    { goal: 'Make it 2400 × 2000 on white.', width: 2400, height: 2000, operation: 'frame', route: 'device-framing', phase: 'ready' },
    { goal: 'Change the background to light gray.', width: 260, height: 180, operation: 'replace-background', route: 'device-background', phase: 'ready' },
    { goal: 'Upscale this photo to 520 × 360 and sharpen it.', width: 520, height: 360, operation: 'upscale', route: undefined, phase: 'partial' },
  ] as const)('saves the checked native $operation while the engine is $phase', async ({ goal, width, height, operation, route, phase }) => {
    const out = await mkdtemp(join(tmpdir(), 'engine-eval-local-keep-'));
    const sourceWidth = 260, sourceHeight = 180;
    const data = new Uint8Array(sourceWidth * sourceHeight * 4);
    for (let y = 0; y < sourceHeight; y++) {
      for (let x = 0; x < sourceWidth; x++) {
        const subject = x >= 50 && x < 125 && y >= 30 && y < 150;
        data.set(subject ? [40, 65, 110, 255] : [240, 240, 240, 255], (y * sourceWidth + x) * 4);
      }
    }
    const upscale = vi.spyOn(localUpscale, 'upscaleGeneralImageForEval').mockImplementation(async (_source, target) => {
      const doubled = new Uint8Array(target.width * target.height * 4);
      for (let y = 0; y < target.height; y++) {
        for (let x = 0; x < target.width; x++) {
          const index = (Math.floor(y / 2) * sourceWidth + Math.floor(x / 2)) * 4;
          doubled.set(data.subarray(index, index + 4), (y * target.width + x) * 4);
        }
      }
      return encodeGeneralImagePixels(target.width, target.height, doubled)!;
    });
    try {
      await writePngRgba(join(out, 'source.png'), { width: sourceWidth, height: sourceHeight, data });
      const status = { ...candidateFixtureStatus, imageService: null };
      const baseWorker: GeneralImageWorkerPort = {
        async status() { return status; },
        propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(),
      };
      const receipt = await runSingleTask({
        task: {
          id: 'local-keep', status: 'frontier', category: operation === 'upscale' ? 'upscale'
            : operation === 'frame' ? 'framing' : 'background',
          photoPaths: ['source.png'], prompt: goal, approvedArea: 'engine-finds-it', cropBoxes: [],
          rubric: [{ id: 'edit', check: goal }], paidCallCap: 1,
        },
        photoRoot: out, nearMissRoot: null, photoIndex: 0, runKey: 'local-keep', runTag: null,
        outRoot: out, baseWorker, status, deliveryGateReady: false,
        budget: new EvalBudgetTracker({ budgetMicros: 0 }), dryRun: false, skipJudge: true, judgeProvider: 'agy-cli',
        imageCostMicros: 500_000, taskTimeoutSec: 30, plannerTurnTimeoutSec: null,
        modelServiceTier: null, budgetScope: null,
      });
      expect(receipt).toMatchObject({
        finalPhase: phase, layerProgramKeep: 'published', selectedCandidateId: expect.any(String),
        operationRoute: { route: 'device', operations: [operation] }, modelCalls: 0, paidImageCalls: 0,
        resultWidth: width, resultHeight: height,
      });
      const selected = receipt.candidates.find(candidate => candidate.id === receipt.selectedCandidateId)!;
      expect(selected.measuredRoute).toBe(route);
      const result = await readImageRgba(join(out, receipt.resultFile!));
      expect([result.width, result.height]).toEqual([width, height]);
      if (operation === 'frame') expect(selected.width).toBeLessThan(width);
      if (operation === 'replace-background') {
        const productPixelIndex = (90 * width + 90) * 4;
        expect(result.data.subarray(productPixelIndex, productPixelIndex + 4))
          .toEqual(data.subarray(productPixelIndex, productPixelIndex + 4));
        expect(result.data[0]).not.toBe(data[0]);
      }
      expect(baseWorker.propose).not.toHaveBeenCalled();
      expect(baseWorker.imageEdit).not.toHaveBeenCalled();
    } finally {
      upscale.mockRestore();
      await rm(out, { recursive: true, force: true });
    }
  }, 30_000);
});
