import { describe, expect, it } from 'vitest';
import { PROJECT_METHOD_COPY, PROJECT_METHOD_LEGACY_REASONS } from '@/lib/automation/project/jobs/projectMethodCopy';
import {
  CONTEXT_FAILED_CHECKS_COPY, CONTEXT_HOLD_REASONS, CONTEXT_LEGACY_STALE_SOURCE_COPY, CONTEXT_OUTCOME_KINDS, CONTEXT_STALE_SOURCE_COPY,
  normalizeHoldReason, type ContextHoldReason,
} from './contextTypes';
import { buildPhotoContext } from './photoContext';
import { buildProjectContext, MAX_CONTEXT_EVENTS, type ProjectContextEvent } from './projectContext';

/** Every raw hold reason found in the run today and its mapping (the lane report carries the same table). */
const RAW_REASONS: ReadonlyArray<readonly [string, ContextHoldReason]> = [
  // projectMethodTypes.ts point-cutout reasons and details.
  ...(['more-than-one-product', 'not-separated', 'low-contrast', 'matte-confidence-unavailable', 'matte-confidence-too-low',
    'edge-disagreement', 'model-unsure', 'split-subject', 'contradicts-classical-mask', 'implausible-subject-size',
    'admitted-matte-required', 'subject-evidence-unavailable', 'subject-prompt-not-found',
    'local-object-model-unavailable', 'person-or-animal'] as const).map(r => [r, r] as const),
  ['not-separated; model-unsure', 'not-separated'],
  ['person-or-animal; local-object-model-unavailable', 'person-or-animal'],
  // methodLocalRunner.ts refuse(...) literals.
  ...(['comparable-tone-evidence-unavailable', 'cropped-at-source-frame', 'duplicate-helper', 'edge-text-or-marks',
    'editing-plan-incomplete', 'empty-subject', 'execution-time-limit', 'invalid-baseline', 'invalid-local-method',
    'invalid-replacement-mark', 'local-capability-mismatch', 'logo-differs', 'logo-residual', 'logo-uncertain',
    'mark-not-on-plain-background', 'mark-not-visible', 'mark-overlap', 'native-tone-node-unavailable',
    'parameter-out-of-range', 'possible-overlay-text', 'reference-profile-required', 'reference-tone-cap-exceeded',
    'reference-white-point-unavailable', 'shadow-policy-conflict', 'source-enlargement-required', 'source-resource-limit',
    'stale-subject-evidence', 'unknown-parameter', 'unsupported-fixed-step', 'unsupported-source-intake', 'margin-text',
    'overlay-text', 'logo-aspect-mismatch', 'internal-method-error',
    // Raster inspection failures.
    'product-body-altered', 'adjacent-text-or-marks', 'detached-ink-islands',
    // Subject, mark and capability refusals.
    'no-subject', 'local-segmenter-unavailable', 'invalid-margin-marks', 'invalid-mark-evidence', 'stale-mark-evidence',
    'capability-mask-not-on-plain-background', 'capability-mask-touched-product', 'capability-invalid-set-summary',
    'capability-output-invalid', 'capability-sandbox-unavailable', 'capability-verdict'] as const).map(r => [r, r] as const),
  ['capability-subject-mask:invalid-excluded-masks', 'capability-subject-mask-invalid-excluded-masks'],
  ['capability-verdict:glass-rim-check', 'capability-verdict'],
  // Required Method checks: `<metric>:<reason>`.
  ['background-residual:outside-method-threshold', 'method-check-failed'],
  ['edge-halo:measurement-unavailable', 'method-check-failed'],
  ['background-residual:glass-sweep', 'method-check-failed'],
  // The prepare step's Copy sentences.
  [PROJECT_METHOD_COPY.staleSource, 'stale-source'],
  // Records saved before the reason was reworded.
  [PROJECT_METHOD_LEGACY_REASONS.staleSource, 'stale-source'],
  [PROJECT_METHOD_COPY.failedChecks, 'failed-checks'],
];

describe('normalizeHoldReason', () => {
  it('maps every raw reason in the table exactly', () => {
    for (const [raw, expected] of RAW_REASONS) expect([raw, normalizeHoldReason(raw)]).toEqual([raw, expected]);
  });

  it('reaches every closed reason except unknown from the table', () => {
    const reached = new Set(RAW_REASONS.map(([, mapped]) => mapped));
    expect(CONTEXT_HOLD_REASONS.filter(reason => reason !== 'unknown' && !reached.has(reason))).toEqual([]);
  });

  it('maps unknown, empty, near-miss and malformed strings to unknown', () => {
    for (const raw of ['', 'unknown-thing', 'mark-overlaps', 'Mark-Overlap', ' mark-overlap', 'mark-overlap ',
      'glass-rim-check', 'capability-verdict:', 'background-residual:too-high', ':outside-method-threshold',
      'nope; model-unsure', 'x'.repeat(600)]) {
      expect([raw, normalizeHoldReason(raw)]).toEqual([raw, 'unknown']);
    }
    expect(normalizeHoldReason(undefined)).toBe('unknown');
    expect(normalizeHoldReason(42)).toBe('unknown');
  });

  it('is idempotent for every closed reason and every raw reason in the table', () => {
    for (const reason of CONTEXT_HOLD_REASONS) {
      expect([reason, normalizeHoldReason(reason)]).toEqual([reason, reason]);
      expect([reason, normalizeHoldReason(normalizeHoldReason(reason))]).toEqual([reason, normalizeHoldReason(reason)]);
    }
    for (const [raw] of RAW_REASONS) {
      expect([raw, normalizeHoldReason(normalizeHoldReason(raw))]).toEqual([raw, normalizeHoldReason(raw)]);
    }
  });

  it('keeps the inlined Copy in step with the project Copy', () => {
    expect(CONTEXT_STALE_SOURCE_COPY).toBe(PROJECT_METHOD_COPY.staleSource);
    expect(CONTEXT_LEGACY_STALE_SOURCE_COPY).toBe(PROJECT_METHOD_LEGACY_REASONS.staleSource);
    expect(CONTEXT_FAILED_CHECKS_COPY).toBe(PROJECT_METHOD_COPY.failedChecks);
  });
});

describe('context record bounds', () => {
  it('caps 1,000 events to the 200 newest', () => {
    const events: ProjectContextEvent[] = Array.from({ length: 1_000 }, (_, i) => ({
      jobId: `job-${i % 7}`, ordinal: i, reason: 'mark-overlap', outcome: i >= 800 ? 'kept' : 'discarded', at: 10_000 + i,
    }));
    const record = buildProjectContext(events, 20_000);
    expect(MAX_CONTEXT_EVENTS).toBe(200);
    expect(record.events).toBe(200);
    expect(record.reasons).toEqual([
      { reason: 'mark-overlap', outcomes: { kept: 200 }, runs: 7, photos: 200, newest: 'kept', newestAt: 10_999 },
    ]);
  });

  it('keeps a full project record under 8 KB and round-trips it through JSON', () => {
    const long = [...CONTEXT_HOLD_REASONS].sort((a, b) => b.length - a.length);
    const events: ProjectContextEvent[] = Array.from({ length: 1_000 }, (_, i) => ({
      jobId: `job-${String(i).padStart(40, '0')}`, ordinal: 4_000 + i, reason: long[i % 16]!,
      outcome: CONTEXT_OUTCOME_KINDS[Math.floor(i / 16) % CONTEXT_OUTCOME_KINDS.length]!, at: 1_800_000_000_000 + i,
    }));
    const record = buildProjectContext(events, 1_900_000_000_000);
    const json = JSON.stringify(record);
    expect(record.reasons.length).toBe(16);
    expect(record.events).toBe(200);
    expect(Object.keys(record.reasons[0]!.outcomes).length).toBe(CONTEXT_OUTCOME_KINDS.length);
    expect(new TextEncoder().encode(json).length).toBeLessThan(8 * 1024);
    expect(JSON.parse(json)).toEqual(record);
    const photo = buildPhotoContext({ nativeWidth: 4000, nativeHeight: 3000, targetWidth: 2000, targetHeight: 2000,
      enlargementLimit: 1.5, evidenceRoute: 'busy-scene', refusalReason: 'model-unsure', confidence: 0.4,
      markEvidence: true, faceEvidence: true, holdReason: 'mark-overlap' });
    expect(JSON.parse(JSON.stringify(photo))).toEqual(photo);
  });
});
