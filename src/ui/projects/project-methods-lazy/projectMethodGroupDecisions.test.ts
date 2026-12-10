// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  captureGroupDecision, createProjectMethodGroupDecisions, groupDecisionRowKey, type GroupDecisionStore,
} from './projectMethodGroupDecisions';

const project = { id: 'decision-project', createdAt: 50 };
const row = (ordinal: number, documentRefId: string, head = documentRefId) => ({
  ordinal, documentRefId, recordedHead: { headTileDocumentId: head, revisionAtAdd: 1, versionCount: 0 },
});
const a = row(0, 'a');
const b = row(1, 'b');
const snapshot = (rows = [a, b], jobId = 'job') => captureGroupDecision(jobId, 'reason', 'omit', rows);
const records = (store: GroupDecisionStore, job = 'job') => {
  const read = store.load(job);
  if (!read.ok) throw new Error('Unreadable fixture store');
  return [...read.records.values()];
};

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe('local group decision storage', () => {
  it('writes only frozen captured tuples and keeps project creation and job identities isolated', () => {
    const mutable = [row(0, 'a'), row(1, 'b')];
    const captured = snapshot(mutable);
    mutable[0]!.recordedHead.headTileDocumentId = 'replaced-after-open';
    mutable.push(row(2, 'c'));
    const store = createProjectMethodGroupDecisions(project);
    expect(store.setGroupDecision(snapshot([row(2, 'sentinel')], 'other-job'))).toEqual({ ok: true });
    expect(store.setGroupDecision(captured)).toEqual({ ok: true });
    expect(records(store).map(({ ordinal, documentRefId, recordedHead }) => ({ ordinal, documentRefId, recordedHead }))).toEqual([a, b]);
    expect(records(store, 'other-job').map(entry => entry.documentRefId)).toEqual(['sentinel']);
    expect(records(createProjectMethodGroupDecisions({ ...project, createdAt: 51 }))).toEqual([]);
  });

  it('compares undo tokens even when a later decision is made at the same wall-clock time', () => {
    vi.spyOn(Date, 'now').mockReturnValue(123);
    const store = createProjectMethodGroupDecisions(project);
    expect(store.setGroupDecision(snapshot())).toEqual({ ok: true });
    const entries = records(store);
    expect(store.undo({ jobId: 'job', entries })).toEqual({ ok: true });
    const reopened = createProjectMethodGroupDecisions(project);
    expect(reopened.setGroupDecision(snapshot([a]))).toEqual({ ok: true });
    expect(reopened.undo({ jobId: 'job', entries })).toEqual({ ok: false, reason: 'stale' });
    expect(records(reopened).map(groupDecisionRowKey)).toEqual([groupDecisionRowKey(a)]);
  });

  it('keeps a superseding record and an unrelated record when undo removes only remaining matching entries', () => {
    const store = createProjectMethodGroupDecisions(project);
    expect(store.setGroupDecision(snapshot())).toEqual({ ok: true });
    const entries = records(store);
    const newer = row(0, 'a', 'a-new-head');
    expect(store.setGroupDecision(captureGroupDecision('job', 'reason', 'original', [newer]))).toEqual({ ok: true });
    expect(store.setGroupDecision(snapshot([row(2, 'c')]))).toEqual({ ok: true });
    expect(store.undo({ jobId: 'job', entries })).toEqual({ ok: true });
    expect(records(store).map(({ documentRefId, kind }) => [documentRefId, kind])).toEqual([['a', 'original'], ['c', 'omit']]);
  });

  it.each([
    '{',
    '{"version":2,"lastDecidedAt":1,"entries":[]}',
    '{"version":1,"lastDecidedAt":1,"entries":[{"kind":"accept"}]}',
    JSON.stringify({ version: 1, lastDecidedAt: 1, entries: [0, 1].map(() => ({ ...a, jobId: 'job', kind: 'omit', decidedAt: 1 })) }),
  ])('fails closed and preserves corrupt data (%s)', raw => {
    const setItem = vi.fn();
    const store = createProjectMethodGroupDecisions(project, () => ({ getItem: () => raw, setItem } as unknown as Storage));
    expect(store.load('job')).toEqual({ ok: false });
    expect(store.setGroupDecision(snapshot())).toEqual({ ok: false, reason: 'storage' });
    expect(setItem).not.toHaveBeenCalled();
  });

  it('handles a throwing storage getter and an atomic write failure', () => {
    const inaccessible = createProjectMethodGroupDecisions(project, () => { throw new Error('disabled'); });
    expect(inaccessible.load('job')).toEqual({ ok: false });
    expect(inaccessible.setGroupDecision(snapshot())).toEqual({ ok: false, reason: 'storage' });
    const port = { getItem: () => null, setItem: vi.fn(() => { throw new Error('quota'); }) } as unknown as Storage;
    const store = createProjectMethodGroupDecisions(project, () => port);
    const change = vi.fn();
    const unsubscribe = store.subscribe(change);
    expect(store.setGroupDecision(snapshot())).toEqual({ ok: false, reason: 'storage' });
    expect(records(store)).toEqual([]);
    expect(change).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('invalidates stable subscribed snapshots on same-visit and cross-tab writes', () => {
    const writer = createProjectMethodGroupDecisions(project);
    const reader = createProjectMethodGroupDecisions(project);
    const initial = reader.snapshot('job');
    expect(reader.snapshot('job')).toBe(initial);
    const change = vi.fn();
    const unsubscribe = reader.subscribe(change);
    writer.setGroupDecision(snapshot());
    expect(change).toHaveBeenCalledTimes(1);
    expect(reader.snapshot('job')).not.toBe(initial);
    const key = Object.keys(localStorage).find(name => name.startsWith('gimpshop.projectMethodGroupDecisions:'))!;
    window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated' }));
    expect(change).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new StorageEvent('storage', { key }));
    expect(change).toHaveBeenCalledTimes(2);
    unsubscribe();
    window.dispatchEvent(new StorageEvent('storage', { key }));
    expect(change).toHaveBeenCalledTimes(2);
  });
});
