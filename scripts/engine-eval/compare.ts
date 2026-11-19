import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  boxesToAlpha8,
  cropRgba,
  readImageRgba,
  renderMaskOverlay,
  resizeRgbaBilinear,
  writePngRgba,
  type RgbaImage,
} from './imageIo';
import {
  blit,
  buildAllSheetsAndSummary,
  createCanvas,
  drawPanel,
  drawText,
  fillRect,
  fitImage,
} from './sheet';
import { loadEvalTasks } from './tasks';
import type { EvalTaskDefinition, EvalTaskRunRecord } from './types';

export interface MaskCoverageMetrics {
  readonly framePct: number;
  readonly targetCovPct: number | null;
  readonly spillPctOfMask: number | null;
}

export interface RunSideMetrics {
  readonly phase: string;
  readonly terminalReason: string | null;
  readonly deliveryBasis: string | null;
  readonly finalSummary: string | null;
  readonly firstResultSec: number | null;
  readonly totalSec: number;
  readonly paidCalls: number;
  readonly imageSpendUsd: number;
  readonly judgeSpendUsd: number;
  readonly totalSpendUsd: number;
  readonly heldSpendUsd: number;
  readonly judgePass: boolean;
  readonly judgePassed: number;
  readonly judgeTotal: number;
  readonly judgeSummary: string | null;
  readonly judgeChecks: readonly Readonly<{ id: string; pass: boolean; reason: string }>[];
  readonly timeSplitSec: Readonly<{
    planner: number;
    critic: number;
    image: number;
    sam: number;
    python: number;
    gate: number;
    other: number;
  }>;
  readonly counts: Readonly<{
    planner: number;
    critic: number;
    image: number;
    sam: number;
    python: number;
    gate: number;
  }>;
  readonly outsideBasis: string;
  readonly outsidePctGt5: number | null;
  readonly outsideMaxDelta: number | null;
  readonly insidePctGt5: number | null;
  readonly wholePctGt5: number | null;
  readonly unionMaskCoverage: MaskCoverageMetrics | null;
  readonly usedRegionId: string | null;
  readonly usedRegionCoverage: MaskCoverageMetrics | null;
  readonly lastGate: string;
  readonly lastCriticVerdict: string;
}

export interface RunComparisonEntry {
  readonly runKey: string;
  readonly taskId: string;
  readonly category: EvalTaskDefinition['category'];
  readonly baseline: RunSideMetrics;
  readonly combined: RunSideMetrics;
  readonly compareSheetFile: string;
}

function round1(ms: number): number {
  return Number((ms / 1000).toFixed(1));
}

function round6(micros: number): number {
  return Number((micros / 1_000_000).toFixed(6));
}

async function loadAlpha8Aligned(filePath: string, width: number, height: number): Promise<Uint8Array | null> {
  try {
    const img = await readImageRgba(filePath);
    const aligned = img.width === width && img.height === height ? img : resizeRgbaBilinear(img, width, height);
    const out = new Uint8Array(width * height);
    for (let i = 0; i < out.length; i += 1) {
      out[i] = Math.max(aligned.data[i * 4]!, aligned.data[i * 4 + 3]! === 255 ? aligned.data[i * 4]! : aligned.data[i * 4 + 3]!);
    }
    return out;
  } catch {
    return null;
  }
}

async function computeCoverageFromMask(
  maskPath: string | null,
  width: number,
  height: number,
  targetAlpha: Uint8Array | null,
  targetPixels: number,
): Promise<MaskCoverageMetrics | null> {
  if (!maskPath) return null;
  const alpha = await loadAlpha8Aligned(maskPath, width, height);
  if (!alpha) return null;
  const total = width * height;
  let maskCount = 0;
  let inTarget = 0;
  let outTarget = 0;
  for (let i = 0; i < total; i += 1) {
    if (alpha[i]! > 127) {
      maskCount += 1;
      if (targetAlpha) {
        if (targetAlpha[i]! > 0) inTarget += 1;
        else outTarget += 1;
      }
    }
  }
  return Object.freeze({
    framePct: Number(((maskCount / total) * 100).toFixed(2)),
    targetCovPct: targetPixels > 0 ? Number(((inTarget / targetPixels) * 100).toFixed(2)) : null,
    spillPctOfMask: maskCount > 0 && targetAlpha ? Number(((outTarget / maskCount) * 100).toFixed(2)) : null,
  });
}

async function extractRunSideMetrics(
  rootDir: string,
  record: EvalTaskRunRecord,
  task: EvalTaskDefinition | null,
): Promise<RunSideMetrics> {
  const sumMs = (items: readonly { readonly durationMs: number }[]): number =>
    items.reduce((acc, item) => acc + item.durationMs, 0);

  const plannerTurns = record.plannerTurns.filter(t => t.role === 'planner');
  const criticTurns = record.plannerTurns.filter(t => t.role === 'critic');
  const plannerMs = sumMs(plannerTurns);
  const criticMs = sumMs(criticTurns);
  const imageMs = sumMs(record.imageEdits);
  const samMs = sumMs(record.regions);
  const pythonMs = sumMs(record.experiments);
  const gateMs = sumMs(record.deliveryGateResults);
  const accounted = plannerMs + criticMs + imageMs + samMs + pythonMs + gateMs;
  const otherMs = Math.max(0, record.totalMs - accounted);

  const targetBoxes = task
    ? task.approvedArea !== 'engine-finds-it'
      ? task.approvedArea.boxes
      : (task.evaluationTargetBoxes ?? null)
    : null;
  const targetAlpha = targetBoxes ? boxesToAlpha8(record.sourceWidth, record.sourceHeight, targetBoxes) : null;
  let targetPixels = 0;
  if (targetAlpha) {
    for (let i = 0; i < targetAlpha.length; i += 1) {
      if (targetAlpha[i]! > 0) targetPixels += 1;
    }
  }

  const unionMaskCoverage = await computeCoverageFromMask(
    record.effectiveMaskFile ? join(rootDir, record.effectiveMaskFile) : null,
    record.sourceWidth,
    record.sourceHeight,
    targetAlpha,
    targetPixels,
  );

  const regionFileMap = new Map<string, string>();
  for (const call of record.regions) {
    for (const item of call.regions) {
      if (item.maskFile) regionFileMap.set(item.id, item.maskFile);
    }
  }
  const usedIds: string[] = [];
  for (const edit of record.imageEdits) {
    if (!edit.blockedByBench && edit.targetRegionId) usedIds.push(edit.targetRegionId);
  }
  for (const exp of record.experiments) {
    if (exp.targetRegionId) usedIds.push(exp.targetRegionId);
  }
  const usedRegionId = usedIds.length > 0 ? usedIds[usedIds.length - 1]! : null;
  const usedRegionFile = usedRegionId ? regionFileMap.get(usedRegionId) ?? null : null;
  const usedRegionCoverage = await computeCoverageFromMask(
    usedRegionFile ? join(rootDir, usedRegionFile) : null,
    record.sourceWidth,
    record.sourceHeight,
    targetAlpha,
    targetPixels,
  );

  const outside = record.outsideChange?.outsideTarget ?? record.outsideChange?.wholeImage ?? null;
  const lastGateCall = record.deliveryGateResults[record.deliveryGateResults.length - 1] ?? null;
  const lastGate = !lastGateCall
    ? 'none'
    : lastGateCall.error
      ? `error(${lastGateCall.error})`
      : lastGateCall.pass === true
        ? 'pass'
        : `fail(${lastGateCall.failures.join(',') || 'unknown'})`;

  const critiques = criticTurns.filter(t => t.verdict !== null);
  const lastCritique = critiques[critiques.length - 1] ?? null;
  const lastCriticVerdict = !lastCritique
    ? 'none'
    : `${lastCritique.verdict}${lastCritique.summary ? `: ${lastCritique.summary}` : ''}`;

  const judgeMicros = record.judge?.settledMicros ?? 0;

  return Object.freeze({
    phase: record.finalPhase,
    terminalReason: record.terminalReason,
    deliveryBasis: record.deliveryBasis,
    finalSummary: record.finalSummary,
    firstResultSec: record.firstResultMs === null ? null : round1(record.firstResultMs),
    totalSec: round1(record.totalMs),
    paidCalls: record.paidImageCalls,
    imageSpendUsd: round6(record.settledImageMicros),
    judgeSpendUsd: round6(judgeMicros),
    totalSpendUsd: round6(record.settledImageMicros + judgeMicros),
    heldSpendUsd: round6(record.heldImageMicros),
    judgePass: record.judge?.overallPass ?? false,
    judgePassed: record.judge ? record.judge.checks.filter(c => c.pass).length : 0,
    judgeTotal: record.judge ? record.judge.checks.length : 0,
    judgeSummary: record.judge?.summary ?? null,
    judgeChecks: record.judge ? record.judge.checks.map(c => Object.freeze({ ...c })) : [],
    timeSplitSec: Object.freeze({
      planner: round1(plannerMs),
      critic: round1(criticMs),
      image: round1(imageMs),
      sam: round1(samMs),
      python: round1(pythonMs),
      gate: round1(gateMs),
      other: round1(otherMs),
    }),
    counts: Object.freeze({
      planner: plannerTurns.length,
      critic: criticTurns.length,
      image: record.imageEdits.length,
      sam: record.regions.length,
      python: record.experiments.length,
      gate: record.deliveryGateResults.length,
    }),
    outsideBasis: record.outsideChange?.basis ?? 'n/a',
    outsidePctGt5: outside?.pctGt5 ?? null,
    outsideMaxDelta: outside?.maxDelta ?? null,
    insidePctGt5: record.outsideChange?.insideTarget?.pctGt5 ?? null,
    wholePctGt5: record.outsideChange?.wholeImage.pctGt5 ?? null,
    unionMaskCoverage,
    usedRegionId,
    usedRegionCoverage,
    lastGate,
    lastCriticVerdict,
  });
}

function alignToSource(img: RgbaImage | null, source: RgbaImage): RgbaImage | null {
  if (!img) return null;
  return img.width === source.width && img.height === source.height
    ? img
    : resizeRgbaBilinear(img, source.width, source.height);
}

export async function buildSideBySideCompareSheet(input: {
  readonly runKey: string;
  readonly task: EvalTaskDefinition | null;
  readonly baselineDir: string;
  readonly combinedDir: string;
  readonly baselineRecord: EvalTaskRunRecord;
  readonly combinedRecord: EvalTaskRunRecord;
  readonly baselineMetrics: RunSideMetrics;
  readonly combinedMetrics: RunSideMetrics;
  readonly sheetPath: string;
}): Promise<void> {
  const {
    runKey,
    task,
    baselineDir,
    combinedDir,
    baselineRecord,
    combinedRecord,
    baselineMetrics,
    combinedMetrics,
    sheetPath,
  } = input;

  const source = await readImageRgba(join(combinedDir, combinedRecord.sourceFile));
  const baseResult = baselineRecord.resultFile
    ? await readImageRgba(join(baselineDir, baselineRecord.resultFile))
    : null;
  const combResult = combinedRecord.resultFile
    ? await readImageRgba(join(combinedDir, combinedRecord.resultFile))
    : null;

  let combMaskAlpha: Uint8Array | null = null;
  if (combinedRecord.effectiveMaskFile) {
    combMaskAlpha = await loadAlpha8Aligned(
      join(combinedDir, combinedRecord.effectiveMaskFile),
      source.width,
      source.height,
    );
  } else if (task?.approvedArea && task.approvedArea !== 'engine-finds-it') {
    combMaskAlpha = boxesToAlpha8(source.width, source.height, task.approvedArea.boxes);
  } else if (task?.evaluationTargetBoxes) {
    combMaskAlpha = boxesToAlpha8(source.width, source.height, task.evaluationTargetBoxes);
  }
  const combMaskOverlay = renderMaskOverlay(source, combMaskAlpha);

  const pad = 16;
  const headerH = 88;
  const topPanelW = 360;
  const topPanelH = 380;
  const canvasW = pad * 5 + topPanelW * 4;

  const crops = task?.cropBoxes ?? [];
  const alignedBase = alignToSource(baseResult, source);
  const alignedComb = alignToSource(combResult, source);

  const cropRowH = 290;
  const cropSubGap = 8;
  const cropInnerW = canvasW - pad * 2 - 16;
  const cropSubW = Math.floor((cropInnerW - cropSubGap * 2) / 3);
  const canvasH = headerH + pad + topPanelH + (crops.length > 0 ? pad + crops.length * (cropRowH + pad) : pad);

  const canvas = createCanvas(canvasW, canvasH, [20, 22, 26]);
  fillRect(canvas, 0, 0, canvasW, headerH, [28, 32, 40]);

  const bJudge = `${baselineMetrics.judgePass ? 'PASS' : 'FAIL'} ${baselineMetrics.judgePassed}/${baselineMetrics.judgeTotal}`;
  const cJudge = `${combinedMetrics.judgePass ? 'PASS' : 'FAIL'} ${combinedMetrics.judgePassed}/${combinedMetrics.judgeTotal}`;
  const title = `${runKey} | BASELINE VS COMBINED (CX/ENGINE1)`;
  const baseLine = `BASE: ${bJudge} | ${baselineMetrics.phase} | CALLS:${baselineMetrics.paidCalls} | $${baselineMetrics.totalSpendUsd.toFixed(4)} | ${baselineMetrics.totalSec}S | OUT:${baselineMetrics.outsidePctGt5 ?? 'N/A'}% | GATE:${baselineMetrics.lastGate}`;
  const combLine = `COMB: ${cJudge} | ${combinedMetrics.phase} | CALLS:${combinedMetrics.paidCalls} | $${combinedMetrics.totalSpendUsd.toFixed(4)} | ${combinedMetrics.totalSec}S | OUT:${combinedMetrics.outsidePctGt5 ?? 'N/A'}% | GATE:${combinedMetrics.lastGate}`;
  const promptLine = `PROMPT: ${combinedRecord.prompt.slice(0, 180)}`;

  drawText(canvas, title, pad, 8, [250, 250, 252], 2);
  drawText(canvas, baseLine, pad, 30, [245, 200, 150], 1);
  drawText(canvas, combLine, pad, 48, [160, 225, 195], 1);
  drawText(canvas, promptLine, pad, 66, [195, 200, 210], 1);

  const row1Y = headerH + pad;
  drawPanel(canvas, pad, row1Y, topPanelW, topPanelH, `SOURCE (${source.width}×${source.height})`, source, true);
  drawPanel(
    canvas,
    pad * 2 + topPanelW,
    row1Y,
    topPanelW,
    topPanelH,
    `BASELINE (${bJudge} | ${baselineMetrics.paidCalls}C | ${baselineMetrics.totalSec}S)`,
    baseResult,
    true,
  );
  drawPanel(
    canvas,
    pad * 3 + topPanelW * 2,
    row1Y,
    topPanelW,
    topPanelH,
    `COMBINED (${cJudge} | ${combinedMetrics.paidCalls}C | ${combinedMetrics.totalSec}S)`,
    combResult,
    true,
  );
  drawPanel(
    canvas,
    pad * 4 + topPanelW * 3,
    row1Y,
    topPanelW,
    topPanelH,
    combinedRecord.effectiveMaskFile ? 'COMBINED MASK OVERLAY' : 'TARGET AREA OVERLAY',
    combMaskOverlay,
    true,
  );

  const row2StartY = row1Y + topPanelH + pad;
  for (let i = 0; i < crops.length; i += 1) {
    const box = crops[i]!;
    const ty = row2StartY + i * (cropRowH + pad);
    const tileW = canvasW - pad * 2;
    fillRect(canvas, pad, ty, tileW, cropRowH, [34, 38, 46]);
    fillRect(canvas, pad + 1, ty + 1, tileW - 2, 22, [45, 50, 60]);
    drawText(
      canvas,
      `100% CROP: ${box.label} (LEFT: SOURCE | CENTER: BASELINE | RIGHT: COMBINED)`,
      pad + 8,
      ty + 7,
      [235, 240, 248],
      1,
    );

    const innerY = ty + 26;
    const innerH = cropRowH - 30;
    const cols: readonly Readonly<{ img: RgbaImage | null; label: string }>[] = [
      { img: cropRgba(source, box), label: 'NO SOURCE' },
      { img: alignedBase ? cropRgba(alignedBase, box) : null, label: 'NO BASELINE' },
      { img: alignedComb ? cropRgba(alignedComb, box) : null, label: 'NO COMBINED' },
    ];

    for (let col = 0; col < 3; col += 1) {
      const colX = pad + 8 + col * (cropSubW + cropSubGap);
      fillRect(canvas, colX, innerY, cropSubW, innerH, [24, 26, 30]);
      const item = cols[col]!;
      if (item.img) {
        const rendered = item.img.width <= cropSubW && item.img.height <= innerH
          ? item.img
          : fitImage(item.img, cropSubW, innerH);
        blit(
          canvas,
          rendered,
          colX + Math.floor((cropSubW - rendered.width) / 2),
          innerY + Math.floor((innerH - rendered.height) / 2),
        );
      } else {
        drawText(canvas, item.label, colX + 12, innerY + 14, [200, 120, 120], 1);
      }
    }
  }

  await mkdir(resolve(sheetPath, '..'), { recursive: true });
  await writePngRgba(sheetPath, canvas);
}

export async function buildComparisonSheetsAndMetrics(options: {
  readonly baselineDir: string;
  readonly combinedDir: string;
  readonly outRoot: string;
  readonly tasksPath: string;
}): Promise<readonly RunComparisonEntry[]> {
  const taskFile = await loadEvalTasks(options.tasksPath);
  const taskMap = new Map(taskFile.tasks.map(t => [t.id, t] as const));
  const taskOrder = new Map(taskFile.tasks.map((t, index) => [t.id, index] as const));

  await buildAllSheetsAndSummary({ outRoot: options.combinedDir, tasksPath: options.tasksPath });

  const baseRuns = new Set((await readdir(join(options.baselineDir, 'runs'))).filter(n => n.endsWith('.json')));
  const combRuns = (await readdir(join(options.combinedDir, 'runs')))
    .filter(n => n.endsWith('.json') && baseRuns.has(n))
    .sort((a, b) => {
      const ka = a.replace(/\.json$/, '');
      const kb = b.replace(/\.json$/, '');
      const [ta, tagA = ''] = ka.split('__');
      const [tb, tagB = ''] = kb.split('__');
      const oa = taskOrder.get(ta!) ?? 9999;
      const ob = taskOrder.get(tb!) ?? 9999;
      if (oa !== ob) return oa - ob;
      return tagA.localeCompare(tagB);
    });

  const sheetsDir = join(options.outRoot, 'sheets');
  await mkdir(sheetsDir, { recursive: true });

  const entries: RunComparisonEntry[] = [];
  for (const name of combRuns) {
    const baseRecord = JSON.parse(await readFile(join(options.baselineDir, 'runs', name), 'utf8')) as EvalTaskRunRecord;
    const combRecord = JSON.parse(await readFile(join(options.combinedDir, 'runs', name), 'utf8')) as EvalTaskRunRecord;
    const task = taskMap.get(combRecord.taskId) ?? null;
    const baselineMetrics = await extractRunSideMetrics(options.baselineDir, baseRecord, task);
    const combinedMetrics = await extractRunSideMetrics(options.combinedDir, combRecord, task);
    const compareSheetFile = `sheets/${combRecord.runKey}-compare.png`;

    await buildSideBySideCompareSheet({
      runKey: combRecord.runKey,
      task,
      baselineDir: options.baselineDir,
      combinedDir: options.combinedDir,
      baselineRecord: baseRecord,
      combinedRecord: combRecord,
      baselineMetrics,
      combinedMetrics,
      sheetPath: join(options.outRoot, compareSheetFile),
    });

    entries.push(Object.freeze({
      runKey: combRecord.runKey,
      taskId: combRecord.taskId,
      category: combRecord.category,
      baseline: baselineMetrics,
      combined: combinedMetrics,
      compareSheetFile,
    }));
  }

  await writeFile(join(sheetsDir, 'compare.json'), JSON.stringify(entries, null, 2) + '\n', 'utf8');
  return entries;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const val = (flag: string): string | null => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] && !args[i + 1]!.startsWith('--') ? args[i + 1]! : null;
  };
  const baselineDir = val('--baseline');
  const combinedDir = val('--combined');
  if (!baselineDir || !combinedDir) {
    process.stderr.write(
      'Usage: npx vite-node scripts/engine-eval/compare.ts -- --baseline <dir> --combined <dir> [--out <dir>] [--tasks <tasks.json>]\n',
    );
    process.exit(2);
  }
  const outRoot = resolve(val('--out') ?? combinedDir);
  const tasksPath = resolve(val('--tasks') ?? join(process.cwd(), 'scripts/engine-eval/tasks.json'));
  const entries = await buildComparisonSheetsAndMetrics({
    baselineDir: resolve(baselineDir),
    combinedDir: resolve(combinedDir),
    outRoot,
    tasksPath,
  });
  process.stdout.write(`Built ${entries.length} side-by-side comparison sheet(s) and compare.json under ${join(outRoot, 'sheets')}\n`);
}

if (!process.env.VITEST) {
  void main().catch(error => {
    process.stderr.write(`[compare] Fatal error: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
