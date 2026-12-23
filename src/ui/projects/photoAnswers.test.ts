// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectPhotoOpenRun } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { groupDecisionsKey } from './groupDecisionRecords';
import { currentPhotoAnswers, standingAnswerKinds, subscribePhotoAnswers } from './photoAnswers';
import { captureGroupDecision, createProjectMethodGroupDecisions } from './project-methods-lazy/projectMethodGroupDecisions';
import { takeBackSaved } from './catalogue-flow/deliveryStep';
import { recordFix } from './projectMethodFixRecords';
import { storageKey } from './projectMethodFixes';

const photo = { id: 'a', title: 'a', addedAt: 1, width: 8, height: 8, layerCount: 1, thumbnail: null, revisionAtAdd: 1,
  source: { kind: 'snapshot', tileDocumentId: 'tile-a' } } as unknown as LibraryDocumentRef;
const project = { id: 'p', createdAt: 5, name: 'P', documents: [photo] } as unknown as LibraryProject;
const store = createProjectMethodGroupDecisions(project);

/** The Fix ledger alone: what a Ready card saves, and all that an earlier version's Undo left of an answer. */
const ledger = (kind: 'original' | 'left-out' | 'by-hand', jobId = 'run-1') => expect(recordFix(project,
  { jobId, ordinal: 0, kind, recordedHead: { tileDocumentId: 'tile-a', revisionAtAdd: 1, versionCount: 0 } }, photo)).toBe(true);
/** An earlier version's Review group buttons: the delivery decision alone. */
const review = (kind: 'original' | 'left-out', jobId = 'run-1') => expect(store.setGroupDecision(captureGroupDecision(jobId, 'margin-text',
  kind === 'original' ? 'original' : 'omit',
  [{ ordinal: 0, documentRefId: 'a', recordedHead: { headTileDocumentId: 'tile-a', revisionAtAdd: 1, versionCount: 0 } }]))).toEqual({ ok: true });
/** The page's buttons and Review's one-photo menu, for a photo the run held: both records. */
const page = (kind: 'original' | 'left-out', jobId = 'run-1') => { ledger(kind, jobId); review(kind, jobId); };
const saved = (jobId: string) => {
  const read = store.load(jobId);
  return { jobId, entries: read.ok ? [...read.records.values()] : [] };
};
const undo = (jobId = 'run-1') => expect(takeBackSaved({ project, jobId, store }, saved(jobId).entries)).toEqual({ ok: true, taken: 1 });
/** Review's Undo before both places were cleared: the ledger record stays. */
const oldUndo = (jobId = 'run-1') => expect(store.undo(saved(jobId))).toEqual({ ok: true });
const stored = () => new Map(Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!)
  .map(key => [key, localStorage.getItem(key)]));

/** `run-1` and the newer `run-2` both held the photo and ended, at 100 and 200, unless a test says otherwise. */
const run = (jobId: 'run-1' | 'run-2', state: Partial<ProjectPhotoOpenRun> = {}): ProjectPhotoOpenRun => {
  const createdAt = jobId === 'run-1' ? 100 : 200;
  return { jobId, createdAt, madeAt: createdAt, endedAt: createdAt, ready: false, ...state };
};
const answer = (open: readonly ProjectPhotoOpenRun[] = [run('run-1')], of = project) => standingAnswerKinds(currentPhotoAnswers(of),
  { openRuns: new Map([['a', open]]), runCreatedAt: new Map([['run-1', 100], ['run-2', 200]]) }).get('a');
const bothHeld = [run('run-1'), run('run-2')];
const at = (time: number) => vi.setSystemTime(time);

beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ now: 1_000 }); });
afterEach(() => { vi.useRealTimers(); });

describe('the person’s answer about a held photo', () => {
  it('is the newest one, whether the page or Review saved it', () => {
    page('left-out');
    undo();
    review('original');
    expect(answer()).toBe('original');
    undo();
    at(2_000);
    page('left-out');
    expect(answer()).toBe('left-out');
  });

  it('ends when the photo changes', () => {
    review('original');
    expect(answer(undefined, { ...project, documents: [{ ...photo, revisionAtAdd: 2 }] })).toBeUndefined();
  });

  it.each([['Review’s decisions', groupDecisionsKey(project)], ['the Fix ledger', storageKey(project)]])(
    'is never Use the Original while %s cannot be read', (_place, key) => {
      page('original');
      const before = localStorage.getItem(key)!;
      localStorage.setItem(key, '{');
      expect(answer()).toBeUndefined();
      localStorage.setItem(key, before);
      expect(answer()).toBe('original');
    });

  it('is gone from both places after Review’s Undo, and readers hear of it', () => {
    page('original');
    const heard = vi.fn();
    const stop = subscribePhotoAnswers(heard);
    undo();
    stop();
    expect(currentPhotoAnswers(project).size).toBe(0);
    expect(heard).toHaveBeenCalled();
  });

  it('stays as it was when Review’s Undo cannot be saved', () => {
    page('original');
    const before = stored();
    expect(before.get(storageKey(project))).toContain('"original"');
    const refuses = { ...store, undo: () => ({ ok: false, reason: 'storage' } as const) };
    expect(takeBackSaved({ project, jobId: 'run-1', store: refuses }, saved('run-1').entries)).toEqual({ ok: false, reason: 'storage' });
    expect(stored()).toEqual(before);
  });
});

describe('a Use the Original that an earlier version’s Undo left in the Fix ledger', () => {
  it('no longer settles a photo its run held, and stays on record', () => {
    page('original');
    oldUndo();
    const before = stored();
    expect(answer()).toBeUndefined();
    // Nor beside an older run's result for the photo, or once its own run is off the record.
    expect(answer([run('run-2', { ready: true }), run('run-1')])).toBeUndefined();
    expect(answer([run('run-2')])).toBeUndefined();
    expect(stored()).toEqual(before);
    review('original');
    expect(answer()).toBe('original');
  });

  it('is not a Ready card’s answer once the same run makes a result for the photo', () => {
    page('original');
    oldUndo();
    // Use a Smaller Size, Keep Size and the others turn the held photo into a result of the same run.
    const result = [run('run-1', { ready: true, madeAt: 2_000 })];
    expect(answer(result)).toBeUndefined();
    at(3_000);
    ledger('original');
    expect(answer(result)).toBe('original');
  });

  it('does not touch a Ready card’s Use the Original, which only the ledger ever held, or a Leave Out', () => {
    ledger('original');
    expect(answer([run('run-1', { ready: true })])).toBe('original');
    ledger('left-out');
    expect(answer()).toBe('left-out');
  });
});

describe('a Use the Original given before its run ended, which only the Fix ledger ever held', () => {
  it.each([
    ['settles the photo while the run is going, paused or stopped', Infinity, 'original'],
    ['still settles it once the run has ended', 1_001, 'original'],
    ['reads as taken back when it was given as the run ended, or later', 1_000, undefined],
  ])('%s', (_name, endedAt, expected) => {
    ledger('original');
    expect(answer([run('run-1', { endedAt })])).toBe(expected);
  });

  it('does not outlive a result the same run makes later, or Review’s Undo of a later answer', () => {
    ledger('original');
    expect(answer([run('run-1', { endedAt: 1_500, ready: true, madeAt: 2_000 })])).toBeUndefined();
    at(2_000);
    review('original');
    expect(answer([run('run-1', { endedAt: 1_500 })])).toBe('original');
    undo();
    expect(answer([run('run-1', { endedAt: 1_500 })])).toBeUndefined();
  });
});

describe('two runs that held the same photo', () => {
  it.each([['both places', page, undo], ['Review’s decisions alone', review, undo], ['both places, undone by an earlier version', page, oldUndo]] as const)(
    'make it wait again when the newer answer is undone: %s', (_name, decide, takeBack) => {
      decide('original', 'run-1');
      at(2_000);
      decide('original', 'run-2');
      expect(answer(bothHeld)).toBe('original');
      takeBack('run-2');
      expect(answer(bothHeld)).toBeUndefined();
      at(3_000);
      review('original', 'run-2');
      expect(answer(bothHeld)).toBe('original');
    });

  it('keep the newer run’s answer when the older one is undone', () => {
    page('original', 'run-1');
    page('original', 'run-2');
    undo('run-1');
    expect(answer(bothHeld)).toBe('original');
  });

  it('go by the answer given last, not by the newest run', () => {
    page('left-out', 'run-2');
    at(2_000);
    page('original', 'run-1');
    expect(answer(bothHeld)).toBe('original');
    undo('run-1');
    expect(answer(bothHeld)).toBe('left-out');
    undo('run-2');
    page('original', 'run-2');
    at(3_000);
    page('left-out', 'run-1');
    expect(answer(bothHeld)).toBe('left-out');
  });
});

it('asks again when the answer’s own run made a result after it, even with Review’s decision still there', () => {
  page('original');
  expect(answer([run('run-1', { ready: true, madeAt: 2_000 })])).toBeUndefined();
});

it('asks again when a result was made after the answer, but never puts back a photo that was left out', () => {
  const beside = (madeAt: number) => [run('run-1', { ready: true }), run('run-2', { ready: true, madeAt })];
  for (const kind of ['original', 'by-hand'] as const) {
    ledger(kind);
    // Made at 900, before the person answered at 1000: their answer is the last word, though the run is newer.
    expect([kind, answer(beside(900)), answer(beside(1_100))]).toEqual([kind, kind, undefined]);
    // Answered under the newer run: its own result, and the older run's, are both settled.
    at(2_000);
    ledger(kind, 'run-2');
    expect([kind, answer(beside(1_100))]).toEqual([kind, kind]);
    localStorage.clear();
    at(1_000);
  }
  ledger('left-out');
  expect(answer(beside(1_100))).toBe('left-out');
});
