import { describe, expect, it } from 'vitest';
import {
  MAX_REVIEW_LEDGER_ENTRIES_PER_JOB, MAX_REVIEW_LEDGER_JOBS, readReviewLedger, recordReviewLedgerEntry, reviewLedgerKey,
  type ReviewLedgerEntry, type ReviewLedgerStorage,
} from './reviewLedgerStore';

function memoryStorage(): ReviewLedgerStorage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
  };
}

const entry = (ordinal: number, at: number, kind: ReviewLedgerEntry['kind'] = 'keep-size',
  holdReason: ReviewLedgerEntry['holdReason'] = 'source-enlargement-required'): ReviewLedgerEntry => ({ ordinal, kind, holdReason, at });

describe('review ledger store', () => {
  it('keys one value per project and job and reads the newest entry per ordinal', () => {
    const local = memoryStorage();
    const s = () => local;
    expect(recordReviewLedgerEntry('p', 'job-1', entry(0, 10), s)).toBe(true);
    expect(recordReviewLedgerEntry('p', 'job-1', entry(0, 20, 'product-click', 'not-separated'), s)).toBe(true);
    expect(recordReviewLedgerEntry('p', 'job-1', entry(1, 15, 'margin-text-leave-out', 'margin-text'), s)).toBe(true);
    expect([...local.map.keys()]).toEqual([`gimpshop.projectMethodReviewLedger.v1:${JSON.stringify(['p', 'job-1'])}`]);
    expect(JSON.parse(local.map.get(reviewLedgerKey('p', 'job-1'))!)).toMatchObject({ v: 1 });
    const read = readReviewLedger('p', 'job-1', s);
    expect(read.get(0)).toEqual(entry(0, 20, 'product-click', 'not-separated'));
    expect(read.get(1)?.kind).toBe('margin-text-leave-out');
    expect(readReviewLedger('p', 'job-2', s).size).toBe(0);
    expect(readReviewLedger('other', 'job-1', s).size).toBe(0);
  });

  it('ignores a corrupt key, another version and malformed or unknown-kind entries', () => {
    const local = memoryStorage();
    const s = () => local;
    local.setItem(reviewLedgerKey('p', 'corrupt'), '{not json');
    local.setItem(reviewLedgerKey('p', 'v2'), JSON.stringify({ v: 2, entries: [entry(0, 1)] }));
    local.setItem(reviewLedgerKey('p', 'mixed'), JSON.stringify({ v: 1, entries: [
      entry(0, 1), { ...entry(1, 1), kind: 'teleport' }, { ...entry(2, 1), holdReason: 'raw failure text' },
      { ...entry(3, 1), ordinal: -1 }, null, 'x', entry(4, 2, 'smaller-result'),
    ] }));
    expect(readReviewLedger('p', 'corrupt', s).size).toBe(0);
    expect(readReviewLedger('p', 'v2', s).size).toBe(0);
    expect([...readReviewLedger('p', 'mixed', s).keys()]).toEqual([0, 4]);
    // A newer build's value is never written over.
    const v2 = local.getItem(reviewLedgerKey('p', 'v2'));
    expect(recordReviewLedgerEntry('p', 'v2', entry(5, 5), s)).toBe(false);
    expect(local.getItem(reviewLedgerKey('p', 'v2'))).toBe(v2);
    // Malformed entries are refused before storage is touched.
    expect(recordReviewLedgerEntry('p', 'job', { ...entry(0, 1), holdReason: 'raw text' as never }, s)).toBe(false);
    expect(recordReviewLedgerEntry('p', 'job', { ...entry(0, 1), kind: 'other' as never }, s)).toBe(false);
    expect(local.getItem(reviewLedgerKey('p', 'job'))).toBeNull();
  });

  it('reads and writes nothing when storage is missing or throws', () => {
    expect(recordReviewLedgerEntry('p', 'j', entry(0, 1), () => null)).toBe(false);
    expect(readReviewLedger('p', 'j', () => null).size).toBe(0);
    const throwing = { ...memoryStorage(), setItem: () => { throw new Error('QuotaExceededError'); } };
    expect(recordReviewLedgerEntry('p', 'j', entry(0, 1), () => throwing)).toBe(false);
    expect(readReviewLedger('p', 'j', () => { throw new Error('denied'); }).size).toBe(0);
  });

  it('caps entries per job and jobs per project, evicting the oldest', () => {
    const local = memoryStorage();
    const s = () => local;
    for (let i = 0; i < MAX_REVIEW_LEDGER_ENTRIES_PER_JOB + 3; i++) recordReviewLedgerEntry('p', 'big', entry(i, 1000 + i), s);
    const stored = JSON.parse(local.getItem(reviewLedgerKey('p', 'big'))!) as { entries: ReviewLedgerEntry[] };
    expect(stored.entries).toHaveLength(MAX_REVIEW_LEDGER_ENTRIES_PER_JOB);
    expect(stored.entries[0]!.ordinal).toBe(3);
    // Jobs: 'big' is newest (at >= 1000); five more jobs at increasing times evict the oldest each time.
    for (let j = 0; j < MAX_REVIEW_LEDGER_JOBS; j++) recordReviewLedgerEntry('p', `job-${j}`, entry(0, 1 + j), s);
    recordReviewLedgerEntry('other-project', 'job-x', entry(0, 0), s);
    const kept = [...local.map.keys()].filter(key => key.includes('"p"')).map(key => JSON.parse(key.slice(key.indexOf('['))) [1]);
    expect(kept.sort()).toEqual(['big', 'job-1', 'job-2', 'job-3', 'job-4']);
    expect(local.getItem(reviewLedgerKey('other-project', 'job-x'))).not.toBeNull();
  });

  it('keeps the evicted job when the new job write fails, and evicts only after the new value is stored', () => {
    const local = memoryStorage();
    let failKey: string | null = null;
    const failing: ReviewLedgerStorage = {
      get length() { return local.length; },
      key: i => local.key(i),
      getItem: key => local.getItem(key),
      setItem: (key, value) => { if (key === failKey) throw new Error('QuotaExceededError'); local.setItem(key, value); },
      removeItem: key => local.removeItem(key),
    };
    const s = () => failing;
    for (let i = 0; i < MAX_REVIEW_LEDGER_JOBS; i++) {
      expect(recordReviewLedgerEntry('p', `job-${i}`, entry(0, i + 1, 'product-click', 'person-or-animal'), s)).toBe(true);
    }
    failKey = reviewLedgerKey('p', 'job-new');
    expect(recordReviewLedgerEntry('p', 'job-new', entry(0, 99, 'product-click', 'not-separated'), s)).toBe(false);
    expect(readReviewLedger('p', 'job-0', s).get(0)?.holdReason).toBe('person-or-animal');
    expect(local.map.size).toBe(MAX_REVIEW_LEDGER_JOBS);
    failKey = null;
    expect(recordReviewLedgerEntry('p', 'job-new', entry(0, 99, 'product-click', 'not-separated'), s)).toBe(true);
    expect(local.getItem(reviewLedgerKey('p', 'job-0'))).toBeNull();
    expect(readReviewLedger('p', 'job-new', s).get(0)?.holdReason).toBe('not-separated');
    expect(local.map.size).toBe(MAX_REVIEW_LEDGER_JOBS);
  });

  it('reports a stored write as recorded even when the later eviction throws', () => {
    const local = memoryStorage();
    const s = () => ({ ...local, get length() { return local.length; }, removeItem: () => { throw new Error('denied'); } });
    for (let i = 0; i < MAX_REVIEW_LEDGER_JOBS; i++) recordReviewLedgerEntry('p', `job-${i}`, entry(0, i + 1), s);
    expect(recordReviewLedgerEntry('p', 'job-new', entry(0, 99), s)).toBe(true);
    expect(readReviewLedger('p', 'job-new', s).get(0)?.at).toBe(99);
  });
});
