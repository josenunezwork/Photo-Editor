// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { groupDecisionsKey } from './groupDecisionRecords';
import { currentPhotoAnswers, standingAnswerKinds, subscribePhotoAnswers } from './photoAnswers';
import { captureGroupDecision, createProjectMethodGroupDecisions, type GroupDecisionKind } from './project-methods-lazy/projectMethodGroupDecisions';
import { undoReviewDecisions } from './project-methods-lazy/undoReviewDecisions';
import { recordFix } from './projectMethodFixRecords';

const photo = { id: 'a', title: 'a', addedAt: 1, width: 8, height: 8, layerCount: 1, thumbnail: null, revisionAtAdd: 1,
  source: { kind: 'snapshot', tileDocumentId: 'tile-a' } } as unknown as LibraryDocumentRef;
const project = { id: 'p', createdAt: 5, name: 'P', documents: [photo] } as unknown as LibraryProject;
const store = createProjectMethodGroupDecisions(project);

const page = (kind: 'original' | 'left-out' | 'by-hand', at = Date.now(), jobId = 'run-1') => expect(recordFix(project,
  { jobId, ordinal: 0, kind, recordedHead: { tileDocumentId: 'tile-a', revisionAtAdd: 1, versionCount: 0 } }, photo, undefined, at)).toBe(true);
const review = (kind: GroupDecisionKind) => expect(store.setGroupDecision(captureGroupDecision('run-1', 'margin-text', kind,
  [{ ordinal: 0, documentRefId: 'a', recordedHead: { headTileDocumentId: 'tile-a', revisionAtAdd: 1, versionCount: 0 } }]))).toEqual({ ok: true });
const saved = () => {
  const read = store.load('run-1');
  return read.ok ? [...read.records.values()] : [];
};
const answer = (of = project) => currentPhotoAnswers(of).get('a')?.kind;

beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ now: 1_000 }); });
afterEach(() => { vi.useRealTimers(); });

describe('the person’s answer about a held photo', () => {
  it('is the newest one, whether the page or Review saved it', () => {
    page('original');
    vi.setSystemTime(2_000);
    review('omit');
    expect(answer()).toBe('left-out');
    page('original', 3_000);
    expect(answer()).toBe('original');
    localStorage.clear();
    page('left-out');
    review('original');
    expect(answer()).toBe('original');
  });

  it('ends when the photo changes', () => {
    review('original');
    expect(answer({ ...project, documents: [{ ...photo, revisionAtAdd: 2 }] })).toBeUndefined();
  });

  it('is never Use the Original while Review’s decisions cannot be read', () => {
    localStorage.setItem(groupDecisionsKey(project), '{');
    page('original');
    expect(answer()).toBeUndefined();
    page('left-out');
    expect(answer()).toBe('left-out');
  });

  it('is gone from both places after Review’s Undo, and readers hear of it', () => {
    page('original');
    review('original');
    const heard = vi.fn();
    const stop = subscribePhotoAnswers(heard);
    expect(undoReviewDecisions(project, store, { jobId: 'run-1', entries: saved() })).toEqual({ ok: true });
    stop();
    expect(answer()).toBeUndefined();
    expect(heard).toHaveBeenCalled();
  });

  it('stays as it was when Review’s Undo cannot be saved', () => {
    page('original');
    review('original');
    const before = { ...localStorage };
    const refuses = { undo: () => ({ ok: false, reason: 'storage' } as const) };
    expect(undoReviewDecisions(project, refuses, { jobId: 'run-1', entries: saved() })).toEqual({ ok: false, reason: 'storage' });
    expect({ ...localStorage }).toEqual(before);
  });
});

it('asks again when a newer run made a result, but never puts back a photo that was left out', () => {
  const looks = (readyIn: string) => ({
    readyRuns: new Map([['a', { jobId: readyIn, createdAt: readyIn === 'run-2' ? 200 : 100 }]]),
    runCreatedAt: new Map([['run-1', 100], ['run-2', 200]]),
  });
  const standing = (readyIn: string) => standingAnswerKinds(currentPhotoAnswers(project), looks(readyIn)).get('a');
  for (const kind of ['original', 'by-hand'] as const) {
    page(kind);
    expect([kind, standing('run-1'), standing('run-2')]).toEqual([kind, kind, undefined]);
    // Answered under the newer run: its own result, and the older run's, are both settled.
    page(kind, 2_000, 'run-2');
    expect([kind, standing('run-1'), standing('run-2')]).toEqual([kind, kind, kind]);
    localStorage.clear();
  }
  page('left-out');
  expect(standing('run-2')).toBe('left-out');
});
