import { describe, expect, it } from 'vitest';

import type { RecordRead } from './projectRecordDb';
import { EVENT_EXAMPLES, H, PROJECT } from './recordTestFixtures';
import { decodeRecordEvent, lookCounts, sampleBound, unattendedTurnedOn, type LookCounterKeyV1, type RecordEventV1 } from './recordEvents';

const example = <T extends RecordEventV1['type']>(type: T, overrides: Record<string, unknown> = {}): RecordEventV1 =>
  ({ ...EVENT_EXAMPLES[type], ...overrides }) as RecordEventV1;
const decodes = (value: unknown) => decodeRecordEvent(value) !== null;

describe('decodeRecordEvent: every type', () => {
  const types = Object.keys(EVENT_EXAMPLES) as RecordEventV1['type'][];
  it('has twenty-four event types', () => {
    expect(types).toHaveLength(24);
  });

  it.each(types)('decodes %s and refuses an unknown key, a missing key and v: 2', type => {
    const event = EVENT_EXAMPLES[type];
    expect(decodeRecordEvent(event)).toEqual(event);
    expect(decodes({ ...event, extra: 1 })).toBe(false);
    for (const key of Object.keys(event)) {
      const missing: Record<string, unknown> = { ...event };
      delete missing[key];
      expect(decodes(missing)).toBe(false);
    }
    expect(decodes({ ...event, v: 2 })).toBe(false);
  });

  it('refuses an unknown type and a reserved one', () => {
    expect(decodes(example('fix-proposed', { type: 'sent' }))).toBe(false);
    expect(decodes(example('fix-proposed', { type: 'exported' }))).toBe(false);
  });

  it('checks the base fields', () => {
    expect(decodes(example('fix-proposed', { seq: 0 }))).toBe(false);
    expect(decodes(example('fix-proposed', { seq: 500_000 }))).toBe(true);
    expect(decodes(example('fix-proposed', { seq: 500_001 }))).toBe(false);
    expect(decodes(example('fix-proposed', { installId: 'C'.repeat(32) }))).toBe(false);
    expect(decodes(example('fix-proposed', { projectId: '' }))).toBe(false);
    expect(decodes(example('fix-proposed', { at: -1 }))).toBe(false);
  });
});

describe('decodeRecordEvent: who may write what', () => {
  it('run-started: the actor follows who started it; one photo or more; a run id', () => {
    expect(decodes(example('run-started', { actor: 'run' }))).toBe(false);
    expect(decodes(example('run-started', { startedBy: 'schedule', actor: 'run' }))).toBe(true);
    expect(decodes(example('run-started', { startedBy: 'schedule', actor: 'person' }))).toBe(false);
    expect(decodes(example('run-started', { targetCount: 0 }))).toBe(false);
    expect(decodes(example('run-started', { targetCount: 5_001 }))).toBe(false);
    expect(decodes(example('run-started', { jobId: null }))).toBe(false);
    expect(decodes(example('run-started', { refId: 'ref-1' }))).toBe(false);
  });
  it('run-ended: by the run only', () => {
    expect(decodes(example('run-ended', { actor: 'person' }))).toBe(false);
    expect(decodes(example('run-ended', { jobId: null }))).toBe(false);
  });
  it('result-looked: by a person, a reason only for a change, at most eight shown reasons', () => {
    expect(decodes(example('result-looked', { actor: 'run' }))).toBe(false);
    expect(decodes(example('result-looked', { refId: null }))).toBe(false);
    expect(decodes(example('result-looked', { shownMs: 86_400_001 }))).toBe(false);
    expect(decodes(example('result-looked', { changedWhy: 'taste' }))).toBe(false);
    expect(decodes(example('result-looked', { verdict: 'changed', changedWhy: 'taste' }))).toBe(true);
    expect(decodes(example('result-looked', { shownReasons: Array.from({ length: 9 }, (_, i) => `r-${i}`) }))).toBe(false);
    expect(decodes(example('result-looked', { shownReasons: ['unknown-but-kept'] }))).toBe(true);
    expect(decodes(example('result-looked', { view: 'draft' }))).toBe(false);
  });
  it('result-set-aside and result-put-back: by a person, about a photo', () => {
    expect(decodes(example('result-set-aside', { actor: 'run' }))).toBe(false);
    expect(decodes(example('result-put-back', { actor: 'run' }))).toBe(false);
    expect(decodes(example('result-put-back', { refId: null }))).toBe(false);
  });
  it('result-kept: a person only, at most 16 unique fix ids', () => {
    expect(decodes(example('result-kept', { actor: 'run' }))).toBe(false);
    expect(decodes(example('result-kept', { actor: 'remembered' }))).toBe(false);
    expect(decodes(example('result-kept', { appliedFixIds: ['a', 'a'] }))).toBe(false);
    expect(decodes(example('result-kept', { appliedFixIds: Array.from({ length: 17 }, (_, i) => `f${i}`) }))).toBe(false);
  });
  it('result-undone: by a person', () => {
    expect(decodes(example('result-undone', { actor: 'run' }))).toBe(false);
  });
  it('found-later: by a person or the run', () => {
    expect(decodes(example('found-later', { actor: 'person' }))).toBe(true);
    expect(decodes(example('found-later', { actor: 'import' }))).toBe(false);
  });
  it('choice-made: by a person or a remembered choice, with a known reason and outcome', () => {
    expect(decodes(example('choice-made', { actor: 'remembered' }))).toBe(true);
    expect(decodes(example('choice-made', { actor: 'run' }))).toBe(false);
    expect(decodes(example('choice-made', { reason: 'not-a-reason' }))).toBe(false);
    expect(decodes(example('choice-made', { outcome: 'not-an-outcome' }))).toBe(false);
    expect(decodes(example('choice-made', { jobId: null }))).toBe(false);
  });
  it('fix-proposed: by a person or the run, about no photo', () => {
    expect(decodes(example('fix-proposed', { actor: 'person' }))).toBe(true);
    expect(decodes(example('fix-proposed', { refId: 'ref-1' }))).toBe(false);
  });
  it('fix-activated and fix-forgotten: a person only', () => {
    expect(decodes(example('fix-activated', { actor: 'run' }))).toBe(false);
    expect(decodes(example('fix-forgotten', { actor: 'run' }))).toBe(false);
    expect(decodes(example('fix-forgotten', { putBack: 5_001 }))).toBe(false);
  });
  it('fix-lapsed: by the run', () => {
    expect(decodes(example('fix-lapsed', { actor: 'person' }))).toBe(false);
  });
  it('look-changed, look-scope-set, left-alone-decided: by a person, outside a run', () => {
    expect(decodes(example('look-changed', { actor: 'run' }))).toBe(false);
    expect(decodes(example('look-scope-set', { jobId: 'job-1' }))).toBe(false);
    expect(decodes(example('look-scope-set', { predicate: null }))).toBe(true);
    expect(decodes(example('left-alone-decided', { count: 5_001 }))).toBe(false);
  });
  it('left-alone-decided: one photo per row, and the person can take a choice back', () => {
    expect(decodes(example('left-alone-decided', { refId: 'ref-1', decision: 'use-the-look' }))).toBe(true);
    expect(decodes(example('left-alone-decided', { refId: 'ref-1', decision: 'leave' }))).toBe(true);
    expect(decodes(example('left-alone-decided', { refId: 'ref-1', decision: 'suggest-a-look' }))).toBe(true);
    expect(decodes(example('left-alone-decided', { refId: 'ref-1', decision: 'skip' }))).toBe(false);
    expect(decodes(example('left-alone-decided', { refId: 'ref-1', decision: 'use-the-look', actor: 'run' }))).toBe(false);
  });
  it('autonomy-set: a person only', () => {
    expect(decodes(example('autonomy-set', { actor: 'run' }))).toBe(false);
    expect(decodes(example('autonomy-set', { refId: 'ref-1' }))).toBe(false);
    expect(decodes(example('autonomy-set', { folderDigest: 'photos/new' }))).toBe(false);
    expect(decodes(example('autonomy-set', { folderDigest: null }))).toBe(false);
  });
  it('draft-evicted and draft-rebuilt: about a photo; a rebuild by the run', () => {
    expect(decodes(example('draft-evicted', { actor: 'person' }))).toBe(true);
    expect(decodes(example('draft-evicted', { refId: null }))).toBe(false);
    expect(decodes(example('draft-rebuilt', { actor: 'person' }))).toBe(false);
  });
  it('legacy-copied: by the import only', () => {
    expect(decodes(example('legacy-copied', { actor: 'person' }))).toBe(false);
    expect(decodes(example('legacy-copied', { rows: 100_001 }))).toBe(false);
  });
});

describe('lookCounts', () => {
  const counter: LookCounterKeyV1 = { lookContentDigest: H('3'), codeDigest: H('9'), fixSetDigest: H('5') };
  let seq = 0;
  const look = (overrides: Record<string, unknown> = {}): RecordEventV1 => example('result-looked', { seq: (seq += 1), ...overrides });

  it('does not count a look under 2,000 ms', () => {
    expect(lookCounts([look({ shownMs: 1_999 })], counter).everyLook.looked).toBe(0);
  });
  it('replaces an earlier look at the same result with the later one', () => {
    const counts = lookCounts([look({ verdict: 'changed', changedWhy: 'mistake' }), look()], counter);
    expect(counts.everyLook).toEqual({ looked: 1, changed: 0 });
  });
  it('does not count a different counter', () => {
    expect(lookCounts([look({ counter: { ...counter, codeDigest: H('8') } })], counter).everyLook.looked).toBe(0);
  });
  it('counts a change with no reason, not one of taste', () => {
    expect(lookCounts([look({ resultId: 'a', verdict: 'changed', changedWhy: 'taste' })], counter).everyLook.changed).toBe(0);
    expect(lookCounts([look({ resultId: 'a', verdict: 'changed', changedWhy: null })], counter).everyLook.changed).toBe(1);
  });
  it('reports sample and every look apart', () => {
    const counts = lookCounts([look({ resultId: 'a' }), look({ resultId: 'b', sampled: false, verdict: 'changed', changedWhy: 'mistake' })], counter);
    expect(counts).toEqual({ sample: { looked: 1, changed: 0 }, everyLook: { looked: 2, changed: 1 } });
  });
});

describe('sampleBound and unattendedTurnedOn', () => {
  it('bounds the changed share only with enough looks', () => {
    expect(sampleBound(0, 59)).toBeNull();
    expect(sampleBound(0, 60)).toBe(3 / 60);
    expect(sampleBound(1, 150)).toBe(4.7 / 150);
    expect(sampleBound(4, 1_000)).toBeNull();
  });
  const reader = (rows: readonly RecordEventV1[], more: Partial<RecordRead<RecordEventV1>> = {}) =>
    ({ readEventsOfType: async () => ({ rows, unreadable: 0, truncated: false, ...more }) });
  const FOLDER = H('f');
  it('is off with no event and follows the latest one for the folder', async () => {
    expect(await unattendedTurnedOn(reader([]), PROJECT, FOLDER)).toBe(false);
    expect(await unattendedTurnedOn(reader([example('autonomy-set', { seq: 1, on: true })]), PROJECT, FOLDER)).toBe(true);
    expect(await unattendedTurnedOn(reader([example('autonomy-set', { seq: 2, on: false }), example('autonomy-set', { seq: 1, on: true })]), PROJECT, FOLDER)).toBe(false);
  });
  it('never lets a tick for one folder answer for another', async () => {
    const ticked = reader([example('autonomy-set', { seq: 1, on: true }), example('autonomy-set', { seq: 2, folderDigest: H('e'), on: false })]);
    expect(await unattendedTurnedOn(ticked, PROJECT, H('e'))).toBe(false);
    expect(await unattendedTurnedOn(ticked, PROJECT, H('0'))).toBe(false);
    expect(await unattendedTurnedOn(ticked, PROJECT, FOLDER)).toBe(true);
  });
  it('is off when any autonomy-set row is unreadable or the read stopped early', async () => {
    const on = [example('autonomy-set', { seq: 1, on: true })];
    expect(await unattendedTurnedOn(reader(on, { unreadable: 1 }), PROJECT, FOLDER)).toBe(false);
    expect(await unattendedTurnedOn(reader(on, { truncated: true }), PROJECT, FOLDER)).toBe(false);
  });
});
