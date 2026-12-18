import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectHoldGlyphFamily } from '@/ui/projects/projectHoldGlyphs';
import { NEED_YOU_REASON_COPY, type NeedYouReasonKind } from './needYouCopy';

/** Minimum photo identity needed by the pure grouper and row; `LibraryDocumentRef` satisfies it directly. */
export interface NeedYouPhotoRef {
  readonly id: string;
}

export interface NeedYouHeldPhoto<T extends NeedYouPhotoRef = LibraryDocumentRef> {
  readonly ref: T;
  /** Canonical group kind, raw run hold token, or unknown reason string. */
  readonly reason: string | null | undefined;
  /** Run order for this photo; when omitted, input array order is used. */
  readonly ordinal?: number;
}

export interface NeedYouGroup<T extends NeedYouPhotoRef = LibraryDocumentRef> {
  /** Canonical reason key (`'other-check'` for any unknown reason), ready for `AskProjectArrival`. */
  readonly reason: NeedYouReasonKind;
  /** Plain-English group heading of at most four words. */
  readonly label: string;
  /** Shared 12 px hold glyph family from `projectHoldGlyphs.tsx`. */
  readonly glyph: ProjectHoldGlyphFamily;
  /** Held photos in this group, ordered by run order. */
  readonly refs: readonly T[];
}

const KNOWN_REASONS: ReadonlySet<string> = new Set(Object.keys(NEED_YOU_REASON_COPY));

const RAW_TOKEN_TO_REASON: ReadonlyMap<string, NeedYouReasonKind> = new Map<string, NeedYouReasonKind>([
  ['source-enlargement-required', 'would-enlarge'],
  ['cropped-at-source-frame', 'cropped-at-edge'],
  ['more-than-one-product', 'multiple-products'],
  ['incomplete-pair', 'multiple-products'],
  ['person-or-animal', 'person-or-animal'],
  ['overlay-text', 'overlay-text'],
  ['possible-overlay-text', 'possible-overlay-text'],
  ['margin-text', 'margin-text'],
  ['edge-text-or-marks', 'edge-text-or-marks'],
  ['adjacent-text-or-marks', 'adjacent-text-or-marks'],
  ['mark-overlap', 'logo-overlap'],
  ...[
    'mark-not-found', 'logo-uncertain', 'logo-differs', 'logo-aspect-mismatch', 'logo-residual',
    'mark-not-on-plain-background', 'mark-not-visible', 'invalid-replacement-mark', 'mark-check-failed',
  ].map(token => [token, 'logo-check'] as const),
  ['detached-ink-islands', 'background-check'],
  ['low-contrast', 'low-contrast'],
  ...[
    'not-separated', 'matte-confidence-unavailable', 'matte-confidence-too-low', 'edge-disagreement',
    'model-unsure', 'split-subject', 'contradicts-classical-mask', 'implausible-subject-size',
    'admitted-matte-required',
  ].map(token => [token, 'outline-uncertain'] as const),
  ...['no-subject', 'empty-subject', 'subject-prompt-not-found', 'subject-evidence-unavailable']
    .map(token => [token, 'no-product-found'] as const),
  ...['comparable-tone-evidence-unavailable', 'reference-white-point-unavailable', 'reference-tone-cap-exceeded']
    .map(token => [token, 'tone-check'] as const),
  ...['stale-sample', 'stale-subject-evidence', 'stale-mark-evidence', 'invalid-mark-evidence', 'stale-source']
    .map(token => [token, 'source-changed'] as const),
  ...['source-resource-limit', 'unsupported-source-intake', 'source-unavailable', 'execution-time-limit', 'internal-method-error']
    .map(token => [token, 'source-unreadable'] as const),
]);

const METRIC_TO_REASON: ReadonlyMap<string, NeedYouReasonKind> = new Map<string, NeedYouReasonKind>([
  ['subject-position', 'framing-check'],
  ['subject-fill', 'framing-check'],
  ['source-preservation', 'framing-check'],
  ['background-evenness', 'background-check'],
  ['background-residual', 'background-check'],
  ['tone-clipping', 'tone-check'],
  ['output-size', 'output-size-check'],
]);

/**
 * Maps a canonical group kind or raw run hold token to its `NeedYouReasonKind`. Unknown or blank reasons map to
 * `'other-check'` so callers never show internal codes and `AskProjectArrival` always receives a recognised kind.
 */
export function resolveNeedYouReason(reason: string | null | undefined): NeedYouReasonKind {
  const trimmed = reason?.trim() ?? '';
  if (!trimmed) return 'other-check';
  if (KNOWN_REASONS.has(trimmed)) return trimmed as NeedYouReasonKind;
  if (trimmed.startsWith('capability-')) return 'capability-held';
  // `<head>; <detail>` carries the most specific hold token last.
  for (const token of trimmed.split('; ').reverse()) {
    const mapped = RAW_TOKEN_TO_REASON.get(token);
    if (mapped) return mapped;
  }
  const metric = METRIC_TO_REASON.get(trimmed.split(':')[0] ?? '');
  if (metric) return metric;
  return 'other-check';
}

/**
 * Groups held photos by canonical reason: largest group first (ties by earliest run order), and run order inside
 * each group. Pure and non-mutating; returns an empty array when no photos are held.
 */
export function groupNeedYouPhotos<T extends NeedYouPhotoRef = LibraryDocumentRef>(
  held: readonly NeedYouHeldPhoto<T>[],
): readonly NeedYouGroup<T>[] {
  if (held.length === 0) return [];
  const buckets = new Map<NeedYouReasonKind, {
    firstOrder: number;
    firstIndex: number;
    entries: { ref: T; order: number; index: number }[];
  }>();

  for (let index = 0; index < held.length; index += 1) {
    const item = held[index]!;
    const order = typeof item.ordinal === 'number' && Number.isFinite(item.ordinal) ? item.ordinal : index;
    const reason = resolveNeedYouReason(item.reason);
    const existing = buckets.get(reason);
    if (existing) {
      existing.entries.push({ ref: item.ref, order, index });
      if (order < existing.firstOrder) existing.firstOrder = order;
    } else {
      buckets.set(reason, { firstOrder: order, firstIndex: index, entries: [{ ref: item.ref, order, index }] });
    }
  }

  return [...buckets.entries()]
    .sort(([, left], [, right]) =>
      right.entries.length - left.entries.length
      || left.firstOrder - right.firstOrder
      || left.firstIndex - right.firstIndex)
    .map(([reason, bucket]): NeedYouGroup<T> => {
      const { label, glyph } = NEED_YOU_REASON_COPY[reason];
      const refs = [...bucket.entries]
        .sort((left, right) => left.order - right.order || left.index - right.index)
        .map(entry => entry.ref);
      return { reason, label, glyph, refs };
    });
}
