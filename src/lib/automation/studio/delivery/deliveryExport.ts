/**
 * The delivery export queue (DT7).
 *
 * This is the shipped project batch-export machinery pointed at a delivery
 * manifest: the same de-collision rule (`planUniqueExportNames`), the same
 * collect-failures-and-keep-going control flow, the same injected `resolveFile`
 * and `download` side effects so nothing here touches IndexedDB or the DOM.
 *
 * The one thing it adds is a refusal the project batch does not need: a
 * deliverable whose manifest entry is `refused` was never produced, so there are
 * no bytes to write, and a queue that "exported" it — by falling back to the
 * primary render, or by writing an empty file — would put a file on disk under a
 * poster's name that is not that poster. Refused entries are skipped and counted
 * as failures with their reason, which is what the summary then reports.
 *
 * A `failing` deliverable, by contrast, IS exported. Failing means it was
 * measured and something is wrong with it; the person asked for it, the manifest
 * says what is wrong, and withholding the file would be this module deciding
 * something is not good enough to hand over.
 */
import {
  planUniqueExportNames,
  type BatchExportFailure,
  type BatchExportPlanEntry,
  type BatchExportSummary,
} from '@/lib/library/batchExport';
import type { DeliverableClassIdV1 } from './deliverableCatalogue';
import type { DeliveryFormatIdV1, DeliveryManifestV1 } from './productionManifest';

export const DELIVERY_EXPORT_V1 = 'delivery-export-v1' as const;

/** File extension per format. Closed, so an unhandled format is a compile error. */
export const DELIVERY_FORMAT_EXTENSIONS_V1: Readonly<Record<DeliveryFormatIdV1, string>> = Object.freeze({
  png: '.png',
  jpeg: '.jpg',
  webp: '.webp',
  avif: '.avif',
  tiff: '.tiff',
  bmp: '.bmp',
  pdf: '.pdf',
  svg: '.svg',
  'tokens-json': '.tokens.json',
  'tokens-css': '.tokens.css',
});

export interface DeliveryExportEntryV1 extends BatchExportPlanEntry {
  readonly classId: DeliverableClassIdV1;
  readonly label: string;
  /** False when the manifest says this deliverable was never produced. */
  readonly exportable: boolean;
}

/**
 * Name every deliverable in a manifest, preserving manifest order.
 *
 * The class id is the naming subject rather than the human label: it is stable,
 * kebab-cased and already unique, so `poster_a3_proof.pdf` stays the same file
 * name when somebody rewords a label. The label rides along for the UI.
 */
export function planDeliveryExportV1(
  manifest: DeliveryManifestV1,
  format: DeliveryFormatIdV1,
): readonly DeliveryExportEntryV1[] {
  const named = planUniqueExportNames(
    manifest.entries.map((entry) => ({ id: entry.classId, title: entry.classId.replaceAll('-', '_') })),
    DELIVERY_FORMAT_EXTENSIONS_V1[format],
  );
  return Object.freeze(named.map((entry, index) => {
    const source = manifest.entries[index]!;
    return Object.freeze({
      id: entry.id,
      title: entry.title,
      fileName: entry.fileName,
      classId: source.classId,
      label: source.label,
      exportable: source.status !== 'refused',
    });
  }));
}

/** Injected side effects, mirroring `ProjectExportDeps`. */
export interface DeliveryExportDepsV1 {
  /** Resolve one deliverable to a downloadable file, or `null` when its bytes are unavailable. */
  readonly resolveFile: (entry: DeliveryExportEntryV1) => Promise<File | null>;
  readonly download: (file: File, fileName: string) => void;
}

/**
 * Export every exportable deliverable in order, collecting per-deliverable
 * failures instead of aborting the batch. The returned summary counts EVERY
 * manifest entry in `total`, including the refused ones, so "3 of 5" cannot be
 * read as "there were only 3".
 */
export async function runDeliveryExportV1(
  manifest: DeliveryManifestV1,
  format: DeliveryFormatIdV1,
  deps: DeliveryExportDepsV1,
): Promise<BatchExportSummary> {
  const plan = planDeliveryExportV1(manifest, format);
  const failed: BatchExportFailure[] = [];
  let succeeded = 0;

  for (const entry of plan) {
    if (!entry.exportable) {
      failed.push({
        id: entry.classId,
        title: entry.label,
        reason: 'This deliverable was refused and never produced, so there is nothing to export.',
      });
      continue;
    }
    try {
      const file = await deps.resolveFile(entry);
      if (!file) {
        failed.push({ id: entry.classId, title: entry.label, reason: 'The deliverable’s pixels could not be read.' });
        continue;
      }
      deps.download(file, entry.fileName);
      succeeded += 1;
    } catch (error) {
      failed.push({
        id: entry.classId,
        title: entry.label,
        reason: error instanceof Error ? error.message : 'Export failed.',
      });
    }
  }

  return { total: plan.length, succeeded, failed };
}

/**
 * One-line summary. Deliberately does NOT say "delivered": a file written is not
 * a deliverable that passed, and the manifest is where that question is answered.
 */
export function summariseDeliveryExportV1(summary: BatchExportSummary): string {
  if (summary.total === 0) return 'There are no deliverables to export.';
  // "All of them succeeded" is `succeeded === total`, NOT "nothing was recorded
  // as failing". An empty failure list on its own also describes a run that wrote
  // nothing and noticed nothing, and this sentence would then announce a complete
  // delivery that does not exist. Asked what it would say if the queue were
  // broken, the weaker test answers "Exported all 3 deliverables."
  if (summary.failed.length === 0 && summary.succeeded === summary.total) {
    return summary.total === 1
      ? 'Exported 1 deliverable.'
      : `Exported all ${summary.total.toString()} deliverables.`;
  }
  if (summary.succeeded === 0) {
    return summary.total === 1
      ? 'Could not export the deliverable.'
      : `Could not export any of the ${summary.total.toString()} deliverables.`;
  }
  return `Exported ${summary.succeeded.toString()} of ${summary.total.toString()} deliverables. `
    + `${summary.failed.length.toString()} could not be exported.`;
}
