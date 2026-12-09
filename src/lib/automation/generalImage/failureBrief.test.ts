import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FAILURE_BRIEF_AVOID,
  FAILURE_BRIEF_CODES,
  FAILURE_BRIEF_INLINE_REASONS,
  FAILURE_BRIEF_MAX_CHARS,
  FAILURE_BRIEF_MAX_COUNT,
  FAILURE_BRIEF_SHARED_REASONS,
  FAILURE_BRIEF_SOURCES,
  buildFailureBrief,
  buildRepairFailureBrief,
  classifyFailureReason,
  classifyFailureSource,
  serializeFailureBrief,
  type FailureBriefFinding,
  type FailureBriefTraceEvent,
} from './failureBrief';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import { GENERAL_IMAGE_DONOR_PHASE_REFUSAL } from './layerSourceProtocol';
import type { Attempt } from './layerProgramTypes';

let nextId = 0;
const attempt = (sourceKind: string, outcome: Attempt['outcome'], reason?: string, rung = sourceKind): Attempt => ({
  attemptId: `att-${nextId++}`, layerId: 'remove-specks', rung, sourceKind, outcome, ...(reason === undefined ? {} : { reason }), costMicros: 0,
});
const review = (primitive: FailureBriefFinding['primitive'], about: FailureBriefFinding['about']): FailureBriefFinding & { note: string } =>
  ({ from: 'review', primitive, about, note: 'critic prose that must never reach the brief' });

// Shape of the saved repair loop where two texture findings and one missed target were folded into one `cannot`.
const mugLikeAttempts: readonly Attempt[] = [
  attempt('source:op:remove-mark', 'refused', 'The available methods could not establish a supported removal.'),
  attempt('source:inpaint:donor', 'refused', 'No verified same-photo donor patch was available for the masked region.'),
  attempt('source:inpaint:lama', 'applied'),
  attempt('source:generative', 'superseded', COPY.markRemovalRepairRegressed, 'model:repair-layer'),
  attempt('model:repair-layer', 'cannot-meet', 'generative editing is unavailable'),
];
const mugLikeFindings: readonly FailureBriefFinding[] = [
  review('surface', 'what'),
  review('surface', 'what'),
  review('edit-effect', 'where'),
  { from: 'measured', primitive: 'edit-effect', about: 'what' },
];
const mugLikeTrace: readonly FailureBriefTraceEvent[] = [
  { admitted: true, gate: null },
  { admitted: false, gate: null },
];

// Shape of the saved loop where donor and lama touch-ups repeated after the paid draft was superseded.
const sneakerLikeAttempts: readonly Attempt[] = [
  attempt('source:op:remove-mark', 'refused', 'The mark boundary crosses a different surface.'),
  attempt('source:generative', 'superseded', 'The paid patch did not improve the checked removal.'),
  attempt('source:inpaint:donor', 'superseded', 'The repair did not improve the reviewed draft.', 'host:touch-up-over'),
  attempt('source:inpaint:lama', 'superseded', 'The repair did not improve the reviewed draft.', 'host:touch-up-over:fallback'),
  attempt('source:inpaint:donor', 'superseded', 'The repair did not improve the reviewed draft.', 'host:touch-up-over'),
  attempt('source:inpaint:lama', 'superseded', 'The repair did not improve the reviewed draft.', 'host:touch-up-over:fallback'),
  attempt('model:repair-layer', 'cannot-meet', 'The ghost outline cannot be removed further.'),
];

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map(rest => [item, ...rest]));
}

describe('buildFailureBrief', () => {
  it('keeps the missed-target finding apart from the texture findings', () => {
    const brief = buildFailureBrief(mugLikeAttempts, mugLikeTrace, mugLikeFindings);
    expect(brief).toEqual([
      { source: 'review', code: 'surface-off', count: 2, avoid: FAILURE_BRIEF_AVOID['surface-off'] },
      { source: 'generative', code: 'paid-cap-reached', count: 1, avoid: FAILURE_BRIEF_AVOID['paid-cap-reached'] },
      { source: 'review', code: 'matte-missed-target', count: 1, avoid: FAILURE_BRIEF_AVOID['matte-missed-target'] },
    ]);
    const wire = serializeFailureBrief(brief);
    expect(wire).not.toContain('critic prose');
    expect(wire).not.toContain('generative editing is unavailable');
  });

  it('marks a superseded paid draft as paid-cap-reached whatever its reason', () => {
    for (const reason of [undefined, 'The paid patch did not improve the checked removal.', 'anything the table has never seen']) {
      expect(buildFailureBrief([attempt('source:generative', 'superseded', reason)], [], [])).toEqual([
        { source: 'generative', code: 'paid-cap-reached', count: 1, avoid: FAILURE_BRIEF_AVOID['paid-cap-reached'] },
      ]);
    }
    // A refused (never dispatched) paid call is not a spent one.
    expect(buildFailureBrief([attempt('source:generative', 'refused', 'Paid image service is unavailable or outside consent/allowance.')], [], []))
      .toEqual([{ source: 'generative', code: 'paid-unavailable', count: 1, avoid: FAILURE_BRIEF_AVOID['paid-unavailable'] }]);
  });

  it('names repeated dead touch-ups per source after the paid draft lost', () => {
    expect(buildFailureBrief(sneakerLikeAttempts, [], [])).toEqual([
      { source: 'inpaint:donor', code: 'no-improvement', count: 2, avoid: FAILURE_BRIEF_AVOID['no-improvement'] },
      { source: 'inpaint:lama', code: 'no-improvement', count: 2, avoid: FAILURE_BRIEF_AVOID['no-improvement'] },
      { source: 'generative', code: 'paid-cap-reached', count: 1, avoid: FAILURE_BRIEF_AVOID['paid-cap-reached'] },
    ]);
  });

  it('is stable under input order', () => {
    const expected = JSON.stringify(buildFailureBrief(mugLikeAttempts, mugLikeTrace, mugLikeFindings));
    let checked = 0;
    for (const attempts of permutations(mugLikeAttempts)) {
      for (const findings of permutations(mugLikeFindings)) {
        expect(JSON.stringify(buildFailureBrief(attempts, [...mugLikeTrace].reverse(), findings))).toBe(expected);
        checked += 1;
      }
    }
    expect(checked).toBe(120 * 24);
    const sneaker = JSON.stringify(buildFailureBrief(sneakerLikeAttempts, [], []));
    for (const attempts of permutations(sneakerLikeAttempts.slice(0, 6))) {
      expect(JSON.stringify(buildFailureBrief([...attempts, sneakerLikeAttempts[6]!], [], []))).toBe(sneaker);
    }
  });

  it('maps unknown reasons and sources to no entry', () => {
    expect(buildFailureBrief([
      attempt('source:op:remove-mark', 'refused', 'The available methods could not establish a supported removal. '),
      attempt('source:op:remove-mark', 'refused', 'something new from the worker'),
      attempt('source:op:remove-mark', 'refused'),
      attempt('mystery-kind', 'refused', 'The available methods could not establish a supported removal.'),
      attempt('model:repair-layer', 'cannot-meet', 'generative editing is unavailable'),
      attempt('source:inpaint:lama', 'applied', 'The repair did not improve the reviewed draft.'),
    ], [{ admitted: false, gate: 'feasibility' }, { admitted: false, gate: 'matte' }, { admitted: true, gate: null }],
    [review('composition', 'what'), review('intent', 'intent'), { from: 'measured', primitive: 'surface', about: 'what' }])).toEqual([]);
  });

  it('maps paid dispatch gates from the regional trace', () => {
    expect(buildFailureBrief([], [
      { admitted: false, gate: 'spent' }, { admitted: false, gate: 'capacity' }, { admitted: false, gate: 'consent' },
      { admitted: false, gate: 'people' },
    ], [])).toEqual([
      { source: 'generative', code: 'paid-cap-reached', count: 2, avoid: FAILURE_BRIEF_AVOID['paid-cap-reached'] },
      { source: 'generative', code: 'paid-unavailable', count: 1, avoid: FAILURE_BRIEF_AVOID['paid-unavailable'] },
      { source: 'generative', code: 'person-protected', count: 1, avoid: FAILURE_BRIEF_AVOID['person-protected'] },
    ]);
  });

  it('holds the size bound for the largest possible brief', () => {
    const many = Array.from({ length: 25 }, () => attempt('source:inpaint:donor', 'refused', GENERAL_IMAGE_DONOR_PHASE_REFUSAL));
    const clamped = buildFailureBrief(many, [], []);
    expect(clamped[0]!.count).toBe(FAILURE_BRIEF_MAX_COUNT);
    // Worst case: the three longest (source, code) entries, each at the clamped count.
    const candidates = FAILURE_BRIEF_CODES.flatMap(code => FAILURE_BRIEF_SOURCES.map(source => ({
      source, code, count: FAILURE_BRIEF_MAX_COUNT, avoid: FAILURE_BRIEF_AVOID[code],
    }))).sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length);
    const worst = candidates.slice(0, 3);
    const size = serializeFailureBrief(worst).length;
    expect(size).toBeLessThanOrEqual(FAILURE_BRIEF_MAX_CHARS);
    expect(Math.ceil(size / 4)).toBeLessThanOrEqual(140);
    expect(serializeFailureBrief(buildFailureBrief(mugLikeAttempts, mugLikeTrace, mugLikeFindings)).length).toBeLessThanOrEqual(FAILURE_BRIEF_MAX_CHARS);
    expect(buildFailureBrief([...mugLikeAttempts, ...sneakerLikeAttempts], [{ admitted: false, gate: 'people' }], mugLikeFindings)).toHaveLength(3);
  });
});

describe('failure brief tables', () => {
  it('keeps copied reason literals equal to their shared constants', () => {
    expect(classifyFailureReason(COPY.markRemovalRepairRegressed)).toBe('contour-retained');
    expect(classifyFailureReason(COPY.unresolvedRemovalDefect)).toBe('contour-retained');
    expect(classifyFailureReason(COPY.localPersonRemovalRefused)).toBe('person-protected');
    expect(classifyFailureReason(GENERAL_IMAGE_DONOR_PHASE_REFUSAL)).toBe('no-same-photo-donor');
  });

  it('maps recorded source kinds to closed families', () => {
    expect(classifyFailureSource('source:inpaint:donor')).toBe('inpaint:donor');
    expect(classifyFailureSource('inpaint:lama')).toBe('inpaint:lama');
    expect(classifyFailureSource('source:op:remove-mark')).toBe('op:remove-mark');
    expect(classifyFailureSource('source:fill')).toBe('fill');
    expect(classifyFailureSource('fill:continue-seam')).toBe('fill');
    expect(classifyFailureSource('source:op:recolor-surface')).toBe('op');
    expect(classifyFailureSource('host:repair')).toBe('host');
    expect(classifyFailureSource('reframe:crop')).toBe('reframe');
    expect(classifyFailureSource('cannot-meet')).toBeNull();
    expect(classifyFailureSource('opera:thing')).toBeNull();
  });

  it('maps a surface finding to the neutral surface-off, never to blocky-texture', () => {
    // Blur, haze, glare and a flat fill all reach the critic as `surface`; only the host's measured rollback says flat.
    expect(buildFailureBrief([], [], [review('surface', 'what'), review('surface', 'where')])).toEqual([
      { source: 'review', code: 'surface-off', count: 2, avoid: FAILURE_BRIEF_AVOID['surface-off'] },
    ]);
    expect(classifyFailureReason('The repair painted a flatter fill than the draft it replaced.')).toBe('blocky-texture');
  });

  it('keeps every inline reason literal present in the file that emits it', () => {
    let pinned = 0;
    for (const [file, reasons] of Object.entries(FAILURE_BRIEF_INLINE_REASONS)) {
      const text = readFileSync(new URL(`../../../../${file}`, import.meta.url), 'utf8');
      for (const [reason, code] of reasons) {
        expect(text, `${file}: ${reason}`).toContain(reason);
        expect(classifyFailureReason(reason)).toBe(code);
        pinned += 1;
      }
    }
    for (const [reason, code] of FAILURE_BRIEF_SHARED_REASONS) expect(classifyFailureReason(reason)).toBe(code);
    // 14 imported from shared constants + 19 inline literals = 33 mapped reasons (tl3-failurebrief mapped 30).
    expect([FAILURE_BRIEF_SHARED_REASONS.size, pinned]).toEqual([14, 19]);
  });

  it('builds a repair brief only once an attempt or paid gate maps to a code', () => {
    const applied = [attempt('source:inpaint:lama', 'applied')];
    expect(buildRepairFailureBrief(applied, [{ admitted: false, gate: null }], [review('surface', 'what')])).toEqual([]);
    // A failed attempt no code maps leaves only `review` entries, which restate repair.doubt: no brief (tl8-briefscope).
    expect(buildRepairFailureBrief([...applied, attempt('source:op:remove-mark', 'refused', 'unmapped')], [], [review('surface', 'what')]))
      .toEqual([]);
    expect(buildRepairFailureBrief([attempt('model:repair-layer', 'refused', 'unknown part foo')], [], [review('edit-effect', 'where')]))
      .toEqual([]);
    expect(buildRepairFailureBrief([attempt('source:op:remove-mark', 'refused', 'unmapped'),
      attempt('source:inpaint:donor', 'refused', GENERAL_IMAGE_DONOR_PHASE_REFUSAL)], [], [review('surface', 'what')])).toEqual([
      { source: 'inpaint:donor', code: 'no-same-photo-donor', count: 1, avoid: FAILURE_BRIEF_AVOID['no-same-photo-donor'] },
      { source: 'review', code: 'surface-off', count: 1, avoid: FAILURE_BRIEF_AVOID['surface-off'] },
    ]);
    expect(buildRepairFailureBrief(applied, [{ admitted: false, gate: 'spent' }], [])).toEqual([
      { source: 'generative', code: 'paid-cap-reached', count: 1, avoid: FAILURE_BRIEF_AVOID['paid-cap-reached'] },
    ]);
  });

  it('has an avoid line for every code and no more than 15 codes', () => {
    expect(FAILURE_BRIEF_CODES).toHaveLength(15);
    expect(Object.keys(FAILURE_BRIEF_AVOID).sort()).toEqual([...FAILURE_BRIEF_CODES].sort());
  });
});
