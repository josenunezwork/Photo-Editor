/**
 * One export in two sizes. It runs as an export with two presets nobody saved: the settings as they are, and the same
 * with another size, each into a folder named after its size.
 */
import { readRememberedSeveralPresetIds, type BatchExportPreset } from '@/lib/library/batchExportPresets';
import { clampBatchExportLongEdgePx, MIN_BATCH_EXPORT_LONG_EDGE_PX, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { BatchExportResume } from '@/lib/library/batchExportNamePlanner';

/** No saved preset has such an id, so a record of the export tells the two apart. */
const SIZE_ID = 'size:';
const FIRST_ID = `${SIZE_ID}first`;

/** The size the export writes for a typed one: a square has a lower limit than a long edge. */
export const writtenEdge = (edge: number, { longEdgePreset }: Pick<BatchExportSettings, 'longEdgePreset'>): number =>
  clampBatchExportLongEdgePx(edge, longEdgePreset === 'square');

/** The longest side a photo gets, or null for its full size. */
export function exportEdgeOf(settings: Pick<BatchExportSettings, 'customLongEdgePx' | 'longEdgePreset'>): number | null {
  const { customLongEdgePx, longEdgePreset } = settings;
  return longEdgePreset === 'full' ? null : longEdgePreset === 'custom' || longEdgePreset === 'square' ? writtenEdge(customLongEdgePx, settings) : Number(longEdgePreset);
}

/** A size worth having beside the first: the usual web size, or half of a first one that is no larger. */
export function suggestedSecondEdge(settings: BatchExportSettings): number {
  const first = exportEdgeOf(settings), half = Math.round((first ?? 0) / 2);
  return first === null || first > 1200 || half < MIN_BATCH_EXPORT_LONG_EDGE_PX ? 1200 : half;
}

const sizeName = (edge: number | null): string => (edge === null ? 'Full size' : `${edge.toString()} px`);

export function twoSizePresets(settings: BatchExportSettings, secondEdge: number): readonly BatchExportPreset[] {
  const isSquare = settings.longEdgePreset === 'square';
  return [
    { id: FIRST_ID, name: sizeName(exportEdgeOf(settings)), settings },
    { id: `${SIZE_ID}${secondEdge.toString()}`, name: sizeName(secondEdge), settings: { ...settings, longEdgePreset: isSquare ? 'square' : 'custom', customLongEdgePx: secondEdge } },
  ];
}

export const isTwoSizeExport = (resume: BatchExportResume | undefined): boolean => resume?.presets?.some(({ id }) => id === FIRST_ID) ?? false;

/** The second size among the ids an export ran with, or null when it had one size or saved presets. */
export function secondEdgeOf(ids: readonly string[]): number | null {
  if (!ids.includes(FIRST_ID)) return null;
  const edge = Number(ids.find(id => id.startsWith(SIZE_ID) && id !== FIRST_ID)?.slice(SIZE_ID.length));
  return Number.isSafeInteger(edge) && edge > 0 ? edge : null;
}

/** The second size of an export that is being finished, or null when it had one size. */
export const resumedSecondEdge = (resume: BatchExportResume | undefined): number | null => secondEdgeOf(resume?.presets?.map(({ id }) => id) ?? []);

/** The second size the dialog opens with: that of the export being finished, else that of this project's last export. */
export function startingSecondEdge(resume: BatchExportResume | undefined, projectId: string | undefined): number | null {
  if (resume) return resumedSecondEdge(resume);
  return projectId ? secondEdgeOf(readRememberedSeveralPresetIds(projectId)) : null;
}
