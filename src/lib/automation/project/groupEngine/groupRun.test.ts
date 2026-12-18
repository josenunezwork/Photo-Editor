import { beforeAll, describe, expect, it } from 'vitest';

import { approveGroup, type GroupEngineApproval } from './groupApproval';
import {
  GROUP_RUN_START,
  groupRunReducer,
  nextSend,
  notSent,
  type GroupRunEvent,
  type GroupRunState,
} from './groupRun';

const refIds = Array.from({ length: 12 }, (_, index) => `ref-${String(index).padStart(2, '0')}`);
const FIRST = 'ref-07';
let approval: GroupEngineApproval;

beforeAll(async () => {
  const result = await approveGroup({
    projectId: 'project-1',
    jobId: 'job-1',
    words: 'remove the sticker',
    members: refIds.map(refId => ({ refId, headKey: `head-${refId}` })),
    recipients: 'Image service',
    sharePreviews: true,
    wholePhotos: true,
    limitMicros: 1_000_000,
    consentKey: 'key',
  }, 1);
  if (!result.ok) throw new Error(result.refusal);
  approval = result.approval;
});

function run(events: readonly GroupRunEvent[], from: GroupRunState = GROUP_RUN_START): GroupRunState {
  return events.reduce(groupRunReducer, from);
}

/** Approved, first sent and came back, released: the rest are sendable. */
function released(): GroupRunState {
  return run([{ type: 'approved', approval, first: FIRST }, { type: 'sent', refIds: [FIRST] }, { type: 'came-back', refId: FIRST }, { type: 'release' }]);
}

/** Sends whatever `nextSend` allows and reports `outcomes` for it, in the order given. */
function batch(state: GroupRunState, outcomes: ReadonlyArray<'came-back' | 'failed'>): GroupRunState {
  const ids = nextSend(state);
  expect(ids).toHaveLength(outcomes.length);
  let next = groupRunReducer(state, { type: 'sent', refIds: ids });
  outcomes.forEach((outcome, index) => { next = groupRunReducer(next, { type: outcome, refId: ids[index]! }); });
  return next;
}

describe('before approval', () => {
  it('sends nothing in offered, and release changes nothing', () => {
    expect(nextSend(GROUP_RUN_START)).toEqual([]);
    expect(groupRunReducer(GROUP_RUN_START, { type: 'release' })).toBe(GROUP_RUN_START);
    expect(groupRunReducer(GROUP_RUN_START, { type: 'sent', refIds: [FIRST] })).toBe(GROUP_RUN_START);
    expect(groupRunReducer(GROUP_RUN_START, { type: 'stop', cause: 'person' })).toBe(GROUP_RUN_START);
  });

  it('refuses a first pick outside the approval', () => {
    expect(groupRunReducer(GROUP_RUN_START, { type: 'approved', approval, first: 'ref-other' })).toBe(GROUP_RUN_START);
  });
});

describe('the first before the rest', () => {
  it('sends exactly the first, then nothing while it is in flight or shown', () => {
    const approvedState = run([{ type: 'approved', approval, first: FIRST }]);
    expect(approvedState.phase).toBe('first-sending');
    expect(approvedState.order[0]).toBe(FIRST);
    expect(approvedState.order).toHaveLength(12);
    expect(nextSend(approvedState)).toEqual([FIRST]);
    const inFlight = groupRunReducer(approvedState, { type: 'sent', refIds: [FIRST] });
    expect(nextSend(inFlight)).toEqual([]);
    const shown = groupRunReducer(inFlight, { type: 'came-back', refId: FIRST });
    expect(shown.phase).toBe('first-shown');
    expect(nextSend(shown)).toEqual([]);
    const rest = groupRunReducer(shown, { type: 'release' });
    expect(rest.phase).toBe('rest-sending');
    expect(nextSend(rest)).toEqual(refIds.filter(id => id !== FIRST).slice(0, 2));
  });

  it('ignores release while the first is being sent', () => {
    const sending = run([{ type: 'approved', approval, first: FIRST }, { type: 'sent', refIds: [FIRST] }]);
    expect(groupRunReducer(sending, { type: 'release' })).toBe(sending);
    const notYetSent = run([{ type: 'approved', approval, first: FIRST }]);
    expect(groupRunReducer(notYetSent, { type: 'release' })).toBe(notYetSent);
  });

  it('stops with first-failed when the first fails, and release is then ignored', () => {
    const failed = run([{ type: 'approved', approval, first: FIRST }, { type: 'sent', refIds: [FIRST] }, { type: 'failed', refId: FIRST }]);
    expect(failed.phase).toBe('stopped');
    expect(failed.stop).toEqual({ cause: 'first-failed' });
    expect(groupRunReducer(failed, { type: 'release' })).toBe(failed);
    expect(nextSend(failed)).toEqual([]);
    expect(notSent(failed)).toHaveLength(11);
  });

  it('refuses to record a send of anything but what nextSend allows', () => {
    const approvedState = run([{ type: 'approved', approval, first: FIRST }]);
    expect(groupRunReducer(approvedState, { type: 'sent', refIds: ['ref-00'] })).toBe(approvedState);
    expect(groupRunReducer(approvedState, { type: 'sent', refIds: [FIRST, 'ref-00'] })).toBe(approvedState);
  });
});

describe('the stop rule', () => {
  it('stops after the first batch of two both fail', () => {
    const state = batch(released(), ['failed', 'failed']);
    expect(state.phase).toBe('stopped');
    expect(state.stop).toEqual({ cause: 'two-failures' });
    expect(nextSend(state)).toEqual([]);
    expect(notSent(state)).toHaveLength(9);
  });

  it('counts by arrival: fail, came-back, fail, fail stops at the fourth outcome', () => {
    let state = batch(released(), ['failed', 'came-back']);
    expect(state.failuresInARow).toBe(0);
    state = groupRunReducer(state, { type: 'sent', refIds: nextSend(state) });
    const [a, b] = state.inFlight;
    state = groupRunReducer(state, { type: 'failed', refId: b! });
    expect(state.phase).toBe('rest-sending');
    expect(nextSend(state)).toEqual([]);
    state = groupRunReducer(state, { type: 'failed', refId: a! });
    expect(state.phase).toBe('stopped');
    expect(state.stop).toEqual({ cause: 'two-failures' });
    expect(nextSend(state)).toEqual([]);
    expect(notSent(state)).toHaveLength(7);
  });

  it('does not stop on fail, came-back, fail, came-back, and runs to done', () => {
    let state = batch(released(), ['failed', 'came-back']);
    state = batch(state, ['failed', 'came-back']);
    expect(state.phase).toBe('rest-sending');
    expect(nextSend(state)).toHaveLength(2);
    while (state.phase === 'rest-sending') state = batch(state, nextSend(state).map(() => 'came-back' as const));
    expect(state.phase).toBe('done');
    expect(notSent(state)).toEqual([]);
    expect(nextSend(state)).toEqual([]);
  });

  it('a not-right stop sends nothing more, even after the in-flight ones come back', () => {
    let state = released();
    const ids = nextSend(state);
    state = groupRunReducer(state, { type: 'sent', refIds: ids });
    state = groupRunReducer(state, { type: 'stop', cause: 'not-right' });
    expect(state.phase).toBe('stopped');
    expect(nextSend(state)).toEqual([]);
    for (const id of ids) state = groupRunReducer(state, { type: 'came-back', refId: id });
    expect(nextSend(state)).toEqual([]);
    expect(state.stop).toEqual({ cause: 'not-right' });
    expect(notSent(state)).toHaveLength(9);
  });

  it('ignores outcomes for unknown members and repeated outcomes', () => {
    let state = released();
    state = groupRunReducer(state, { type: 'sent', refIds: nextSend(state) });
    const [a] = state.inFlight;
    expect(groupRunReducer(state, { type: 'failed', refId: 'ref-other' })).toBe(state);
    state = groupRunReducer(state, { type: 'came-back', refId: a! });
    expect(groupRunReducer(state, { type: 'failed', refId: a! })).toBe(state);
    expect(groupRunReducer(state, { type: 'failed', refId: FIRST })).toBe(state);
  });
});

describe('never outside the approval', () => {
  function mulberry32(seed: number): () => number {
    let a = seed;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it('over 200 seeded random event sequences, nextSend stays inside the approval and stops for good', () => {
    const random = mulberry32(20261217);
    const approved = new Set(refIds);
    const pool = [...refIds, 'ref-outside-1', 'ref-outside-2'];
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    let sendsChecked = 0;
    for (let sequence = 0; sequence < 200; sequence += 1) {
      let state = GROUP_RUN_START;
      let ended = false;
      for (let step = 0; step < 60; step += 1) {
        const roll = random();
        const event: GroupRunEvent = roll < 0.1 ? { type: 'approved', approval, first: pick(pool) }
          : roll < 0.4 ? { type: 'sent', refIds: random() < 0.7 ? nextSend(state) : [pick(pool), pick(pool)] }
          : roll < 0.6 ? { type: 'came-back', refId: random() < 0.8 && state.inFlight.length ? pick(state.inFlight) : pick(pool) }
          : roll < 0.8 ? { type: 'failed', refId: random() < 0.8 && state.inFlight.length ? pick(state.inFlight) : pick(pool) }
          : roll < 0.95 ? { type: 'release' }
          : { type: 'stop', cause: 'person' };
        state = groupRunReducer(state, event);
        const sendable = nextSend(state);
        sendsChecked += sendable.length;
        for (const id of sendable) expect(approved.has(id)).toBe(true);
        for (const id of state.inFlight) expect(approved.has(id)).toBe(true);
        if (state.failuresInARow >= 2) expect(sendable).toEqual([]);
        if (ended) expect(sendable).toEqual([]);
        if (state.phase === 'stopped' || state.phase === 'done') ended = true;
      }
    }
    expect(sendsChecked).toBeGreaterThan(200);
  });
});
