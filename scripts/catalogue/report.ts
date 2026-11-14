import type { MarketplaceReportOutput } from '@/lib/marketplace';
import { summarizeSet } from '@/lib/marketplace';
import type { PlannedImage } from './identity';
import { hash, canonical } from './identity';
import type { PresentationSpec } from './spec';

export interface ExceptionRow { imageId: string; listingId: string; sourceImage: string; stage: string; reason: string; blocking: boolean; evidence: unknown }
export interface OutputRow { size: string; path: string; sha256: string; encoder: unknown; evidence: unknown }
export interface ImageRow {
  imageId: string; listingId: string; sourceImage: string; originalFilename: string; imageOrder: number;
  url: unknown; listingSnapshotSha256: string; image: PlannedImage['image']; fingerprint: string; sourceSha256: string | null;
  presentationSpec: PresentationSpec;
  status: 'prepared' | 'held' | 'error'; complete: boolean; outputs: OutputRow[]; exceptions: ExceptionRow[];
  marketplace: MarketplaceReportOutput | null; evidenceDirectory: string; timingsMs: Record<string, number>; approvedForRelease: false;
}
export interface Manifest {
  schema: 'catalogue-manifest-v1'; localOnly: true; providerRequests: 0; providerSpend: 0;
  spec: PresentationSpec; specSha256: string; rows: ImageRow[]; input: unknown; listingSnapshots: Record<string, PlannedImage['listing']>;
}

export function consistency(rows: ImageRow[]): ReturnType<typeof summarizeSet> | null {
  const items = rows.flatMap(row => row.marketplace ? [{ stem: row.imageId, metrics: row.marketplace.metrics, presetHash: row.marketplace.presetHash, layoutHash: hash(canonical({ framing: row.presentationSpec.framing, sizes: row.presentationSpec.sizes })) }] : []);
  return items.length ? summarizeSet(items) : null;
}
const csvCell = (value: unknown): string => {
  const text = String(value ?? '');
  return '"' + (/^[\s]*[=+@-]/u.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
};
export function manifestCsv(rows: ImageRow[]): string {
  const header = ['listingId', 'imageId', 'imageOrder', 'sourceImage', 'originalFilename', 'url', 'status', 'size', 'output', 'sha256', 'approvedForRelease'];
  return header.join(',') + '\n' + rows.flatMap(row => (row.outputs.length ? row.outputs : [null]).map(output => [row.listingId, row.imageId, row.imageOrder, row.sourceImage, row.originalFilename, row.url, row.status, output?.size, output?.path, output?.sha256, false].map(csvCell).join(','))).join('\n') + '\n';
}
export function summary(rows: ImageRow[], selected: number, skipped: number): string {
  const exceptions = rows.flatMap(row => row.exceptions), grouped = new Map<string, number>(), times = new Map<string, number>();
  for (const row of exceptions) grouped.set(row.stage + ': ' + row.reason, (grouped.get(row.stage + ': ' + row.reason) ?? 0) + 1);
  for (const row of rows) for (const [stage, ms] of Object.entries(row.timingsMs)) times.set(stage, (times.get(stage) ?? 0) + ms);
  const set = consistency(rows);
  return ['# Catalogue preparation', '',
    `${new Set(rows.map(row => row.listingId)).size} listings; ${rows.length} image rows; ${rows.reduce((n, row) => n + row.outputs.length, 0)} candidate outputs.`,
    `${rows.filter(row => row.status === 'prepared').length} prepared; ${rows.filter(row => row.status === 'held').length} held; ${rows.filter(row => row.status === 'error').length} errors.`,
    `${selected} images selected this invocation; ${skipped} reused unchanged.`,
    'Candidates require visual review. No document Keep or customer publication occurred. Provider requests: 0; provider spend: 0.', '',
    '## Stage time', '', 'Retained row wall time, including earlier work on reused rows; not CPU time or a throughput guarantee.', '',
    '| Stage | Seconds |', '| --- | ---: |', ...[...times].map(([stage, ms]) => `| ${stage} | ${(ms / 1000).toFixed(3)} |`), '',
    '## Exceptions', '', ...([...grouped].map(([reason, count]) => `- ${count}: ${reason.replaceAll('\n', ' ')}`)), ...(exceptions.length ? [] : ['None.']), '',
    '## Cross-image consistency', '',
    set ? `Marketplace pre-mark/pre-JPEG measurements on ${set.count} images: background identical by the matte-defined check: ${set.backgroundIdentical}; layout policy identical: ${set.layoutHashIdentical}; ${set.outliers.length} layout/groundline outliers.` : 'No marketplace output measurements available.',
    'See consistency.json for background deviants, fill/centre/groundline medians and median absolute deviations, and image IDs for outliers. A matte that includes clutter can pass its background check.', '',
    '## Not checked', '',
    'Badges, watermarks, title/picture mismatch, missing product parts, product-colour fidelity, and semantic correctness are unchecked. Tone is unchanged with stage none. Post-mark and post-JPEG background/halo/colour consistency are unchecked. Numerical QC is not shop approval.', '',
  ].join('\n');
}
