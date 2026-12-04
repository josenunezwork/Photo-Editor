import type { EncodeOptions } from '@/lib/export/encode';
import { exportResizeDimensions } from '@/lib/export/exportOptions';
import { resolveBatchExportLongEdgePx, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';

type OutputOutcome = 'unchanged' | 'reduced' | 'padded' | 'reduced-and-padded';

interface PlannedOutput {
  readonly resize?: EncodeOptions['resize'];
  readonly padToSquare?: number;
  readonly width: number;
  readonly height: number;
  readonly outcome: OutputOutcome;
}

export function plannedBatchExportOutput(width: number, height: number, settings: BatchExportSettings): PlannedOutput {
  const target = resolveBatchExportLongEdgePx(settings);
  const resize: EncodeOptions['resize'] = target !== null && Math.max(width, height) > target
    ? { mode: 'long-edge', value: target }
    : undefined;
  const fitted = resize ? exportResizeDimensions(width, height, resize) : { width, height };
  const squareEdge = settings.longEdgePreset === 'square' ? target : null;
  const padded = squareEdge !== null && (fitted.width !== squareEdge || fitted.height !== squareEdge);
  const outcome = padded ? (resize ? 'reduced-and-padded' : 'padded') : (resize ? 'reduced' : 'unchanged');

  return {
    ...(squareEdge === null ? fitted : { width: squareEdge, height: squareEdge, padToSquare: squareEdge }),
    ...(resize ? { resize } : {}),
    outcome,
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
}

export function summarizeBatchExportOutput(
  refs: readonly Pick<LibraryDocumentRef, 'width' | 'height'>[],
  settings: BatchExportSettings,
  { originalsUnknown }: { originalsUnknown: boolean },
): BatchExportOutputSummary {
  const outcomes = { unchanged: 0, reduced: 0, padded: 0, 'reduced-and-padded': 0 };
  const buckets = new Map<string, DimensionBucket>();
  let known = 0;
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
    }
  }
  return {
    total: refs.length,
    known,
    unknown: refs.length - known,
    target: resolveBatchExportLongEdgePx(settings),
    outcomes,
    buckets: [...buckets.values()].sort((left, right) =>
      right.count - left.count || left.width - right.width || left.height - right.height),
  };
}
