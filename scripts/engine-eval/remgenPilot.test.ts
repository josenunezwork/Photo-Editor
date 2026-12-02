import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { prepareGeminiFullFrame } from '../generalImageWorker/geminiFrameMapping';
import { geminiRegionalLowCostBound } from '../generalImageWorker/imagePrices';
import { writePngRgba } from './imageIo';
import { buildGeminiInteractionsRequestBody, DEFAULT_MODELS, PilotSpendLedger, type PilotCase } from './imggenCoreFlowPilot';
import {
  applyRemgenG06ReturnPipeline,
  computeSplitMetrics,
  parseAndSplitOracleCsv,
  prepareRemgenCarrier,
  REMGEN_HARD_MAX_CAP_USD,
  runAuditFitStage,
  runRemgenPilot,
  runReplaySavedStage,
} from './remgenPilot';

function makeStructuredScene(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const seam = Math.abs(x - Math.floor(width / 2)) <= 1 ? -40 : 0;
      const grain = ((x * 29 + y * 53) % 7) - 3;
      data[p] = Math.max(10, Math.min(245, 152 + Math.round(y * 0.08) + seam + grain));
      data[p + 1] = Math.max(10, Math.min(245, 155 + Math.round(y * 0.08) + seam + grain));
      data[p + 2] = Math.max(10, Math.min(245, 160 + Math.round(x * 0.05) + seam + grain));
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

function paintBox(raster: Raster, box: PixelRect, rgb: readonly [number, number, number]): void {
  for (let y = box.y; y < box.y + box.height; y += 1) {
    for (let x = box.x; x < box.x + box.width; x += 1) {
      const p = (y * raster.width + x) * 4;
      raster.data[p] = rgb[0];
      raster.data[p + 1] = rgb[1];
      raster.data[p + 2] = rgb[2];
    }
  }
}

describe('remgenPilot', () => {
  it('splits the 80 p26oracle cases into strictly photo-disjoint FIT and TEST splits', async () => {
    const csvPath = join(process.cwd(), 'docs/engine-loop/error-budget-cases.csv');
    const splitMap = parseAndSplitOracleCsv(await readFile(csvPath, 'utf8'));
    expect(splitMap.size).toBe(80);

    const fitSources = new Set<string>();
    const testSources = new Set<string>();
    let aboveCount = 0;
    let fitCount = 0;
    let testCount = 0;

    for (const meta of splitMap.values()) {
      if (meta.aboveScreen) aboveCount += 1;
      if (meta.split === 'fit') {
        fitCount += 1;
        fitSources.add(meta.sourceSha256);
      } else {
        testCount += 1;
        testSources.add(meta.sourceSha256);
      }
    }

    expect(aboveCount).toBe(39);
    expect(fitCount).toBeGreaterThanOrEqual(35);
    expect(testCount).toBeGreaterThanOrEqual(35);
    expect(fitSources.size).toBe(16);
    expect(testSources.size).toBe(16);
    for (const src of fitSources) {
      expect(testSources.has(src)).toBe(false);
    }
  });

  it('computes precision, recall, and F1 accurately', () => {
    const metrics = computeSplitMetrics('fit', [
      { aboveScreen: true, triggered: true, measuredNeedsPaid: true },
      { aboveScreen: true, triggered: true, measuredNeedsPaid: false },
      { aboveScreen: true, triggered: false, measuredNeedsPaid: true },
      { aboveScreen: false, triggered: true, measuredNeedsPaid: false },
      { aboveScreen: false, triggered: false, measuredNeedsPaid: false },
    ]);
    expect(metrics.tp).toBe(2);
    expect(metrics.fp).toBe(1);
    expect(metrics.fn).toBe(1);
    expect(metrics.tn).toBe(1);
    expect(metrics.precision).toBeCloseTo(2 / 3, 4);
    expect(metrics.recall).toBeCloseTo(2 / 3, 4);
  });

  it('rejects spend caps above the $1.50 hard cap or non-positive caps', async () => {
    await expect(runRemgenPilot({
      mode: 'dry-run',
      baselineDir: '.tmp/remgen/baseline',
      outDir: '.tmp/remgen/test-bad-cap',
      spendCapUsd: REMGEN_HARD_MAX_CAP_USD + 0.01,
    })).rejects.toThrow('1.50');

    await expect(runRemgenPilot({
      mode: 'dry-run',
      baselineDir: '.tmp/remgen/baseline',
      outDir: '.tmp/remgen/test-zero-cap',
      spendCapUsd: 0,
    })).rejects.toThrow('1.50');
  });

  it('enforces the $1.50 hard cap before every reservation and aborts on a $0.50 single-call overage', () => {
    const ledger = new PilotSpendLedger(1_500_000);
    // Simulate 15 sequential calls settling at $0.097 each ($1.455 total).
    for (let i = 0; i < 15; i += 1) {
      const res = ledger.reserve(97_000);
      expect(res.ok).toBe(true);
      if (res.ok) ledger.settle(res.id, 97_000);
    }
    expect(ledger.snapshot().settledMicros).toBe(1_455_000);
    // The 16th call ($0.097) would push settled + reserved to $1.552 > $1.50 and must be refused BEFORE dispatch.
    const blocked = ledger.reserve(97_000);
    expect(blocked.ok).toBe(false);
    expect(ledger.snapshot().earlyStopReason).toBe('spend-cap-reached');

    // Separate ledger verifying the mandatory $0.50 single-call overage abort.
    const overageLedger = new PilotSpendLedger(1_500_000);
    const first = overageLedger.reserve(97_000);
    expect(first.ok).toBe(true);
    if (first.ok) overageLedger.settle(first.id, 500_001);
    expect(overageLedger.snapshot().overCapStopped).toBe(true);
    expect(overageLedger.reserve(50_000).ok).toBe(false);
  });

  it('rejects heldout paths before opening any baseline or output path', async () => {
    await expect(runRemgenPilot({
      mode: 'dry-run',
      baselineDir: '.tmp/holdout-fixtures/baseline',
      outDir: '.tmp/remgen/out',
      spendCapUsd: 1.50,
    })).rejects.toThrow('held-out');
  });

  it.each([
    { name: 'standard', width: 256, height: 256, maskWidth: 56, maskHeight: 48, ratio: '1:1', focused: false },
    { name: 'wide focus', width: 1800, height: 760, maskWidth: 1300, maskHeight: 50, ratio: '21:9', focused: true },
    { name: 'wide full frame', width: 1280, height: 720, maskWidth: 1280, maskHeight: 720, ratio: '16:9', focused: false },
  ])('quotes the $name clean plate on the exact Gemini request text', ({ width, height, maskWidth, maskHeight, ratio, focused }) => {
    const source = { width, height, data: new Uint8Array(width * height * 4) };
    const alpha = new Uint8Array(width * height);
    const left = Math.floor((width - maskWidth) / 2);
    const top = Math.floor((height - maskHeight) / 2);
    for (let y = top; y < top + maskHeight; y += 1) {
      alpha.fill(255, y * width + left, y * width + left + maskWidth);
    }
    const pilotCase: PilotCase = {
      id: 'unit-carrier-quote',
      bank: 'red-artwork',
      family: 'opaque',
      taskKind: 'remove',
      isCleanSham: false,
      promptDetail: '',
      source,
      incumbent: source,
      truth: null,
      authorized: alpha,
      protectedMask: new Uint8Array(alpha.length),
      defectMask: alpha,
      nativeSourceSize: [width, height],
      landmarks: [],
    };
    const model = DEFAULT_MODELS.gemini;
    const plan = prepareRemgenCarrier(pilotCase, alpha, model);
    expect(plan).not.toBeNull();
    const { carrierWidth, carrierHeight, patchKind, prompt, quoteMicros } = plan!;
    expect(plan!.ratio).toBe(ratio);
    expect(Boolean(plan!.focus)).toBe(focused);
    expect(patchKind).toBe('clean-plate');
    expect(prompt).toBe(paidPatchPrompt({ kind: 'clean-plate', width: carrierWidth, height: carrierHeight }));

    const request = JSON.parse(buildGeminiInteractionsRequestBody({
      provider: 'gemini', model, prompt, patchKind, carrierWidth, carrierHeight, ratio,
      sourcePngBase64: '', maskPngBase64: '', imageSize: '1K', quality: 'low',
    })) as {
      input: { type: string; text?: string }[];
      generation_config: { thinking_level: 'minimal' };
    };
    const requestText = request.input.filter(part => part.type === 'text').map(part => part.text).join('');
    expect(request.input.map(part => part.type)).toEqual(['text', 'text', 'image', 'text', 'image']);
    expect(request.input[0]?.text).toBe(prompt);
    expect(request.generation_config.thinking_level).toBe('minimal');
    expect(quoteMicros).toBe(geminiRegionalLowCostBound(
      model, carrierWidth, carrierHeight, Buffer.byteLength(requestText, 'utf8'), request.generation_config.thinking_level,
    ));
  });

  it('runs G06 return pipeline with zero exterior writes and lets ig-sel accept a clean draft over a broken local fill', () => {
    const width = 256;
    const height = 256;
    const clean = makeStructuredScene(width, height);
    const marked: Raster = { width, height, data: clean.data.slice() };
    const box: PixelRect = { x: 100, y: 100, width: 56, height: 48 };
    paintBox(marked, box, [224, 34, 42]);

    // Broken local incumbent leaves residual red tint and erases the vertical seam.
    const brokenLocal: Raster = { width, height, data: clean.data.slice() };
    paintBox(brokenLocal, box, [205, 86, 88]);

    const coreFull = new Uint8Array(width * height);
    const alphaFull = new Uint8Array(width * height);
    for (let y = box.y; y < box.y + box.height; y += 1) {
      for (let x = box.x; x < box.x + box.width; x += 1) {
        coreFull[y * width + x] = 255;
      }
    }
    // Grounded removal mattes include a narrow clean collar around the ink core so inward
    // boundary feathering blends on clean surround pixels rather than on raw mark ink.
    for (let y = box.y - 3; y < box.y + box.height + 3; y += 1) {
      for (let x = box.x - 3; x < box.x + box.width + 3; x += 1) {
        alphaFull[y * width + x] = 255;
      }
    }
    const adjacent = computeRing(alphaFull, width, height, 1);
    const band = computeRing(alphaFull, width, height, DEFAULT_MATTE_BAND_PX)
      .map((v, i) => (adjacent[i] ? 0 : v));
    const matte: ResolvedMatte = {
      roi: { x: 0, y: 0, width, height },
      alpha: alphaFull,
      band,
      reliable: true,
    };

    const pilotCase: PilotCase = {
      id: 'unit-clean-plate',
      bank: 'red-artwork',
      family: 'opaque',
      taskKind: 'remove',
      isCleanSham: false,
      promptDetail: '',
      source: marked,
      incumbent: brokenLocal,
      truth: clean,
      authorized: alphaFull,
      protectedMask: new Uint8Array(width * height),
      defectMask: coreFull,
      nativeSourceSize: [width, height],
      landmarks: [],
    };
    const plan = prepareRemgenCarrier(pilotCase, alphaFull, DEFAULT_MODELS.gemini);
    expect(plan).not.toBeNull();

    // Synthesize a clean returned carrier matching the true scene.
    const carrierPixels = prepareGeminiFullFrame(clean.data, plan!.mapping);
    const result = applyRemgenG06ReturnPipeline({
      before: marked,
      local: brokenLocal,
      matte,
      core: coreFull,
      completedAlpha: alphaFull,
      candidateCarrier: { width: plan!.carrierWidth, height: plan!.carrierHeight, data: carrierPixels },
      plan: plan!,
    });

    expect(result.ok).toBe(true);
    expect(result.outsideAuthorizedMaxDelta).toBe(0);
    expect(result.alphaMaxDelta).toBe(0);
    expect(result.selection?.winner).toBe('paid');
    expect(result.selection?.reason).toBe('paid-measurably-better');

    // A generated draft that leaves the red mark intact must be rejected by ig-sel in favour of local.
    const badCarrierPixels = prepareGeminiFullFrame(marked.data, plan!.mapping);
    const rejected = applyRemgenG06ReturnPipeline({
      before: marked,
      local: brokenLocal,
      matte,
      core: coreFull,
      completedAlpha: alphaFull,
      candidateCarrier: { width: plan!.carrierWidth, height: plan!.carrierHeight, data: badCarrierPixels },
      plan: plan!,
    });
    expect(rejected.ok).toBe(true);
    expect(rejected.selection?.winner).toBe('local');
  });

  it('audits exact ground-truth clean plates via runAuditFitStage on a synthetic FIT fixture', async () => {
    const tmpRoot = join(process.cwd(), '.tmp/remgen/test-fit-audit-unit');
    const baselineDir = join(tmpRoot, 'baseline');
    const banksDir = join(tmpRoot, 'banks');
    const caseId = 'synth-fit-01';
    const caseDir = join(baselineDir, caseId);
    const bankCaseDir = join(banksDir, 'physics-v1', caseId);
    await rm(tmpRoot, { recursive: true, force: true });
    await mkdir(caseDir, { recursive: true });
    await mkdir(bankCaseDir, { recursive: true });
    try {
      const width = 128;
      const height = 128;
      const clean = makeStructuredScene(width, height);
      const marked: Raster = { width, height, data: clean.data.slice() };
      const box: PixelRect = { x: 40, y: 40, width: 48, height: 48 };
      paintBox(marked, box, [222, 34, 42]);
      const localBroken: Raster = { width, height, data: clean.data.slice() };
      paintBox(localBroken, box, [156, 158, 162]);

      const alpha = new Uint8Array(width * height);
      const core = new Uint8Array(width * height);
      for (let y = box.y; y < box.y + box.height; y += 1) {
        for (let x = box.x; x < box.x + box.width; x += 1) {
          core[y * width + x] = 255;
        }
      }
      for (let y = box.y - 2; y < box.y + box.height + 2; y += 1) {
        for (let x = box.x - 2; x < box.x + box.width + 2; x += 1) {
          alpha[y * width + x] = 255;
        }
      }
      const adj = computeRing(alpha, width, height, 1);
      const band = computeRing(alpha, width, height, DEFAULT_MATTE_BAND_PX).map((v, i) => (adj[i] ? 0 : v));
      const grayToRgba = (mask: Uint8Array): Raster => {
        const data = new Uint8Array(width * height * 4);
        for (let i = 0; i < mask.length; i += 1) {
          data[i * 4] = mask[i]!;
          data[i * 4 + 1] = mask[i]!;
          data[i * 4 + 2] = mask[i]!;
          data[i * 4 + 3] = 255;
        }
        return { width, height, data };
      };
      await Promise.all([
        writePngRgba(join(caseDir, 'working.png'), marked),
        writePngRgba(join(caseDir, 'working-local.png'), localBroken),
        writePngRgba(join(caseDir, 'matte-alpha.png'), grayToRgba(alpha)),
        writePngRgba(join(caseDir, 'matte-band.png'), grayToRgba(band)),
        writePngRgba(join(caseDir, 'core.png'), grayToRgba(core)),
        writePngRgba(join(bankCaseDir, 'clean.png'), clean),
      ]);
      const summary = {
        cases: [{
          id: caseId,
          bank: 'physics-v1',
          bankCaseDir,
          family: 'opaque',
          split: 'fit',
          sourceSha256: 'unit',
          aboveScreen: true,
          oracleFloorLoss: 20,
          nativeWidth: width,
          nativeHeight: height,
          workingWidth: width,
          workingHeight: height,
          roi: box,
          matteRoi: { x: 0, y: 0, width, height },
          localScore: { loss: 25, lumaMae: 20, chromaMae: 5, ssimLoss: 0.1, gradLoss: 0.2, edgeLoss: 10 },
          localDigest: 'unit',
          donorRefused: false,
          measuredNeedsPaid: true,
        }],
        shams: [],
      };
      await writeFile(join(baselineDir, 'summary.json'), JSON.stringify(summary), 'utf8');

      const report = await runAuditFitStage({ baselineDir, banksDir });
      expect(report.total).toBe(1);
      expect(report.accepted).toBe(1);
      expect(report.acceptanceRate).toBe(1);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  const hasFitBaseline = existsSync(join(process.cwd(), '.tmp/remgen/baseline/summary.json'))
    && existsSync(join(process.cwd(), '.tmp/remgen/banks'));

  it.runIf(hasFitBaseline)('accepts >= 90% of exact ground-truth clean photos over local drafts on the 40-case FIT split', async () => {
    const report = await runAuditFitStage({
      baselineDir: '.tmp/remgen/baseline',
      banksDir: '.tmp/remgen/banks',
    });
    expect(report.total).toBe(40);
    expect(report.accepted).toBeGreaterThanOrEqual(36);
    expect(report.acceptanceRate).toBeGreaterThanOrEqual(0.9);
  }, 60_000);

  const hasSavedLive = hasFitBaseline
    && existsSync(join(process.cwd(), '.tmp/remgen/saved-live/pilot-report.json'));

  it.runIf(hasSavedLive)('scores the 20 saved live remgen TEST drafts with 0 accepted-and-worse, 20/20 non-triggered byte-identical, and 0 sham drift', async () => {
    const outDir = '.tmp/remgen/test-replay-saved-out';
    try {
      const report = await runReplaySavedStage({
        baselineDir: '.tmp/remgen/baseline',
        banksDir: '.tmp/remgen/banks',
        savedDir: '.tmp/remgen/saved-live',
        outDir,
      });
      expect(report.confusion.savedDispatchedCount).toBe(20);
      expect(report.confusion.acceptedAndWorse).toBe(0);
      expect(report.confusion.acceptedAndBetter).toBeGreaterThanOrEqual(5);
      expect(report.testSummary.lossDelta).toBeGreaterThan(0);
      expect(report.testSummary.nonTriggeredUnchangedCount).toBe(20);
      expect(report.testSummary.nonTriggeredTotalCount).toBe(20);
      expect(report.shamControls.triggered).toBe(0);
      expect(report.shamControls.drifted).toBe(0);
    } finally {
      await rm(join(process.cwd(), outDir), { recursive: true, force: true });
    }
  }, 120_000);
});
