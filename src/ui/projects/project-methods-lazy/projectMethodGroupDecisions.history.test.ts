// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_GROUP_DECISION_HISTORY, captureGroupDecision, createProjectMethodGroupDecisions,
} from './projectMethodGroupDecisions';

const project = { id: 'history-project', createdAt: 70 };
const key = `gimpshop.projectMethodGroupDecisions:${JSON.stringify([project.id, project.createdAt])}`;
const head = (id: string) => ({ headTileDocumentId: id, revisionAtAdd: 1, versionCount: 0 });
const row = (ordinal: number, documentRefId: string) => ({ ordinal, documentRefId, recordedHead: head(documentRefId) });
/** Exactly the entry shape main's `setGroupDecision` wrote before the reason field existed. */
const mainEntry = (jobId: string, ordinal: number, documentRefId: string, kind: 'original' | 'omit', decidedAt: number) =>
  ({ ordinal, documentRefId, recordedHead: head(documentRefId), jobId, kind, decidedAt });
const saveEnvelope = (entries: readonly object[], lastDecidedAt: number) =>
  localStorage.setItem(key, JSON.stringify({ version: 1, lastDecidedAt, entries }));
const storedEntries = () => (JSON.parse(localStorage.getItem(key)!) as { entries: Record<string, unknown>[] }).entries;
const history = () => {
  const read = createProjectMethodGroupDecisions(project).loadProjectHistory();
  if (!read.ok) throw new Error('Unreadable fixture history');
  return read.records;
};

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe('group decision hold reasons and project history', () => {
  it('stores the snapshot reason on a new decision and reads it back from history', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const store = createProjectMethodGroupDecisions(project);
    expect(store.setGroupDecision(captureGroupDecision('job-1', 'logo-overlap', 'original', [row(0, 'a'), row(1, 'b')])))
      .toEqual({ ok: true });
    expect(storedEntries().map(entry => entry.reason)).toEqual(['logo-overlap', 'logo-overlap']);
    expect(history().map(({ jobId, ordinal, reason, kind }) => [jobId, ordinal, reason, kind]))
      .toEqual([['job-1', 0, 'logo-overlap', 'original'], ['job-1', 1, 'logo-overlap', 'original']]);
  });

  it('reads a record written by main without a reason as unknown and never rewrites it to gain one', () => {
    saveEnvelope([mainEntry('old-job', 0, 'a', 'omit', 10)], 10);
    expect(history()).toEqual([{ jobId: 'old-job', ordinal: 0, documentRefId: 'a', recordedHead: head('a'), kind: 'omit',
      decidedAt: 10, reason: 'unknown' }]);
    vi.spyOn(Date, 'now').mockReturnValue(500);
    expect(createProjectMethodGroupDecisions(project).setGroupDecision(captureGroupDecision('new-job', 'margin-text', 'omit',
      [row(0, 'b')]))).toEqual({ ok: true });
    const [old, fresh] = storedEntries();
    expect(old).toEqual(mainEntry('old-job', 0, 'a', 'omit', 10));
    expect('reason' in old!).toBe(false);
    expect(fresh!.reason).toBe('margin-text');
  });

  it('spans every job, newest first, and keeps only the newest 200', () => {
    const entries = Array.from({ length: 250 }, (_, index) =>
      mainEntry(index % 2 ? 'job-b' : 'job-a', index, `doc-${index}`, 'omit', index + 1));
    saveEnvelope(entries, 250);
    const records = history();
    expect(records).toHaveLength(MAX_GROUP_DECISION_HISTORY);
    expect(records[0]!.decidedAt).toBe(250);
    expect(records.at(-1)!.decidedAt).toBe(51);
    expect(new Set(records.map(record => record.jobId))).toEqual(new Set(['job-a', 'job-b']));
    expect(records.every((record, index) => index === 0 || records[index - 1]!.decidedAt >= record.decidedAt)).toBe(true);
  });

  it('keeps load(jobId) output exactly as main returned it, with or without the new field', () => {
    saveEnvelope([
      mainEntry('job', 0, 'a', 'omit', 1),
      { ...mainEntry('job', 1, 'b', 'original', 2), reason: 'overlay-text' },
      { ...mainEntry('other', 0, 'c', 'omit', 3), reason: 'margin-text' },
    ], 3);
    const read = createProjectMethodGroupDecisions(project).load('job');
    expect(read).toEqual({ ok: true, records: new Map([
      [JSON.stringify([0, 'a']), { kind: 'omit', ordinal: 0, documentRefId: 'a', recordedHead: head('a'), decidedAt: 1 }],
      [JSON.stringify([1, 'b']), { kind: 'original', ordinal: 1, documentRefId: 'b', recordedHead: head('b'), decidedAt: 2 }],
    ]) });
    expect(read.ok && [...read.records.values()].some(record => 'reason' in record)).toBe(false);
  });

  it.each([['a number', 42], ['empty', ''], ['too long', 'x'.repeat(513)], ['null', null]])(
    'reads an invalid stored reason (%s) as absent without failing the envelope', (_label, reason) => {
    saveEnvelope([{ ...mainEntry('job', 0, 'a', 'omit', 1), reason }], 1);
    expect(history().map(record => record.reason)).toEqual(['unknown']);
    expect(createProjectMethodGroupDecisions(project).load('job').ok).toBe(true);
  });

  /** What a tab still running main does on its next write: decode known fields only, then re-serialize every entry. */
  const olderTabDecides = (entry: object, decidedAt: number) => {
    const envelope = JSON.parse(localStorage.getItem(key)!) as { entries: ReturnType<typeof mainEntry>[] };
    const entries = envelope.entries.map(({ jobId, ordinal, documentRefId, recordedHead, kind, decidedAt: at }) =>
      ({ ordinal, documentRefId, recordedHead, jobId, kind, decidedAt: at }));
    saveEnvelope([...entries, entry], decidedAt);
  };

  it('keeps a reason when an older open tab rewrites the envelope without it', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1);
    const store = createProjectMethodGroupDecisions(project);
    expect(store.setGroupDecision(captureGroupDecision('new-job', 'logo-overlap', 'omit', [row(0, 'a')]))).toEqual({ ok: true });
    olderTabDecides(mainEntry('old-job', 0, 'b', 'omit', 2), 2);
    expect(history().map(({ jobId, reason }) => [jobId, reason]))
      .toEqual([['old-job', 'unknown'], ['new-job', 'logo-overlap']]);
  });

  it('does not attach a kept reason to a decision an older tab made again later', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1);
    createProjectMethodGroupDecisions(project).setGroupDecision(captureGroupDecision('job', 'logo-overlap', 'omit', [row(0, 'a')]));
    saveEnvelope([{ ...mainEntry('job', 0, 'a', 'original', 5), recordedHead: { ...head('a'), revisionAtAdd: 2 } }], 5);
    expect(history().map(({ kind, reason }) => [kind, reason])).toEqual([['original', 'unknown']]);
  });

  it('keeps a reason when Undo fails between the reasons write and the decisions write', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1);
    const store = createProjectMethodGroupDecisions(project);
    expect(store.setGroupDecision(captureGroupDecision('job', 'logo-overlap', 'omit', [row(0, 'a'), row(1, 'b')])))
      .toEqual({ ok: true });
    // An older tab drops the entry's own reason copy, so the kept one is the only one left.
    const [first, second] = storedEntries();
    const strip = ({ reason: _reason, ...entry }: Record<string, unknown>) => entry;
    saveEnvelope([strip(first!), strip(second!)], 1);
    const failing = {
      getItem: (name: string) => localStorage.getItem(name),
      setItem: (name: string, value: string) => {
        if (name === key) throw new Error('quota');
        localStorage.setItem(name, value);
      },
    } as unknown as Storage;
    const read = store.load('job');
    if (!read.ok) throw new Error('Unreadable fixture decisions');
    const undone = [...read.records.values()].filter(record => record.ordinal === 0);
    expect(createProjectMethodGroupDecisions(project, () => failing).undo({ jobId: 'job', entries: undone }))
      .toEqual({ ok: false, reason: 'storage' });
    expect(history().map(({ ordinal, reason }) => [ordinal, reason])).toEqual([[0, 'logo-overlap'], [1, 'logo-overlap']]);
  });

  it('still fails closed on a malformed envelope', () => {
    localStorage.setItem(key, '{');
    expect(createProjectMethodGroupDecisions(project).loadProjectHistory()).toEqual({ ok: false });
  });
});
