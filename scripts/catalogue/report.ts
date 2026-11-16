import type { MarketplaceReportOutput } from '@/lib/marketplace';
import { summarizeSet } from '@/lib/marketplace';
import type { PlannedImage } from './identity';
import { canonical, hash } from './identity';
import type { PresentationSpec } from './spec';

export interface ExceptionRow {
  imageId: string;
  listingId: string;
  sourceImage: string;
  stage: string;
  reason: string;
  blocking: boolean;
  evidence: unknown;
}

export interface OutputRow {
  size: string;
  path: string;
  sha256: string;
  encoder: unknown;
  evidence: unknown;
}

export interface ImageRow {
  imageId: string;
  listingId: string;
  sourceImage: string;
  originalFilename: string;
  imageOrder: number;
  url: unknown;
  listingSnapshotSha256: string;
  image: PlannedImage['image'];
  fingerprint: string;
  sourceSha256: string | null;
  presentationSpec: PresentationSpec;
  status: 'prepared' | 'held' | 'error';
  complete: boolean;
  outputs: OutputRow[];
  exceptions: ExceptionRow[];
  marketplace: MarketplaceReportOutput | null;
  evidenceDirectory: string;
  timingsMs: Record<string, number>;
  approvedForRelease: boolean;
}

export interface Manifest {
  schema: 'catalogue-manifest-v1';
  localOnly: true;
  providerRequests: 0;
  providerSpend: 0;
  spec: PresentationSpec;
  specSha256: string;
  rows: ImageRow[];
  input: unknown;
  listingSnapshots: Record<string, PlannedImage['listing']>;
}

export function consistency(rows: ImageRow[]): ReturnType<typeof summarizeSet> | null {
  const items = rows.flatMap(row => row.marketplace
    ? [{
        stem: row.imageId,
        metrics: row.marketplace.metrics,
        presetHash: row.marketplace.presetHash,
        layoutHash: hash(canonical({ framing: row.presentationSpec.framing, sizes: row.presentationSpec.sizes })),
      }]
    : []);
  return items.length ? summarizeSet(items) : null;
}

const csvCell = (value: unknown): string => {
  const text = String(value ?? '');
  return '"' + (/^[\s]*[=+@-]/u.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
};

export function manifestCsv(rows: ImageRow[]): string {
  const header = ['listingId', 'imageId', 'imageOrder', 'sourceImage', 'originalFilename', 'url', 'status', 'size', 'output', 'sha256', 'approvedForRelease'];
  return header.join(',') + '\n' + rows.flatMap(row => (row.outputs.length ? row.outputs : [null]).map(output => [
    row.listingId,
    row.imageId,
    row.imageOrder,
    row.sourceImage,
    row.originalFilename,
    row.url,
    row.status,
    output?.size,
    output?.path,
    output?.sha256,
    Boolean(row.approvedForRelease),
  ].map(csvCell).join(','))).join('\n') + '\n';
}

export function nextStep(row: ImageRow): string {
  if (row.status === 'prepared' && row.approvedForRelease) {
    return 'PASS: post-encoding qualification passed; released without review.';
  }
  if (row.status === 'prepared') return 'Review the candidate before using it in a shop.';
  if (row.status === 'held') return 'Inspect the candidate and QC evidence; correct the source or policy, then use --only with this listing ID.';
  const reasons = row.exceptions.map(entry => entry.reason).join(' ');
  if (/cmyk|precision-unsupported|16-bit-unsupported/iu.test(reasons)) {
    return 'Convert a copy locally to an 8-bit sRGB PNG/JPEG with a colour-managed tool, relink it in listings, then rerun with --resume. Originals stay unchanged.';
  }
  if (/ENOENT|source-unavailable|source-unreadable/iu.test(reasons)) {
    return 'Check the image path relative to --assets and restore or relink the missing source; rerun with --resume.';
  }
  if (/source-exceeds|too-large|resolution|memory/iu.test(reasons)) {
    return 'Prepare a smaller local copy within the reported codec limits, relink it in listings, then rerun with --resume.';
  }
  if (/decode|unsupported|png-|jpeg-/iu.test(reasons)) {
    return 'Open the source locally and re-export a valid 8-bit sRGB PNG/JPEG, relink it in listings, then rerun with --resume.';
  }
  return 'Inspect the exception evidence directory, fix the reported stage or source, then rerun with --resume; failed rows are retried.';
}

export function imageSummary(rows: ImageRow[], selected: number, reused: number) {
  return {
    schema: 'catalogue-summary-v1',
    selected,
    reused,
    candidates: rows.reduce((count, row) => count + row.outputs.length, 0),
    prepared: rows.filter(row => row.status === 'prepared').length,
    released: rows.filter(row => row.approvedForRelease).length,
    held: rows.filter(row => row.status === 'held').length,
    errors: rows.filter(row => row.status === 'error').length,
    providerRequests: 0,
    providerSpend: 0,
    timeScope: 'Retained per-image wall time, including prior attempts for reused rows; not this invocation throughput.',
    rows: rows.map(row => ({
      listingId: row.listingId,
      imageId: row.imageId,
      sourceImage: row.sourceImage,
      status: row.status,
      verdict: row.approvedForRelease ? 'PASS' : row.status === 'held' ? 'HELD' : row.status === 'error' ? 'ERROR' : 'PREPARED',
      approvedForRelease: row.approvedForRelease,
      elapsedMs: row.timingsMs.total ?? Object.values(row.timingsMs).reduce((sum, ms) => sum + ms, 0),
      timingsMs: row.timingsMs,
      outputs: row.outputs.map(output => output.path),
      reasons: row.exceptions.map(entry => ({ stage: entry.stage, reason: entry.reason, blocking: entry.blocking })),
      evidenceDirectory: row.evidenceDirectory,
      nextStep: nextStep(row),
    })),
  };
}

export function summary(rows: ImageRow[], selected: number, skipped: number): string {
  const exceptions = rows.flatMap(row => row.exceptions), grouped = new Map<string, number>(), times = new Map<string, number>();
  for (const row of exceptions) grouped.set(row.stage + ': ' + row.reason, (grouped.get(row.stage + ': ' + row.reason) ?? 0) + 1);
  for (const row of rows) {
    for (const [stage, ms] of Object.entries(row.timingsMs)) {
      if (stage !== 'total') times.set(stage, (times.get(stage) ?? 0) + ms);
    }
  }
  const set = consistency(rows);
  const released = rows.filter(row => row.approvedForRelease).length;
  const releaseNote = released > 0
    ? `${released} PASS outputs released without review after post-encoding qualification; HELD outputs require review. No document Keep or customer publication occurred. Provider requests: 0; provider spend: 0.`
    : 'Candidates require visual review. No document Keep or customer publication occurred. Provider requests: 0; provider spend: 0.';

  return [
    '# Catalogue preparation', '',
    `${new Set(rows.map(row => row.listingId)).size} listings; ${rows.length} image rows; ${rows.reduce((n, row) => n + row.outputs.length, 0)} candidate outputs.`,
    `${rows.filter(row => row.status === 'prepared').length} prepared (${released} released PASS); ${rows.filter(row => row.status === 'held').length} held; ${rows.filter(row => row.status === 'error').length} errors.`,
    `${selected} images selected this invocation; ${skipped} reused unchanged.`,
    releaseNote, '',
    '## Stage time', '', 'Retained row wall time, including earlier work on reused rows; not CPU time or a throughput guarantee.', '',
    '| Stage | Seconds |', '| --- | ---: |', ...[...times].map(([stage, ms]) => `| ${stage} | ${(ms / 1000).toFixed(3)} |`), '',
    '## Per image', '', 'summary.json checkpoints status, wall time, reasons and next steps after each completed image. Reused rows retain their original times.', '',
    '| Listing | Source | Status | Seconds | Reason | Next step |', '| --- | --- | --- | ---: | --- | --- |',
    ...imageSummary(rows, selected, skipped).rows.map(row => [
      row.listingId,
      row.sourceImage,
      row.status,
      (row.elapsedMs / 1000).toFixed(3),
      row.reasons.map(reason => reason.stage + ': ' + reason.reason).join('; ') || 'No exceptions',
      row.nextStep,
    ].map(cell => String(cell).replaceAll('|', '/').replaceAll('\n', ' ')).join(' | ')).map(row => '| ' + row + ' |'), '',
    '## Exceptions', '', ...([...grouped].map(([reason, count]) => `- ${count}: ${reason.replaceAll('\n', ' ')}`)), ...(exceptions.length ? [] : ['None.']), '',
    '## Cross-image consistency', '',
    set ? `Marketplace pre-mark/pre-JPEG measurements on ${set.count} images: background identical by the matte-defined check: ${set.backgroundIdentical}; layout policy identical: ${set.layoutHashIdentical}; ${set.outliers.length} layout/groundline outliers.` : 'No marketplace output measurements available.',
    'See consistency.json for background deviants, fill/centre/groundline medians and median absolute deviations, and image IDs for outliers. A matte that includes clutter can pass its background check.', '',
    '## Not checked', '',
    'Badges, watermarks, title/picture mismatch, missing product parts, product-colour fidelity, and semantic correctness are unchecked.', '',
  ].join('\n');
}
