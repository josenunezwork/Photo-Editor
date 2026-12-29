import type { EncodeOptions } from '@/lib/export/exportFormats';
import { exportResizeDimensions } from '@/lib/export/exportOptions';
import { longestExportSide } from '@/lib/export/exportSizeLimits';
import { resolveBatchExportLongEdgePx, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';

type OutputOutcome = 'unchanged' | 'reduced' | 'padded' | 'reduced-and-padded' | 'enlarged' | 'enlarged-and-padded';

interface PlannedOutput {
  readonly resize?: EncodeOptions['resize'];
  readonly padToSquare?: number;
  readonly padToCanvas?: NonNullable<BatchExportSettings['canvas']>;
  readonly width: number;
  readonly height: number;
  readonly outcome: OutputOutcome;
  /** The file format, not the chosen size, made this photo smaller. */
  readonly formatLimited?: true;
}

export function plannedBatchExportOutput(width: number, height: number, settings: BatchExportSettings): PlannedOutput {
  if (settings.canvas) return canvasOutput(width, height, settings.canvas);
  if (settings.fitBy === 'width') return widthFitOutput(width, height, settings);
  const target = resolveBatchExportLongEdgePx(settings);
  const limit = longestExportSide([settings.format]);
  const longEdge = Math.max(width, height);
  const formatLimited = longEdge > limit && (target === null || target > limit);
  const cap = formatLimited ? limit : target;
  const squareEdge = settings.longEdgePreset === 'square' ? target : null;
  const reducing = cap !== null && longEdge > cap;
  const enlarging = !reducing && squareEdge !== null && settings.enlargeToSquare === true && longEdge < squareEdge;
  const resize: EncodeOptions['resize'] = reducing
    ? { mode: 'long-edge', value: cap }
    : enlarging
      ? { mode: 'long-edge', value: squareEdge }
      : undefined;
  const fitted = resize ? exportResizeDimensions(width, height, resize) : { width, height };
  const padded = squareEdge !== null && (fitted.width !== squareEdge || fitted.height !== squareEdge);
  const outcome: OutputOutcome = reducing
    ? (padded ? 'reduced-and-padded' : 'reduced')
    : enlarging
      ? (padded ? 'enlarged-and-padded' : 'enlarged')
      : (padded ? 'padded' : 'unchanged');

  return {
    ...(squareEdge === null ? fitted : { width: squareEdge, height: squareEdge, padToSquare: squareEdge }),
    ...(resize ? { resize } : {}),
    ...(formatLimited ? { formatLimited } : {}),
    outcome,
  };
}

/** The photo scaled to `target` wide (never enlarged), keeping its shape while still respecting the format's side limit. */
function widthFitOutput(width: number, height: number, settings: BatchExportSettings): PlannedOutput {
  const target = resolveBatchExportLongEdgePx(settings);
  const limit = longestExportSide([settings.format]);
  const scaled = target !== null && width > target
    ? { width: target, height: Math.max(1, Math.round(height * (target / width))) }
    : { width, height };
  if (Math.max(scaled.width, scaled.height) > limit) {
    const resize: EncodeOptions['resize'] = { mode: 'long-edge', value: limit };
    return { ...exportResizeDimensions(width, height, resize), resize, formatLimited: true, outcome: 'reduced' };
  }
  if (target !== null && width > target) {
    return { ...scaled, resize: { mode: 'pixels', ...scaled }, outcome: 'reduced' };
  }
  return { width, height, outcome: 'unchanged' };
}

/** The photo fitted inside the canvas, never enlarged, then centred on it: every file is exactly the canvas. */
function canvasOutput(width: number, height: number, canvas: NonNullable<BatchExportSettings['canvas']>): PlannedOutput {
  const scale = Math.min(1, canvas.width / width, canvas.height / height);
  const fitted = {
    width: Math.min(canvas.width, Math.max(1, Math.round(width * scale))),
    height: Math.min(canvas.height, Math.max(1, Math.round(height * scale))),
  };
  const padded = fitted.width !== canvas.width || fitted.height !== canvas.height;
  return {
    width: canvas.width, height: canvas.height, padToCanvas: canvas,
    ...(scale < 1 ? { resize: { mode: 'pixels' as const, ...fitted } } : {}),
    outcome: padded ? (scale < 1 ? 'reduced-and-padded' : 'padded') : (scale < 1 ? 'reduced' : 'unchanged'),
  };
}

interface DimensionBucket {
  width: number;
  height: number;
  count: number;
}

export interface BatchExportOutputSummary {
  readonly total: number;
  readonly known: number;
  readonly unknown: number;
  readonly target: number | null;
  readonly outcomes: Readonly<Record<OutputOutcome, number>>;
  readonly buckets: readonly Readonly<DimensionBucket>[];
  readonly smaller: number;
  readonly largestEnlargeFactor: number;
  readonly enlargeToSquare: boolean;
}

export function summarizeBatchExportOutput(
  refs: readonly Pick<LibraryDocumentRef, 'width' | 'height'>[],
  settings: BatchExportSettings,
  { originalsUnknown }: { originalsUnknown: boolean },
): BatchExportOutputSummary {
  const outcomes: Record<OutputOutcome, number> = {
    unchanged: 0, reduced: 0, padded: 0, 'reduced-and-padded': 0, enlarged: 0, 'enlarged-and-padded': 0,
  };
  const buckets = new Map<string, DimensionBucket>();
  const target = resolveBatchExportLongEdgePx(settings);
  let known = 0;
  let smaller = 0;
  let largestEnlargeFactor = 1;
  if (!originalsUnknown) {
    for (const { width, height } of refs) {
      if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1) continue;
      const output = plannedBatchExportOutput(width, height, settings);
      const key = `${output.width}:${output.height}`;
      const bucket = buckets.get(key);
      if (bucket) bucket.count += 1;
      else buckets.set(key, { width: output.width, height: output.height, count: 1 });
      outcomes[output.outcome] += 1;
      known += 1;
      const refSide = settings.fitBy === 'width' ? width : Math.max(width, height);
      if (!settings.canvas && target !== null && refSide < target) {
        smaller += 1;
        largestEnlargeFactor = Math.max(largestEnlargeFactor, target / refSide);
      }
    }
  }
  return {
    total: refs.length,
    known,
    unknown: refs.length - known,
    target,
    outcomes,
    buckets: [...buckets.values()].sort((left, right) =>
      right.count - left.count || left.width - right.width || left.height - right.height),
    smaller,
    largestEnlargeFactor,
    enlargeToSquare: !settings.canvas && settings.longEdgePreset === 'square' && settings.enlargeToSquare === true,
  };
}
