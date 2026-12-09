import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  boxesToAlpha8,
  cropRgba,
  readImageRgba,
  renderDifferenceHeatmap,
  renderMaskOverlay,
  resizeRgbaBilinear,
  writePngRgba,
  type RgbaImage,
} from './imageIo';
import { loadEvalTasks } from './tasks';
import type { EvalTaskDefinition, EvalTaskRunRecord } from './types';
import { isEntryModule } from '../lib/isEntryModule';

// Minimal 5x7 uppercase/ASCII bitmap font for self-contained PNG labels without external font dependencies.
const FONT_5X7: Readonly<Record<string, readonly number[]>> = {
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  '3': [0x1e, 0x01, 0x01, 0x0e, 0x01, 0x01, 0x1e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  'A': [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  'B': [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  'C': [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  'D': [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  'E': [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  'F': [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  'G': [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  'H': [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  'I': [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  'J': [0x07, 0x02, 0x02, 0x02, 0x12, 0x12, 0x0c],
  'K': [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  'L': [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  'M': [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  'N': [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  'O': [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  'P': [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  'Q': [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  'R': [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  'S': [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  'T': [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  'U': [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  'V': [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  'W': [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  'X': [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  'Y': [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  'Z': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '_': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1f],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  ',': [0x00, 0x00, 0x00, 0x00, 0x04, 0x04, 0x08],
  ':': [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x0c, 0x00],
  '/': [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
  '|': [0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  '[': [0x0e, 0x08, 0x08, 0x08, 0x08, 0x08, 0x0e],
  ']': [0x0e, 0x02, 0x02, 0x02, 0x02, 0x02, 0x0e],
  '$': [0x04, 0x0f, 0x14, 0x0e, 0x05, 0x1e, 0x04],
  '%': [0x19, 0x19, 0x02, 0x04, 0x08, 0x13, 0x13],
  '>': [0x10, 0x08, 0x04, 0x02, 0x04, 0x08, 0x10],
  '<': [0x02, 0x04, 0x08, 0x10, 0x08, 0x04, 0x02],
  '=': [0x00, 0x00, 0x1f, 0x00, 0x1f, 0x00, 0x00],
  '+': [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
  '?': [0x0e, 0x11, 0x02, 0x04, 0x04, 0x00, 0x04],
  '!': [0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04],
  '\'': [0x04, 0x04, 0x08, 0x00, 0x00, 0x00, 0x00],
  '×': [0x00, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x00],
};

export function createCanvas(width: number, height: number, bg: readonly [number, number, number]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const o = i * 4;
    data[o] = bg[0];
    data[o + 1] = bg[1];
    data[o + 2] = bg[2];
    data[o + 3] = 255;
  }
  return { width, height, data };
}

export function fillRect(canvas: RgbaImage, x: number, y: number, w: number, h: number, rgb: readonly [number, number, number]): void {
  const x0 = Math.max(0, x);
  const y0 = Math.max(0, y);
  const x1 = Math.min(canvas.width, x + w);
  const y1 = Math.min(canvas.height, y + h);
  for (let py = y0; py < y1; py += 1) {
    for (let px = x0; px < x1; px += 1) {
      const o = (py * canvas.width + px) * 4;
      canvas.data[o] = rgb[0];
      canvas.data[o + 1] = rgb[1];
      canvas.data[o + 2] = rgb[2];
      canvas.data[o + 3] = 255;
    }
  }
}

export function drawText(
  canvas: RgbaImage,
  text: string,
  x: number,
  y: number,
  rgb: readonly [number, number, number],
  scale = 1,
): void {
  const upper = text.toUpperCase();
  let cursor = x;
  for (let i = 0; i < upper.length; i += 1) {
    const glyph = FONT_5X7[upper[i]!] ?? FONT_5X7['?']!;
    for (let row = 0; row < 7; row += 1) {
      const bits = glyph[row]!;
      for (let col = 0; col < 5; col += 1) {
        if ((bits & (1 << (4 - col))) === 0) continue;
        fillRect(canvas, cursor + col * scale, y + row * scale, scale, scale, rgb);
      }
    }
    cursor += 6 * scale;
    if (cursor >= canvas.width - 8) break;
  }
}

export function blit(canvas: RgbaImage, src: RgbaImage, dstX: number, dstY: number): void {
  const copyW = Math.min(src.width, canvas.width - dstX);
  const copyH = Math.min(src.height, canvas.height - dstY);
  if (copyW <= 0 || copyH <= 0) return;
  for (let y = 0; y < copyH; y += 1) {
    if (dstY + y < 0) continue;
    const srcStart = y * src.width * 4;
    const dstStart = ((dstY + y) * canvas.width + dstX) * 4;
    canvas.data.set(src.data.subarray(srcStart, srcStart + copyW * 4), dstStart);
  }
}

export function fitImage(src: RgbaImage, maxW: number, maxH: number): RgbaImage {
  const scale = Math.min(maxW / src.width, maxH / src.height, 1);
  const w = Math.max(1, Math.round(src.width * scale));
  const h = Math.max(1, Math.round(src.height * scale));
  return resizeRgbaBilinear(src, w, h);
}

export function drawPanel(
  canvas: RgbaImage,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  img: RgbaImage | null,
  fit = true,
): void {
  fillRect(canvas, x, y, w, h, [34, 38, 46]);
  fillRect(canvas, x + 1, y + 1, w - 2, 22, [45, 50, 60]);
  drawText(canvas, label, x + 8, y + 7, [235, 240, 248], 1);
  const innerX = x + 4;
  const innerY = y + 26;
  const innerW = w - 8;
  const innerH = h - 30;
  fillRect(canvas, innerX, innerY, innerW, innerH, [24, 26, 30]);
  if (!img) {
    drawText(canvas, 'NO IMAGE', innerX + 12, innerY + Math.floor(innerH / 2) - 4, [200, 120, 120], 2);
    return;
  }
  const rendered = fit ? fitImage(img, innerW, innerH) : img;
  const ox = innerX + Math.max(0, Math.floor((innerW - rendered.width) / 2));
  const oy = innerY + Math.max(0, Math.floor((innerH - rendered.height) / 2));
  blit(canvas, rendered, ox, oy);
}

function lastCriticVerdict(record: EvalTaskRunRecord): string {
  const critiques = record.plannerTurns.filter(t => t.role === 'critic' && t.verdict !== null);
  if (critiques.length === 0) return 'none';
  const last = critiques[critiques.length - 1]!;
  return `${last.verdict}${last.summary ? ` (${last.summary.slice(0, 60)})` : ''}`;
}

function gateSummary(record: EvalTaskRunRecord): string {
  if (record.deliveryGateResults.length === 0) return 'none';
  const last = record.deliveryGateResults[record.deliveryGateResults.length - 1]!;
  if (last.error) return `error(${last.error})`;
  if (last.pass === true) return 'pass';
  return `fail(${last.failures.join(',') || 'unknown'})`;
}

function judgeSummary(record: EvalTaskRunRecord): string {
  const judge = record.judge;
  const caveat = record.judgeSharesCriticModel ? ' · Sol also served as critic' : '';
  const provider = judge?.provider === 'codex-cli' ? ' · Codex CLI subscription' : '';
  const notes = provider + caveat;
  if (!judge) return `${record.dryRun ? 'dry-run' : 'none'}${notes}`;
  if (judge.error) return `error(${judge.error})${notes}`;
  const passed = judge.checks.filter(c => c.pass).length;
  return `${judge.overallPass ? 'PASS' : 'FAIL'} (${passed}/${judge.checks.length})${notes}`;
}

function outsideChangedSummary(record: EvalTaskRunRecord): string {
  if (!record.outsideChange) return 'n/a';
  const target = record.outsideChange.outsideTarget;
  if (target) return `${target.pctGt5}% >5 (max ${target.maxDelta}, ${record.outsideChange.basis})`;
  return `${record.outsideChange.wholeImage.pctGt5}% whole >5 (max ${record.outsideChange.wholeImage.maxDelta})`;
}

export async function buildContactSheet(input: {
  readonly record: EvalTaskRunRecord;
  readonly task: EvalTaskDefinition | null;
  readonly outRoot: string;
  readonly sheetPath: string;
}): Promise<void> {
  const { record, task, outRoot, sheetPath } = input;
  const source = await readImageRgba(join(outRoot, record.sourceFile));
  const result = record.resultFile ? await readImageRgba(join(outRoot, record.resultFile)) : null;

  let maskAlpha8: Uint8Array | null = null;
  if (record.effectiveMaskFile) {
    try {
      const maskImg = await readImageRgba(join(outRoot, record.effectiveMaskFile));
      const resized = maskImg.width === source.width && maskImg.height === source.height
        ? maskImg
        : resizeRgbaBilinear(maskImg, source.width, source.height);
      maskAlpha8 = new Uint8Array(source.width * source.height);
      for (let i = 0; i < maskAlpha8.length; i += 1) {
        maskAlpha8[i] = Math.max(resized.data[i * 4]!, resized.data[i * 4 + 3]! === 255 ? resized.data[i * 4]! : resized.data[i * 4 + 3]!);
      }
    } catch {
      maskAlpha8 = null;
    }
  } else if (task?.approvedArea && task.approvedArea !== 'engine-finds-it') {
    maskAlpha8 = boxesToAlpha8(source.width, source.height, task.approvedArea.boxes);
  } else if (task?.evaluationTargetBoxes) {
    maskAlpha8 = boxesToAlpha8(source.width, source.height, task.evaluationTargetBoxes);
  }

  const maskOverlay = renderMaskOverlay(source, maskAlpha8);
  const diffMap = result ? renderDifferenceHeatmap(source, result) : null;

  const pad = 16;
  const headerH = 74;
  const topPanelW = 360;
  const topPanelH = 380;
  const canvasW = pad * 5 + topPanelW * 4;

  const crops = task?.cropBoxes ?? [];
  const cropPairGap = 8;
  const cropRows: Array<{ label: string; srcCrop: RgbaImage; resCrop: RgbaImage | null }> = [];
  const alignedResult = result
    ? (result.width === source.width && result.height === source.height ? result : resizeRgbaBilinear(result, source.width, source.height))
    : null;

  for (const box of crops) {
    cropRows.push({
      label: box.label,
      srcCrop: cropRgba(source, box),
      resCrop: alignedResult ? cropRgba(alignedResult, box) : null,
    });
  }

  // Layout crops in pairs (2 crop pairs per row if <= 2 per row fits canvasW).
  const cropTileW = Math.floor((canvasW - pad * 3) / 2);
  const cropSubW = Math.floor((cropTileW - cropPairGap - 16) / 2);
  const cropTileH = 300;
  const cropGridRows = Math.ceil(cropRows.length / 2);
  const canvasH = headerH + pad + topPanelH + (cropGridRows > 0 ? pad + cropGridRows * (cropTileH + pad) : pad);

  const canvas = createCanvas(canvasW, canvasH, [20, 22, 26]);
  fillRect(canvas, 0, 0, canvasW, headerH, [28, 32, 40]);

  const spendUsd = ((record.settledImageMicros + (record.judge?.settledMicros ?? 0)) / 1_000_000).toFixed(4);
  const firstS = record.firstResultMs === null ? '-' : (record.firstResultMs / 1000).toFixed(1) + 's';
  const totalS = (record.totalMs / 1000).toFixed(1) + 's';
  const titleLine = `${record.runKey} | ${record.category} | PHASE:${record.finalPhase} | CALLS:${record.paidImageCalls} | SPEND:$${spendUsd}`;
  const metricsLine = `TIME:${firstS}/${totalS} | OUTSIDE:${outsideChangedSummary(record)} | GATE:${gateSummary(record)} | JUDGE:${judgeSummary(record)}`;
  const promptLine = `PROMPT: ${record.prompt.slice(0, 180)}`;

  drawText(canvas, titleLine, pad, 10, [250, 250, 252], 2);
  drawText(canvas, metricsLine, pad, 34, [175, 205, 245], 1);
  drawText(canvas, promptLine, pad, 52, [200, 204, 212], 1);

  const row1Y = headerH + pad;
  drawPanel(canvas, pad, row1Y, topPanelW, topPanelH, `SOURCE (${source.width}X${source.height})`, source, true);
  drawPanel(
    canvas,
    pad * 2 + topPanelW,
    row1Y,
    topPanelW,
    topPanelH,
    result ? `RESULT (${result.width}X${result.height})` : 'RESULT (NONE)',
    result,
    true,
  );
  drawPanel(
    canvas,
    pad * 3 + topPanelW * 2,
    row1Y,
    topPanelW,
    topPanelH,
    record.effectiveMaskFile ? 'ENGINE/APPROVED MASK' : 'TARGET AREA OVERLAY',
    maskOverlay,
    true,
  );
  drawPanel(canvas, pad * 4 + topPanelW * 3, row1Y, topPanelW, topPanelH, 'DIFF MAP (AMPLIFIED)', diffMap, true);

  const row2StartY = row1Y + topPanelH + pad;
  for (let i = 0; i < cropRows.length; i += 1) {
    const item = cropRows[i]!;
    const gridRow = Math.floor(i / 2);
    const gridCol = i % 2;
    const tx = pad + gridCol * (cropTileW + pad);
    const ty = row2StartY + gridRow * (cropTileH + pad);
    fillRect(canvas, tx, ty, cropTileW, cropTileH, [34, 38, 46]);
    fillRect(canvas, tx + 1, ty + 1, cropTileW - 2, 22, [45, 50, 60]);
    drawText(canvas, `100% CROP: ${item.label} (LEFT: SOURCE | RIGHT: RESULT)`, tx + 8, ty + 7, [235, 240, 248], 1);
    const innerH = cropTileH - 30;
    const leftX = tx + 8;
    const rightX = tx + 8 + cropSubW + cropPairGap;
    const innerY = ty + 26;
    fillRect(canvas, leftX, innerY, cropSubW, innerH, [24, 26, 30]);
    fillRect(canvas, rightX, innerY, cropSubW, innerH, [24, 26, 30]);

    // Keep 1:1 pixels whenever the crop fits; only scale down if larger than the tile box.
    const srcRender = item.srcCrop.width <= cropSubW && item.srcCrop.height <= innerH
      ? item.srcCrop
      : fitImage(item.srcCrop, cropSubW, innerH);
    blit(canvas, srcRender, leftX + Math.floor((cropSubW - srcRender.width) / 2), innerY + Math.floor((innerH - srcRender.height) / 2));

    if (item.resCrop) {
      const resRender = item.resCrop.width <= cropSubW && item.resCrop.height <= innerH
        ? item.resCrop
        : fitImage(item.resCrop, cropSubW, innerH);
      blit(canvas, resRender, rightX + Math.floor((cropSubW - resRender.width) / 2), innerY + Math.floor((innerH - resRender.height) / 2));
    } else {
      drawText(canvas, 'NO RESULT', rightX + 10, innerY + 12, [200, 120, 120], 1);
    }
  }

  await mkdir(resolve(sheetPath, '..'), { recursive: true });
  await writePngRgba(sheetPath, canvas);
}

export interface SummaryRow {
  readonly runKey: string;
  readonly taskId: string;
  readonly category: string;
  readonly plannerProvider: string | null;
  readonly plannerModel: string | null;
  readonly criticProvider?: string | null;
  readonly criticModel?: string | null;
  readonly modelServiceTier: string | null;
  readonly phase: string;
  readonly firstResultSec: number | null;
  readonly totalSec: number;
  readonly paidImageCalls: number;
  readonly imageSpendUsd: number;
  readonly judgeSpendUsd: number;
  readonly totalSpendUsd: number;
  readonly outsideChanged: string;
  readonly gate: string;
  readonly criticLastVerdict: string;
  readonly judgeVerdict: string;
  readonly sheetFile: string;
  readonly oneRoundForecasts?: Readonly<{ kept: number; evaluated: number }>;
}

export function oneRoundForecastCalibration(trajectory: EvalTaskRunRecord['roundTrajectory']): Readonly<{ kept: number; evaluated: number }> {
  const checked = trajectory?.forecasts.filter(forecast => forecast.decision === 'continue' && forecast.additionalRounds === 1
    && (forecast.outcome === 'kept' || forecast.outcome === 'improved' || forecast.outcome === 'missed')) ?? [];
  return { kept: checked.filter(forecast => forecast.outcome === 'kept').length, evaluated: checked.length };
}

export async function buildAllSheetsAndSummary(options: {
  readonly outRoot: string;
  readonly tasksPath: string;
  readonly tasks?: readonly EvalTaskDefinition[];
  readonly runKeys?: ReadonlySet<string>;
}): Promise<readonly SummaryRow[]> {
  const tasks = options.tasks ?? (await loadEvalTasks(options.tasksPath)).tasks;
  const taskMap = new Map(tasks.map(t => [t.id, t] as const));
  const runsDir = join(options.outRoot, 'runs');
  const sheetsDir = join(options.outRoot, 'sheets');
  await mkdir(sheetsDir, { recursive: true });

  const taskOrder = new Map(tasks.map((t, index) => [t.id, index] as const));
  const entries = (await readdir(runsDir)).filter(name => name.endsWith('.json') && (!options.runKeys || options.runKeys.has(name.slice(0, -5)))).sort((a, b) => {
    const ka = a.replace(/\.json$/, '');
    const kb = b.replace(/\.json$/, '');
    const [ta, tagA = ''] = ka.split('__');
    const [tb, tagB = ''] = kb.split('__');
    const oa = taskOrder.get(ta!) ?? 9999;
    const ob = taskOrder.get(tb!) ?? 9999;
    if (oa !== ob) return oa - ob;
    return tagA.localeCompare(tagB) || ka.localeCompare(kb);
  });
  const rows: SummaryRow[] = [];

  for (const name of entries) {
    const record = JSON.parse(await readFile(join(runsDir, name), 'utf8')) as EvalTaskRunRecord;
    const task = taskMap.get(record.taskId) ?? null;
    const sheetFile = `sheets/${record.runKey}-sheet.png`;
    await buildContactSheet({
      record,
      task,
      outRoot: options.outRoot,
      sheetPath: join(options.outRoot, sheetFile),
    });
    const imageSpendUsd = Number((record.settledImageMicros / 1_000_000).toFixed(6));
    const judgeSpendUsd = Number(((record.judge?.settledMicros ?? 0) / 1_000_000).toFixed(6));
    const calibration = oneRoundForecastCalibration(record.roundTrajectory);
    rows.push(Object.freeze({
      runKey: record.runKey,
      taskId: record.taskId,
      category: record.category,
      plannerProvider: record.plannerProvider,
      plannerModel: record.plannerModel,
      ...(record.criticProvider ? { criticProvider: record.criticProvider } : {}),
      ...(record.criticModel ? { criticModel: record.criticModel } : {}),
      modelServiceTier: record.modelServiceTier ?? null,
      phase: record.finalPhase,
      firstResultSec: record.firstResultMs === null ? null : Number((record.firstResultMs / 1000).toFixed(1)),
      totalSec: Number((record.totalMs / 1000).toFixed(1)),
      paidImageCalls: record.paidImageCalls,
      imageSpendUsd,
      judgeSpendUsd,
      totalSpendUsd: Number((imageSpendUsd + judgeSpendUsd).toFixed(6)),
      outsideChanged: outsideChangedSummary(record),
      gate: gateSummary(record),
      criticLastVerdict: lastCriticVerdict(record),
      judgeVerdict: judgeSummary(record),
      ...(calibration.evaluated > 0 ? { oneRoundForecasts: calibration } : {}),
      sheetFile,
    }));
  }

  const lines = [
    '# Image Engine Eval Summary',
    '',
    '| Task | Planner | Phase | First / Total | Paid Calls | Spend (Img + Judge) | Outside Changed | Gate | Critic Last Verdict | Judge | Sheet |',
    '| --- | --- | --- | ---: | ---: | ---: | --- | --- | --- | --- | --- |',
  ];
  for (const r of rows) {
    const plannerBase = `${r.plannerProvider ?? '?'}/${r.plannerModel ?? '?'}${r.modelServiceTier ? ` (${r.modelServiceTier})` : ''}`;
    const distinctCritic = r.criticProvider && (r.criticProvider !== r.plannerProvider || (r.criticModel && r.criticModel !== r.plannerModel));
    const plannerCol = distinctCritic ? `${plannerBase} + critic:${r.criticProvider}/${r.criticModel ?? '?'}` : plannerBase;
    const timeCol = `${r.firstResultSec === null ? '—' : `${r.firstResultSec}s`} / ${r.totalSec}s`;
    const spendCol = `$${r.totalSpendUsd.toFixed(4)} ($${r.imageSpendUsd.toFixed(4)} + $${r.judgeSpendUsd.toFixed(4)})`;
    lines.push(
      `| ${r.runKey} | ${plannerCol} | ${r.phase} | ${timeCol} | ${r.paidImageCalls} | ${spendCol} | ${r.outsideChanged} | ${r.gate} | ${r.criticLastVerdict.replace(/\|/g, '/')} | ${r.judgeVerdict} | \`${r.sheetFile}\` |`,
    );
  }
  const totalImg = rows.reduce((acc, r) => acc + r.imageSpendUsd, 0);
  const totalJudge = rows.reduce((acc, r) => acc + r.judgeSpendUsd, 0);
  const totalCalls = rows.reduce((acc, r) => acc + r.paidImageCalls, 0);
  lines.push('');
  lines.push(`**Totals:** ${rows.length} runs · ${totalCalls} paid image calls · $${(totalImg + totalJudge).toFixed(4)} total ($${totalImg.toFixed(4)} image + $${totalJudge.toFixed(4)} judge).`);
  const forecastChecks = rows.reduce((sum, row) => ({
    kept: sum.kept + (row.oneRoundForecasts?.kept ?? 0),
    evaluated: sum.evaluated + (row.oneRoundForecasts?.evaluated ?? 0),
  }), { kept: 0, evaluated: 0 });
  if (forecastChecks.evaluated > 0) {
    lines.push(`One-round forecasts closed every cited finding in ${forecastChecks.kept}/${forecastChecks.evaluated} reviewed attempts (${(100 * forecastChecks.kept / forecastChecks.evaluated).toFixed(1)}%).`);
  }
  lines.push('');

  await writeFile(join(sheetsDir, 'summary.md'), lines.join('\n'), 'utf8');
  await writeFile(join(sheetsDir, 'summary.json'), JSON.stringify(rows, null, 2) + '\n', 'utf8');
  return rows;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const val = (flag: string): string | null => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] && !args[i + 1]!.startsWith('--') ? args[i + 1]! : null;
  };
  const outRoot = val('--out');
  if (!outRoot) {
    process.stderr.write('Usage: vite-node scripts/engine-eval/sheet.ts -- --out <dir> [--tasks <tasks.json>]\n');
    process.exit(2);
  }
  const tasksPath = val('--tasks') ?? resolve(process.cwd(), 'scripts/engine-eval/tasks.json');
  const rows = await buildAllSheetsAndSummary({ outRoot: resolve(outRoot), tasksPath: resolve(tasksPath) });
  process.stdout.write(`Built ${rows.length} contact sheets and summary under ${join(resolve(outRoot), 'sheets')}\n`);
}

if (!process.env.VITEST && isEntryModule(import.meta.url)) {
  void main();
}
