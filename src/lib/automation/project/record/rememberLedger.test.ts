import { describe, expect, it } from 'vitest';

import type { ContextHoldReason, ContextOutcomeKind } from '@/lib/automation/project/context/contextTypes';
import { DENIED_ADJUSTMENT_REASONS, MIN_PHOTOS_TO_RELAX, MIN_RUNS_TO_RELAX } from '@/lib/automation/project/context/projectInference';
import type { RecordActor, RecordEventV1 } from './recordEvents';
import type { RunBindingV1, RunBoundFixV1 } from './recordStores';
import { EVENT_EXAMPLES, H, PROJECT } from './recordTestFixtures';
import { MAX_FIX_SOURCE_EVENTS, type RememberedFixActionV1, type RememberedFixScopeV1, type RememberedFixState, type RememberedFixV1 } from './rememberedFix';
import { askAgainLines, rememberOffers, rememberedTouches, secondThoughts, type RememberedOverride } from './rememberLedger';

const LOOK = 'look-1';
const TOO_SMALL: ContextHoldReason = 'source-enlargement-required';
const LOW_CONTRAST: ContextHoldReason = 'low-contrast';
const NOW = 10_000;

function choiceEvent(overrides: {
  seq: number;
  at?: number;
  actor?: RecordActor;
  jobId?: string;
  ordinal?: number;
  refId?: string;
  reason?: ContextHoldReason;
  outcome: ContextOutcomeKind;
}): RecordEventV1 {
  const jobId = overrides.jobId ?? 'job-1';
  const ordinal = overrides.ordinal ?? 0;
  return {
    ...EVENT_EXAMPLES['choice-made'],
    seq: overrides.seq,
    at: overrides.at ?? overrides.seq * 10,
    actor: overrides.actor ?? 'person',
    jobId,
    ordinal,
    refId: overrides.refId ?? `ref-${jobId}-${ordinal}`,
    reason: overrides.reason ?? TOO_SMALL,
    outcome: overrides.outcome,
  };
}

function undoneEvent(overrides: {
  seq: number;
  at?: number;
  jobId: string;
  ordinal: number;
  cause?: 'undo' | 'forget-put-back';
}): RecordEventV1 {
  return {
    ...EVENT_EXAMPLES['result-undone'],
    seq: overrides.seq,
    at: overrides.at ?? overrides.seq * 10,
    refId: `ref-${overrides.jobId}-${overrides.ordinal}`,
    jobId: null,
    resultId: `method:${overrides.jobId}:${overrides.ordinal}`,
    cause: overrides.cause ?? 'undo',
  };
}

function makeFix(overrides: {
  id?: string;
  lookMethodId?: string;
  reason?: ContextHoldReason;
  override?: RememberedOverride;
  state: RememberedFixState;
  createdAt?: number;
  stateAt?: number;
}): RememberedFixV1 {
  const scope: RememberedFixScopeV1 = {
    kind: 'hold-reason',
    lookMethodId: overrides.lookMethodId ?? LOOK,
    reason: overrides.reason ?? TOO_SMALL,
  };
  const action: RememberedFixActionV1 = { kind: 'override', override: overrides.override ?? 'keep-size' };
  const createdAt = overrides.createdAt ?? 100;
  return {
    v: 1,
    ...PROJECT,
    id: overrides.id ?? 'fix-1',
    scope,
    action,
    actionDigest: H('1'),
    origin: 'inferred',
    fromEventSeqs: [1, 2, 3],
    state: overrides.state,
    createdAt,
    stateAt: overrides.stateAt ?? createdAt,
    appliesTo: 'photos-without-a-kept-result',
    confirmEachRun: false,
  };
}

function makeBinding(jobId: string, fixes: readonly RunBoundFixV1[], lookMethodId = LOOK): RunBindingV1 {
  return {
    v: 1,
    jobId,
    ...PROJECT,
    lookMethodId,
    lookContentDigest: H('3'),
    limits: { startedBy: 'person', leavesDevice: false, spendCeilingMicros: 0 },
    fixes,
    fixSetDigest: H('5'),
    scope: null,
    createdAt: 1,
  };
}

function boundFix(id: string, override: RememberedOverride = 'keep-size', reason: ContextHoldReason = TOO_SMALL, lookMethodId = LOOK): RunBoundFixV1 {
  return {
    id,
    scope: { kind: 'hold-reason', lookMethodId, reason },
    action: { kind: 'override', override },
    actionDigest: H('1'),
    confirmedThisRun: false,
  };
}

function lookMap(jobIds: readonly string[], look = LOOK): ReadonlyMap<string, string> {
  return new Map(jobIds.map(id => [id, look]));
}

describe('rememberOffers', () => {
  describe('Bar F, six edges', () => {
    it('gives no offer for 2 photos over 2 runs', () => {
      const events = [
        choiceEvent({ seq: 1, jobId: 'job-1', ordinal: 0, outcome: 'keep-size' }),
        choiceEvent({ seq: 2, jobId: 'job-2', ordinal: 0, outcome: 'keep-size' }),
      ];
      expect(rememberOffers({ lookMethodId: LOOK, events, lookOfJob: lookMap(['job-1', 'job-2']), fixes: [], now: NOW })).toEqual([]);
    });

    it('gives no offer for 3 photos in 1 run', () => {
      const events = [
        choiceEvent({ seq: 1, jobId: 'job-1', ordinal: 0, outcome: 'keep-size' }),
        choiceEvent({ seq: 2, jobId: 'job-1', ordinal: 1, outcome: 'keep-size' }),
        choiceEvent({ seq: 3, jobId: 'job-1', ordinal: 2, outcome: 'keep-size' }),
      ];
      expect(rememberOffers({ lookMethodId: LOOK, events, lookOfJob: lookMap(['job-1']), fixes: [], now: NOW })).toEqual([]);
    });

    it('offers after 3 photos over 2 runs', () => {
      const events = [
        choiceEvent({ seq: 1, jobId: 'job-1', ordinal: 0, outcome: 'keep-size' }),
        choiceEvent({ seq: 2, jobId: 'job-1', ordinal: 1, outcome: 'keep-size' }),
        choiceEvent({ seq: 3, jobId: 'job-2', ordinal: 0, outcome: 'keep-size' }),
      ];
      expect(rememberOffers({ lookMethodId: LOOK, events, lookOfJob: lookMap(['job-1', 'job-2']), fixes: [], now: NOW })).toEqual([{
        lookMethodId: LOOK,
        reason: TOO_SMALL,
        override: 'keep-size',
        photos: MIN_PHOTOS_TO_RELAX,
        runs: MIN_RUNS_TO_RELAX,
        fromEventSeqs: [1, 2, 3],
      }]);
    });

    it('gives no offer when a newer contrary choice follows 3 over 2 runs', () => {
      const events = [
        choiceEvent({ seq: 1, at: 100, jobId: 'job-1', ordinal: 0, outcome: 'keep-size' }),
        choiceEvent({ seq: 2, at: 110, jobId: 'job-1', ordinal: 1, outcome: 'keep-size' }),
        choiceEvent({ seq: 3, at: 200, jobId: 'job-2', ordinal: 0, outcome: 'keep-size' }),
        choiceEvent({ seq: 4, at: 300, jobId: 'job-2', ordinal: 1, outcome: 'original' }),
      ];
      expect(rememberOffers({ lookMethodId: LOOK, events, lookOfJob: lookMap(['job-1', 'job-2']), fixes: [], now: NOW })).toEqual([]);
    });

    it('gives no offer on a 3 against 3 tie with other outcomes', () => {
      const events = [
        choiceEvent({ seq: 1, at: 50, jobId: 'job-1', ordinal: 0, outcome: 'original' }),
        choiceEvent({ seq: 2, at: 51, jobId: 'job-1', ordinal: 1, outcome: 'omit' }),
        choiceEvent({ seq: 3, at: 52, jobId: 'job-1', ordinal: 2, outcome: 'smaller-result' }),
        choiceEvent({ seq: 4, at: 100, jobId: 'job-2', ordinal: 0, outcome: 'keep-size' }),
        choiceEvent({ seq: 5, at: 101, jobId: 'job-2', ordinal: 1, outcome: 'keep-size' }),
        choiceEvent({ seq: 6, at: 102, jobId: 'job-2', ordinal: 2, outcome: 'keep-size' }),
      ];
      expect(rememberOffers({ lookMethodId: LOOK, events, lookOfJob: lookMap(['job-1', 'job-2']), fixes: [], now: NOW })).toEqual([]);
    });

    it('offers on 4 against 3 of other outcomes when the 4 are newest', () => {
      const events = [
        choiceEvent({ seq: 1, at: 50, jobId: 'job-1', ordinal: 0, outcome: 'original' }),
        choiceEvent({ seq: 2, at: 51, jobId: 'job-1', ordinal: 1, outcome: 'omit' }),
        choiceEvent({ seq: 3, at: 52, jobId: 'job-1', ordinal: 2, outcome: 'keep-size' }),
        choiceEvent({ seq: 4, at: 100, jobId: 'job-2', ordinal: 0, outcome: 'smaller-result' }),
        choiceEvent({ seq: 5, at: 101, jobId: 'job-2', ordinal: 1, outcome: 'smaller-result' }),
        choiceEvent({ seq: 6, at: 102, jobId: 'job-2', ordinal: 2, outcome: 'smaller-result' }),
        choiceEvent({ seq: 7, at: 200, jobId: 'job-3', ordinal: 0, outcome: 'smaller-result' }),
      ];
      expect(rememberOffers({ lookMethodId: LOOK, events, lookOfJob: lookMap(['job-1', 'job-2', 'job-3']), fixes: [], now: NOW })).toEqual([{
        lookMethodId: LOOK,
        reason: TOO_SMALL,
        override: 'smaller-result',
        photos: 4,
        runs: 3,
        fromEventSeqs: [4, 5, 6, 7],
      }]);
    });
  });

  it('caps fromEventSeqs at MAX_FIX_SOURCE_EVENTS, ascending, keeping the newest', () => {
    const total = MAX_FIX_SOURCE_EVENTS + 8;
    const events: RecordEventV1[] = [];
    for (let i = 0; i < total; i++) {
      const seq = total - i; // intentionally reverse order in input
      const jobId = seq <= 20 ? 'job-1' : 'job-2';
      events.push(choiceEvent({ seq, at: seq * 10, jobId, ordinal: seq, outcome: 'keep-size' }));
    }
    const [offer] = rememberOffers({ lookMethodId: LOOK, events, lookOfJob: lookMap(['job-1', 'job-2']), fixes: [], now: NOW });
    expect(offer).toBeDefined();
    expect(offer!.photos).toBe(total);
    expect(offer!.runs).toBe(2);
    expect(offer!.fromEventSeqs).toHaveLength(MAX_FIX_SOURCE_EVENTS);
    expect(offer!.fromEventSeqs).toEqual(Array.from({ length: MAX_FIX_SOURCE_EVENTS }, (_, i) => i + 9));
  });

  it('never counts remembered-actor or non-choice events toward the bar', () => {
    const events: RecordEventV1[] = [
      EVENT_EXAMPLES['run-started'],
      EVENT_EXAMPLES['result-kept'],
      choiceEvent({ seq: 1, actor: 'remembered', jobId: 'job-1', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 2, actor: 'remembered', jobId: 'job-1', ordinal: 1, outcome: 'keep-size' }),
      choiceEvent({ seq: 3, actor: 'remembered', jobId: 'job-2', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 4, actor: 'remembered', jobId: 'job-2', ordinal: 1, outcome: 'keep-size' }),
      choiceEvent({ seq: 5, actor: 'remembered', jobId: 'job-3', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 6, actor: 'person', jobId: 'job-1', ordinal: 2, outcome: 'keep-size' }),
      choiceEvent({ seq: 7, actor: 'person', jobId: 'job-2', ordinal: 2, outcome: 'keep-size' }),
    ];
    const lookOfJob = lookMap(['job-1', 'job-2', 'job-3']);
    expect(rememberOffers({ lookMethodId: LOOK, events, lookOfJob, fixes: [], now: NOW })).toEqual([]);
    const originalRemembered = events.map(event => (event.type === 'choice-made' ? { ...event, outcome: 'original' as const } : event));
    expect(askAgainLines({ lookMethodId: LOOK, events: originalRemembered, lookOfJob, fixes: [], now: NOW })).toEqual([]);
  });

  it('counts a changed mind on one photo once, as its newest choice', () => {
    // Photo (job-1, 0) was first omitted, then switched to keep-size; it counts once as keep-size.
    const switchedToKeep = [
      choiceEvent({ seq: 1, at: 100, jobId: 'job-1', ordinal: 0, outcome: 'omit' }),
      choiceEvent({ seq: 2, at: 110, jobId: 'job-1', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 3, at: 120, jobId: 'job-1', ordinal: 1, outcome: 'keep-size' }),
      choiceEvent({ seq: 4, at: 200, jobId: 'job-2', ordinal: 0, outcome: 'keep-size' }),
    ];
    const [offer] = rememberOffers({ lookMethodId: LOOK, events: switchedToKeep, lookOfJob: lookMap(['job-1', 'job-2']), fixes: [], now: NOW });
    expect(offer).toMatchObject({ override: 'keep-size', photos: 3, runs: 2, fromEventSeqs: [2, 3, 4] });

    // Choosing keep-size twice on the same photo does not inflate 2 photos into 3.
    const repeatedSamePhoto = [
      choiceEvent({ seq: 1, at: 100, jobId: 'job-1', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 2, at: 110, jobId: 'job-1', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 3, at: 200, jobId: 'job-2', ordinal: 0, outcome: 'keep-size' }),
    ];
    expect(rememberOffers({ lookMethodId: LOOK, events: repeatedSamePhoto, lookOfJob: lookMap(['job-1', 'job-2']), fixes: [], now: NOW })).toEqual([]);
  });

  it('ignores runs of another look and runs missing from lookOfJob', () => {
    const events = [
      choiceEvent({ seq: 1, jobId: 'job-1', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 2, jobId: 'job-1', ordinal: 1, outcome: 'keep-size' }),
      choiceEvent({ seq: 3, jobId: 'job-other', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 4, jobId: 'job-missing', ordinal: 0, outcome: 'keep-size' }),
    ];
    const lookOfJob = new Map([['job-1', LOOK], ['job-other', 'look-2']]);
    expect(rememberOffers({ lookMethodId: LOOK, events, lookOfJob, fixes: [], now: NOW })).toEqual([]);
  });

  it('hides the offer when an active fix exists, but not for proposed or lapsed fixes', () => {
    const events = [
      choiceEvent({ seq: 1, jobId: 'job-1', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 2, jobId: 'job-1', ordinal: 1, outcome: 'keep-size' }),
      choiceEvent({ seq: 3, jobId: 'job-2', ordinal: 0, outcome: 'keep-size' }),
    ];
    const lookOfJob = lookMap(['job-1', 'job-2']);

    expect(rememberOffers({ lookMethodId: LOOK, events, lookOfJob, fixes: [makeFix({ state: 'active' })], now: NOW })).toEqual([]);
    expect(rememberOffers({ lookMethodId: LOOK, events, lookOfJob, fixes: [makeFix({ state: 'active', lookMethodId: 'look-2' })], now: NOW })).toHaveLength(1);
    expect(rememberOffers({ lookMethodId: LOOK, events, lookOfJob, fixes: [makeFix({ state: 'proposed' })], now: NOW })).toHaveLength(1);
    expect(rememberOffers({ lookMethodId: LOOK, events, lookOfJob, fixes: [makeFix({ state: 'lapsed' })], now: NOW })).toHaveLength(1);
  });

  it('hides the offer after Forget until a fresh bar is met from events after stateAt', () => {
    const forgotten = makeFix({ state: 'forgotten', createdAt: 100, stateAt: 500 });
    const beforeForget = [
      choiceEvent({ seq: 1, at: 100, jobId: 'job-1', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 2, at: 110, jobId: 'job-1', ordinal: 1, outcome: 'keep-size' }),
      choiceEvent({ seq: 3, at: 200, jobId: 'job-2', ordinal: 0, outcome: 'keep-size' }),
    ];
    const lookOfJob = lookMap(['job-1', 'job-2', 'job-3', 'job-4']);

    // Nothing after stateAt: hidden.
    expect(rememberOffers({ lookMethodId: LOOK, events: beforeForget, lookOfJob, fixes: [forgotten], now: NOW })).toEqual([]);

    // One event exactly at stateAt and two after (strictly `at > stateAt` leaves only 2): still hidden.
    const notEnoughAfter = [
      ...beforeForget,
      choiceEvent({ seq: 4, at: 500, jobId: 'job-3', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 5, at: 600, jobId: 'job-3', ordinal: 1, outcome: 'keep-size' }),
      choiceEvent({ seq: 6, at: 700, jobId: 'job-4', ordinal: 0, outcome: 'keep-size' }),
    ];
    expect(rememberOffers({ lookMethodId: LOOK, events: notEnoughAfter, lookOfJob, fixes: [forgotten], now: NOW })).toEqual([]);

    // Fresh 3 photos over 2 runs strictly after stateAt: offered again with only the fresh evidence.
    const freshBar = [
      ...beforeForget,
      choiceEvent({ seq: 7, at: 600, jobId: 'job-3', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 8, at: 610, jobId: 'job-3', ordinal: 1, outcome: 'keep-size' }),
      choiceEvent({ seq: 9, at: 700, jobId: 'job-4', ordinal: 0, outcome: 'keep-size' }),
    ];
    expect(rememberOffers({ lookMethodId: LOOK, events: freshBar, lookOfJob, fixes: [forgotten], now: NOW })).toEqual([{
      lookMethodId: LOOK,
      reason: TOO_SMALL,
      override: 'keep-size',
      photos: 3,
      runs: 2,
      fromEventSeqs: [7, 8, 9],
    }]);
  });

  it('never offers margin-text-leave-out or check-first', () => {
    const marginEvents = [
      choiceEvent({ seq: 1, jobId: 'job-1', ordinal: 0, reason: 'margin-text', outcome: 'margin-text-leave-out' }),
      choiceEvent({ seq: 2, jobId: 'job-1', ordinal: 1, reason: 'margin-text', outcome: 'margin-text-leave-out' }),
      choiceEvent({ seq: 3, jobId: 'job-2', ordinal: 0, reason: 'margin-text', outcome: 'margin-text-leave-out' }),
    ];
    const checkFirstEvents = [
      choiceEvent({ seq: 4, jobId: 'job-1', ordinal: 2, reason: LOW_CONTRAST, outcome: 'fixed-by-hand' }),
      choiceEvent({ seq: 5, jobId: 'job-2', ordinal: 2, reason: LOW_CONTRAST, outcome: 'fixed-by-hand' }),
    ];
    expect(rememberOffers({ lookMethodId: LOOK, events: [...marginEvents, ...checkFirstEvents], lookOfJob: lookMap(['job-1', 'job-2']), fixes: [], now: NOW })).toEqual([]);
  });
});

describe('Bar D, offered: never offers or asks again for any denied reason', () => {
  for (const denied of DENIED_ADJUSTMENT_REASONS) {
    it(`gives no offer and no ask-again line for ${denied}`, () => {
      const reason = denied as ContextHoldReason;
      const lookOfJob = lookMap(['job-1', 'job-2']);
      const overrideEvents = [
        choiceEvent({ seq: 1, jobId: 'job-1', ordinal: 0, reason, outcome: 'keep-size' }),
        choiceEvent({ seq: 2, jobId: 'job-1', ordinal: 1, reason, outcome: 'keep-size' }),
        choiceEvent({ seq: 3, jobId: 'job-2', ordinal: 0, reason, outcome: 'keep-size' }),
        choiceEvent({ seq: 4, jobId: 'job-2', ordinal: 1, reason, outcome: 'keep-size' }),
      ];
      const originalEvents = [
        choiceEvent({ seq: 1, jobId: 'job-1', ordinal: 0, reason, outcome: 'original' }),
        choiceEvent({ seq: 2, jobId: 'job-1', ordinal: 1, reason, outcome: 'original' }),
        choiceEvent({ seq: 3, jobId: 'job-2', ordinal: 0, reason, outcome: 'original' }),
        choiceEvent({ seq: 4, jobId: 'job-2', ordinal: 1, reason, outcome: 'original' }),
      ];
      expect(rememberOffers({ lookMethodId: LOOK, events: overrideEvents, lookOfJob, fixes: [], now: NOW })).toEqual([]);
      expect(askAgainLines({ lookMethodId: LOOK, events: originalEvents, lookOfJob, fixes: [], now: NOW })).toEqual([]);
    });
  }

  it('keeps an unrecognised raw reason denied after normalisation to unknown', () => {
    const rawReason = 'unlisted-future-reason' as ContextHoldReason;
    const events = [
      choiceEvent({ seq: 1, jobId: 'job-1', ordinal: 0, reason: rawReason, outcome: 'original' }),
      choiceEvent({ seq: 2, jobId: 'job-1', ordinal: 1, reason: rawReason, outcome: 'original' }),
      choiceEvent({ seq: 3, jobId: 'job-2', ordinal: 0, reason: rawReason, outcome: 'original' }),
    ];
    expect(askAgainLines({ lookMethodId: LOOK, events, lookOfJob: lookMap(['job-1', 'job-2']), fixes: [], now: NOW })).toEqual([]);
  });
});

describe('askAgainLines', () => {
  it('gives no line for 2 original choices over 2 runs', () => {
    const events = [
      choiceEvent({ seq: 1, jobId: 'job-1', ordinal: 0, reason: LOW_CONTRAST, outcome: 'original' }),
      choiceEvent({ seq: 2, jobId: 'job-2', ordinal: 0, reason: LOW_CONTRAST, outcome: 'original' }),
    ];
    expect(askAgainLines({ lookMethodId: LOOK, events, lookOfJob: lookMap(['job-1', 'job-2']), fixes: [], now: NOW })).toEqual([]);
  });

  it('gives no line for 3 original choices in 1 run', () => {
    const events = [
      choiceEvent({ seq: 1, jobId: 'job-1', ordinal: 0, reason: LOW_CONTRAST, outcome: 'original' }),
      choiceEvent({ seq: 2, jobId: 'job-1', ordinal: 1, reason: LOW_CONTRAST, outcome: 'original' }),
      choiceEvent({ seq: 3, jobId: 'job-1', ordinal: 2, reason: LOW_CONTRAST, outcome: 'original' }),
    ];
    expect(askAgainLines({ lookMethodId: LOOK, events, lookOfJob: lookMap(['job-1']), fixes: [], now: NOW })).toEqual([]);
  });

  it('asks again for original after 3 photos over 2 runs', () => {
    const events = [
      choiceEvent({ seq: 1, jobId: 'job-1', ordinal: 0, reason: LOW_CONTRAST, outcome: 'original' }),
      choiceEvent({ seq: 2, jobId: 'job-1', ordinal: 1, reason: LOW_CONTRAST, outcome: 'original' }),
      choiceEvent({ seq: 3, jobId: 'job-2', ordinal: 0, reason: LOW_CONTRAST, outcome: 'original' }),
    ];
    expect(askAgainLines({ lookMethodId: LOOK, events, lookOfJob: lookMap(['job-1', 'job-2']), fixes: [], now: NOW })).toEqual([{
      lookMethodId: LOOK,
      reason: LOW_CONTRAST,
      outcome: 'original',
      photos: MIN_PHOTOS_TO_RELAX,
      runs: MIN_RUNS_TO_RELAX,
    }]);
  });

  it('learns nothing from a choice the person took back, until they make it again', () => {
    const input = { lookMethodId: LOOK, lookOfJob: lookMap(['job-1', 'job-2']), fixes: [], now: NOW };
    const three = [
      choiceEvent({ seq: 1, jobId: 'job-1', ordinal: 0, reason: LOW_CONTRAST, outcome: 'original' }),
      choiceEvent({ seq: 2, jobId: 'job-1', ordinal: 1, reason: LOW_CONTRAST, outcome: 'original' }),
      choiceEvent({ seq: 3, jobId: 'job-2', ordinal: 0, reason: LOW_CONTRAST, outcome: 'original' }),
    ];
    const back = [...three, choiceEvent({ seq: 4, jobId: 'job-2', ordinal: 0, reason: LOW_CONTRAST, outcome: 'undone' })];
    expect(askAgainLines({ ...input, events: back })).toEqual([]);
    const again = [...back, choiceEvent({ seq: 5, jobId: 'job-2', ordinal: 0, reason: LOW_CONTRAST, outcome: 'original' })];
    expect(askAgainLines({ ...input, events: again })).toEqual(askAgainLines({ ...input, events: three }));
  });

  it('gives no line when a newer contrary choice follows 3 original choices over 2 runs', () => {
    const events = [
      choiceEvent({ seq: 1, at: 100, jobId: 'job-1', ordinal: 0, reason: LOW_CONTRAST, outcome: 'original' }),
      choiceEvent({ seq: 2, at: 110, jobId: 'job-1', ordinal: 1, reason: LOW_CONTRAST, outcome: 'original' }),
      choiceEvent({ seq: 3, at: 200, jobId: 'job-2', ordinal: 0, reason: LOW_CONTRAST, outcome: 'original' }),
      choiceEvent({ seq: 4, at: 300, jobId: 'job-2', ordinal: 1, reason: LOW_CONTRAST, outcome: 'omit' }),
    ];
    expect(askAgainLines({ lookMethodId: LOOK, events, lookOfJob: lookMap(['job-1', 'job-2']), fixes: [], now: NOW })).toEqual([]);
  });

  it('gives no line on a 3 against 3 tie with other outcomes', () => {
    const events = [
      choiceEvent({ seq: 1, at: 50, jobId: 'job-1', ordinal: 0, reason: TOO_SMALL, outcome: 'omit' }),
      choiceEvent({ seq: 2, at: 51, jobId: 'job-1', ordinal: 1, reason: TOO_SMALL, outcome: 'keep-size' }),
      choiceEvent({ seq: 3, at: 52, jobId: 'job-1', ordinal: 2, reason: TOO_SMALL, outcome: 'smaller-result' }),
      choiceEvent({ seq: 4, at: 100, jobId: 'job-2', ordinal: 0, reason: TOO_SMALL, outcome: 'original' }),
      choiceEvent({ seq: 5, at: 101, jobId: 'job-2', ordinal: 1, reason: TOO_SMALL, outcome: 'original' }),
      choiceEvent({ seq: 6, at: 102, jobId: 'job-2', ordinal: 2, reason: TOO_SMALL, outcome: 'original' }),
    ];
    expect(askAgainLines({ lookMethodId: LOOK, events, lookOfJob: lookMap(['job-1', 'job-2']), fixes: [], now: NOW })).toEqual([]);
  });

  it('asks again for original on 4 against 3 of other outcomes', () => {
    const events = [
      choiceEvent({ seq: 1, at: 50, jobId: 'job-1', ordinal: 0, reason: TOO_SMALL, outcome: 'omit' }),
      choiceEvent({ seq: 2, at: 51, jobId: 'job-1', ordinal: 1, reason: TOO_SMALL, outcome: 'keep-size' }),
      choiceEvent({ seq: 3, at: 52, jobId: 'job-1', ordinal: 2, reason: TOO_SMALL, outcome: 'smaller-result' }),
      choiceEvent({ seq: 4, at: 100, jobId: 'job-2', ordinal: 0, reason: TOO_SMALL, outcome: 'original' }),
      choiceEvent({ seq: 5, at: 101, jobId: 'job-2', ordinal: 1, reason: TOO_SMALL, outcome: 'original' }),
      choiceEvent({ seq: 6, at: 102, jobId: 'job-2', ordinal: 2, reason: TOO_SMALL, outcome: 'original' }),
      choiceEvent({ seq: 7, at: 200, jobId: 'job-3', ordinal: 0, reason: TOO_SMALL, outcome: 'original' }),
    ];
    expect(askAgainLines({ lookMethodId: LOOK, events, lookOfJob: lookMap(['job-1', 'job-2', 'job-3']), fixes: [], now: NOW })).toEqual([{
      lookMethodId: LOOK,
      reason: TOO_SMALL,
      outcome: 'original',
      photos: 4,
      runs: 3,
    }]);
  });

  it('asks again for omit after 3 photos over 2 runs', () => {
    const events = [
      choiceEvent({ seq: 1, jobId: 'job-1', ordinal: 0, reason: LOW_CONTRAST, outcome: 'omit' }),
      choiceEvent({ seq: 2, jobId: 'job-1', ordinal: 1, reason: LOW_CONTRAST, outcome: 'omit' }),
      choiceEvent({ seq: 3, jobId: 'job-2', ordinal: 0, reason: LOW_CONTRAST, outcome: 'omit' }),
    ];
    expect(askAgainLines({ lookMethodId: LOOK, events, lookOfJob: lookMap(['job-1', 'job-2']), fixes: [], now: NOW })).toEqual([{
      lookMethodId: LOOK,
      reason: LOW_CONTRAST,
      outcome: 'omit',
      photos: 3,
      runs: 2,
    }]);
  });
});

describe('rememberedTouches', () => {
  it('excludes missing binding, unbound fix, gone result, mismatched override, and later person choice; reads draft and kept', () => {
    const bindings = new Map<string, RunBindingV1>([
      ['job-b', makeBinding('job-b', [boundFix('fix-keep', 'keep-size')])],
      ['job-a', makeBinding('job-a', [boundFix('fix-small', 'smaller-result')])],
    ]);
    const events: RecordEventV1[] = [
      // Missing binding.
      choiceEvent({ seq: 1, actor: 'remembered', jobId: 'job-missing', ordinal: 0, outcome: 'keep-size' }),
      // Fix not bound for smaller-result on job-b.
      choiceEvent({ seq: 2, actor: 'remembered', jobId: 'job-b', ordinal: 0, outcome: 'smaller-result' }),
      // Result gone.
      choiceEvent({ seq: 3, actor: 'remembered', jobId: 'job-b', ordinal: 1, outcome: 'keep-size' }),
      // Result carries another override.
      choiceEvent({ seq: 4, actor: 'remembered', jobId: 'job-b', ordinal: 2, outcome: 'keep-size' }),
      // Person chose later on same (jobId, ordinal).
      choiceEvent({ seq: 5, actor: 'remembered', jobId: 'job-b', ordinal: 3, outcome: 'keep-size' }),
      choiceEvent({ seq: 6, actor: 'person', jobId: 'job-b', ordinal: 3, outcome: 'keep-size' }),
      // Valid draft on job-b ordinal 4.
      choiceEvent({ seq: 7, actor: 'remembered', jobId: 'job-b', ordinal: 4, outcome: 'keep-size' }),
      // Valid kept on job-a ordinal 1 (must sort before job-b).
      choiceEvent({ seq: 8, actor: 'remembered', jobId: 'job-a', ordinal: 1, outcome: 'smaller-result' }),
    ];
    const results = new Map<string, { readonly state: 'draft' | 'kept' | 'none'; readonly override: RememberedOverride | null }>([
      ['job-missing:0', { state: 'draft', override: 'keep-size' }],
      ['job-b:0', { state: 'draft', override: 'smaller-result' }],
      ['job-b:1', { state: 'none', override: null }],
      ['job-b:2', { state: 'draft', override: 'smaller-result' }],
      ['job-b:3', { state: 'draft', override: 'keep-size' }],
      ['job-b:4', { state: 'draft', override: 'keep-size' }],
      ['job-a:1', { state: 'kept', override: 'smaller-result' }],
    ]);

    expect(rememberedTouches({
      events,
      bindings,
      resultOf: (jobId, ordinal) => results.get(`${jobId}:${ordinal}`) ?? { state: 'none', override: null },
    })).toEqual([
      { fixId: 'fix-small', jobId: 'job-a', ordinal: 1, refId: 'ref-job-a-1', reason: TOO_SMALL, override: 'smaller-result', seq: 8, now: 'kept' },
      { fixId: 'fix-keep', jobId: 'job-b', ordinal: 4, refId: 'ref-job-b-4', reason: TOO_SMALL, override: 'keep-size', seq: 7, now: 'draft' },
    ]);
  });

  it('Bar B shape: 20 photos, 12 touched, 3 later changed by person, 2 with no result yields exactly 7 touches', () => {
    const bindings = new Map<string, RunBindingV1>([
      ['job-1', makeBinding('job-1', [boundFix('fix-1', 'keep-size')])],
    ]);
    const events: RecordEventV1[] = [];
    let seq = 1;
    // Ordinals 0..11 (12 photos) touched by remembered choice; 12..19 untouched (8 photos).
    for (let ordinal = 0; ordinal < 12; ordinal++) {
      events.push(choiceEvent({ seq: seq++, actor: 'remembered', jobId: 'job-1', ordinal, outcome: 'keep-size' }));
    }
    // 3 of the 12 later changed by the person (ordinals 0, 1, 2).
    for (const ordinal of [0, 1, 2]) {
      events.push(choiceEvent({ seq: seq++, actor: 'person', jobId: 'job-1', ordinal, outcome: 'smaller-result' }));
    }
    // 2 of the remaining 9 have no result now (ordinals 3, 4).
    const noResult = new Set([3, 4]);
    const touches = rememberedTouches({
      events,
      bindings,
      resultOf: (_jobId, ordinal) => (noResult.has(ordinal) || ordinal >= 12
        ? { state: 'none', override: null }
        : { state: ordinal === 5 ? 'kept' : 'draft', override: 'keep-size' }),
    });
    expect(touches).toHaveLength(7);
    expect(touches.map(t => t.ordinal)).toEqual([5, 6, 7, 8, 9, 10, 11]);
    expect(touches[0]!.now).toBe('kept');
    expect(touches[1]!.now).toBe('draft');
  });
});

describe('secondThoughts', () => {
  const bindings = new Map<string, RunBindingV1>([
    ['job-1', makeBinding('job-1', [boundFix('fix-1', 'keep-size')])],
  ]);

  it('reports 0 when applied results were not changed or only undone by forget-put-back', () => {
    const events: RecordEventV1[] = [
      choiceEvent({ seq: 1, actor: 'person', jobId: 'job-1', ordinal: 0, outcome: 'omit' }), // earlier than remembered
      choiceEvent({ seq: 2, actor: 'remembered', jobId: 'job-1', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 3, actor: 'remembered', jobId: 'job-1', ordinal: 1, outcome: 'keep-size' }),
      undoneEvent({ seq: 4, jobId: 'job-1', ordinal: 1, cause: 'forget-put-back' }),
    ];
    const counts = secondThoughts({ events, bindings });
    expect(counts.get('fix-1') ?? 0).toBe(0);
    expect(counts.size).toBe(0);
  });

  it('reports 1 when one applied result was changed by a later person choice', () => {
    const events: RecordEventV1[] = [
      choiceEvent({ seq: 1, actor: 'remembered', jobId: 'job-1', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 2, actor: 'remembered', jobId: 'job-1', ordinal: 1, outcome: 'keep-size' }),
      choiceEvent({ seq: 3, actor: 'person', jobId: 'job-1', ordinal: 0, outcome: 'original' }),
    ];
    expect(secondThoughts({ events, bindings }).get('fix-1')).toBe(1);
  });

  it('reports 0 once that later choice is taken back', () => {
    const events: RecordEventV1[] = [
      choiceEvent({ seq: 1, actor: 'remembered', jobId: 'job-1', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 2, actor: 'person', jobId: 'job-1', ordinal: 0, outcome: 'original' }),
      choiceEvent({ seq: 3, actor: 'person', jobId: 'job-1', ordinal: 0, outcome: 'undone' }),
    ];
    expect(secondThoughts({ events, bindings }).size).toBe(0);
  });

  it('reports 2 across a later person choice and a person undo, counting each result at most once', () => {
    const events: RecordEventV1[] = [
      choiceEvent({ seq: 1, actor: 'remembered', jobId: 'job-1', ordinal: 0, outcome: 'keep-size' }),
      choiceEvent({ seq: 2, actor: 'remembered', jobId: 'job-1', ordinal: 1, outcome: 'keep-size' }),
      choiceEvent({ seq: 3, actor: 'remembered', jobId: 'job-1', ordinal: 2, outcome: 'keep-size' }),
      // Result 0 changed twice (both undo and person choice) -> still counts once.
      undoneEvent({ seq: 4, jobId: 'job-1', ordinal: 0, cause: 'undo' }),
      choiceEvent({ seq: 5, actor: 'person', jobId: 'job-1', ordinal: 0, outcome: 'smaller-result' }),
      // Result 1 undone by person -> second changed result.
      undoneEvent({ seq: 6, jobId: 'job-1', ordinal: 1, cause: 'undo' }),
      // Result 2 put back by Forget -> not counted.
      undoneEvent({ seq: 7, jobId: 'job-1', ordinal: 2, cause: 'forget-put-back' }),
    ];
    expect(secondThoughts({ events, bindings }).get('fix-1')).toBe(2);
  });
});
