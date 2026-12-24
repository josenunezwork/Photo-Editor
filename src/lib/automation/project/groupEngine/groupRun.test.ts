import { beforeAll, describe, expect, it } from 'vitest';

import { approveGroup, type GroupEngineApproval, type GroupEngineFactsV1 } from './groupApproval';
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
/** The yes that names the group; `rest` is the one for the photos after the first; `correction` names the first alone. */
let approval: GroupEngineApproval;
let rest: GroupEngineApproval;
let correction: GroupEngineApproval;

async function yes(over: Partial<GroupEngineFactsV1> = {}, at = 1): Promise<GroupEngineApproval> {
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
    ...over,
  }, at);
  if (!result.ok) throw new Error(result.refusal);
  return result.approval;
}

const only = (...ids: readonly string[]) => ids.map(refId => ({ refId, headKey: `head-${refId}` }));

beforeAll(async () => {
  approval = await yes();
  rest = await yes({}, 2);
  correction = await yes({ words: 'keep the bolt holes', members: only(FIRST) }, 3);
});

function run(events: readonly GroupRunEvent[], from: GroupRunState = GROUP_RUN_START): GroupRunState {
  return events.reduce(groupRunReducer, from);
}

/** Approved, the first sent and back: the person is looking at it. */
function shownFirst(): GroupRunState {
  return run([{ type: 'approved', approval, first: FIRST }, { type: 'sent', refIds: [FIRST] }, { type: 'came-back', refId: FIRST }]);
}

/** The first came back and the person said yes again: the rest are sendable. */
function released(): GroupRunState {
  return groupRunReducer(shownFirst(), { type: 'release', approval: rest });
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
    expect(groupRunReducer(GROUP_RUN_START, { type: 'release', approval: rest })).toBe(GROUP_RUN_START);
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
    const sendingRest = groupRunReducer(shown, { type: 'release', approval: rest });
    expect(sendingRest.phase).toBe('rest-sending');
    expect(nextSend(sendingRest)).toEqual(refIds.filter(id => id !== FIRST).slice(0, 2));
  });

  it('ignores release while the first is being sent', () => {
    const sending = run([{ type: 'approved', approval, first: FIRST }, { type: 'sent', refIds: [FIRST] }]);
    expect(groupRunReducer(sending, { type: 'release', approval: rest })).toBe(sending);
    const notYetSent = run([{ type: 'approved', approval, first: FIRST }]);
    expect(groupRunReducer(notYetSent, { type: 'release', approval: rest })).toBe(notYetSent);
  });

  it('stops with first-failed when the first fails, and release is then ignored', () => {
    const failed = run([{ type: 'approved', approval, first: FIRST }, { type: 'sent', refIds: [FIRST] }, { type: 'failed', refId: FIRST }]);
    expect(failed.phase).toBe('stopped');
    expect(failed.stop).toEqual({ cause: 'first-failed' });
    expect(groupRunReducer(failed, { type: 'release', approval: rest })).toBe(failed);
    expect(nextSend(failed)).toEqual([]);
    expect(notSent(failed)).toHaveLength(11);
  });

  it('refuses to record a send of anything but what nextSend allows', () => {
    const approvedState = run([{ type: 'approved', approval, first: FIRST }]);
    expect(groupRunReducer(approvedState, { type: 'sent', refIds: ['ref-00'] })).toBe(approvedState);
    expect(groupRunReducer(approvedState, { type: 'sent', refIds: [FIRST, 'ref-00'] })).toBe(approvedState);
  });
});

describe('the rest need a yes of their own', () => {
  it('a release with the yes already held, or one that does not name every unsent photo, sends nothing', async () => {
    const shown = shownFirst();
    const missingOne = await yes({ members: only(...refIds.slice(0, 11)) });
    const aStranger = await yes({ members: only(...refIds, 'ref-other') });
    for (const refused of [approval, correction, missingOne, aStranger]) {
      const after = groupRunReducer(shown, { type: 'release', approval: refused });
      expect(after).toBe(shown);
      expect(nextSend(after)).toEqual([]);
    }
  });

  it('once released, the run goes by the new yes', () => {
    expect(released().approval).toBe(rest);
  });
});

describe('a correction of the first', () => {
  it('a correction sends exactly one photo and the rest wait for a new yes', () => {
    const correcting = groupRunReducer(shownFirst(), { type: 'correct', approval: correction });
    expect(correcting).toMatchObject({ phase: 'first-sending', correcting: true, inFlight: [FIRST] });
    expect(nextSend(correcting)).toEqual([]);
    // No yes that names another photo is held while it is out, so no path to the rest exists.
    expect(correcting.approval?.facts.members.map(member => member.refId)).toEqual([FIRST]);
    expect(groupRunReducer(correcting, { type: 'release', approval: rest })).toBe(correcting);
    const back = groupRunReducer(correcting, { type: 'came-back', refId: FIRST });
    expect(back).toMatchObject({ phase: 'first-shown', correcting: false });
    expect(nextSend(back)).toEqual([]);
    // Neither the yes before the correction's words nor the correction's own yes lets the rest go.
    expect(nextSend(groupRunReducer(back, { type: 'release', approval: correction }))).toEqual([]);
    expect(nextSend(groupRunReducer(back, { type: 'release', approval: rest }))).toHaveLength(2);
  });

  it('is taken only for the first photo alone, and only while its result is on screen', () => {
    const shown = shownFirst();
    expect(groupRunReducer(shown, { type: 'correct', approval: rest })).toBe(shown);
    for (const state of [GROUP_RUN_START, run([{ type: 'approved', approval, first: FIRST }]), released()]) {
      expect(groupRunReducer(state, { type: 'correct', approval: correction })).toBe(state);
      expect(groupRunReducer(state, { type: 'resend', approval: correction })).toBe(state);
    }
  });

  it('one that did not go out leaves the first result standing', () => {
    const correcting = groupRunReducer(shownFirst(), { type: 'correct', approval: correction });
    const stands = groupRunReducer(correcting, { type: 'correction-not-sent' });
    expect(stands).toMatchObject({ phase: 'first-shown', correcting: false, inFlight: [] });
    expect(stands.outcomes.get(FIRST)).toBe('came-back');
    expect(groupRunReducer(stands, { type: 'correction-not-sent' })).toBe(stands);
  });

  it('sent again from the start, the first photo is the only one that may go', () => {
    let state = groupRunReducer(shownFirst(), { type: 'resend', approval: correction });
    expect(nextSend(state)).toEqual([FIRST]);
    state = groupRunReducer(state, { type: 'sent', refIds: [FIRST] });
    expect(nextSend(state)).toEqual([]);
    state = groupRunReducer(state, { type: 'came-back', refId: FIRST });
    expect(state.phase).toBe('first-shown');
    expect(nextSend(state)).toEqual([]);
  });

  it('a stop while it is out ends the run with the rest unsent', () => {
    let state = groupRunReducer(shownFirst(), { type: 'correct', approval: correction });
    state = groupRunReducer(state, { type: 'stop', cause: 'person' });
    expect(state.phase).toBe('stopped');
    for (const event of [{ type: 'came-back', refId: FIRST }, { type: 'release', approval: rest }] as const) {
      expect(groupRunReducer(state, event)).toBe(state);
    }
    expect(nextSend(state)).toEqual([]);
    expect(notSent(state)).toHaveLength(11);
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

  it('over 200 seeded random event sequences, nextSend stays inside the yes held and stops for good', () => {
    const random = mulberry32(20261217);
    const approved = new Set(refIds);
    const pool = [...refIds, 'ref-outside-1', 'ref-outside-2'];
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    const yeses = [approval, rest, correction];
    let sendsChecked = 0;
    let corrections = 0;
    for (let sequence = 0; sequence < 200; sequence += 1) {
      let state = GROUP_RUN_START;
      let ended = false;
      for (let step = 0; step < 60; step += 1) {
        const roll = random();
        const event: GroupRunEvent = roll < 0.1 ? { type: 'approved', approval, first: pick(pool) }
          : roll < 0.4 ? { type: 'sent', refIds: random() < 0.7 ? nextSend(state) : [pick(pool), pick(pool)] }
          : roll < 0.6 ? { type: 'came-back', refId: random() < 0.8 && state.inFlight.length ? pick(state.inFlight) : pick(pool) }
          : roll < 0.8 ? { type: 'failed', refId: random() < 0.8 && state.inFlight.length ? pick(state.inFlight) : pick(pool) }
          : roll < 0.88 ? { type: 'release', approval: pick(yeses) }
          : roll < 0.95 ? pick([{ type: 'correct', approval: pick(yeses) }, { type: 'resend', approval: pick(yeses) }, { type: 'correction-not-sent' }] as const)
          : { type: 'stop', cause: 'person' };
        state = groupRunReducer(state, event);
        const sendable = nextSend(state);
        sendsChecked += sendable.length;
        if (state.approval === correction) corrections += 1;
        const named = new Set(state.approval?.facts.members.map(member => member.refId));
        for (const id of sendable) expect(approved.has(id) && named.has(id)).toBe(true);
        for (const id of state.inFlight) expect(approved.has(id)).toBe(true);
        if (state.failuresInARow >= 2) expect(sendable).toEqual([]);
        if (ended) expect(sendable).toEqual([]);
        if (state.phase === 'stopped' || state.phase === 'done') ended = true;
      }
    }
    expect(sendsChecked).toBeGreaterThan(200);
    expect(corrections).toBeGreaterThan(0);
  });
});
