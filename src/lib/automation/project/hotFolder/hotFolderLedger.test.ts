import { describe, expect, it } from 'vitest';
import {
  emptyHotFolderLedger,
  HotFolderLedgerDamagedError,
  hotFolderEarlierKey,
  hotFolderSourcePath,
  hotFolderOutputMarks,
  isNewToHotFolderLedger,
  parseHotFolderLedger,
  serializeHotFolderLedger,
  withHotFolderLedgerEntry,
} from './hotFolderLedger';

const bytes = (value: unknown) => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));

describe('hot folder ledger', () => {
  it('round-trips through its file bytes', () => {
    let ledger = emptyHotFolderLedger();
    ledger = withHotFolderLedgerEntry(ledger, 'a.jpg', { size: 3, modified: 10, state: 'queued', documentId: 'd1', head: 'h', submitted: true, updatedAt: 5 });
    ledger = withHotFolderLedgerEntry(ledger, 'b/c.png', { size: 4, modified: 11, state: 'done', output: 'GIMPshop output/c.png', updatedAt: 6 });
    expect(parseHotFolderLedger(serializeHotFolderLedger(ledger))).toEqual(ledger);
  });

  it('reads a version-1 file written by hand in the documented shape', () => {
    const ledger = parseHotFolderLedger(bytes({ version: 1, entries: { 'a.jpg': { size: 1, modified: 2, state: 'failed', updatedAt: 3 } } }));
    expect(ledger.entries['a.jpg']).toEqual({ size: 1, modified: 2, state: 'failed', updatedAt: 3 });
  });

  it('reads a missing file as an empty ledger, and an emptied one as damaged: it held finished photos', () => {
    expect(parseHotFolderLedger(null)).toEqual(emptyHotFolderLedger());
    expect(() => parseHotFolderLedger(new Uint8Array())).toThrow(HotFolderLedgerDamagedError);
  });

  it('refuses damaged or unsupported bytes, and a list with no readable entry, instead of forgetting them', () => {
    const good = { size: 1, modified: 2, state: 'done', updatedAt: 3 };
    for (const damaged of [
      bytes('{not json'),
      bytes('null'),
      bytes({ version: 2, entries: {} }),
      bytes({ version: 1 }),
      bytes({ version: 1, entries: [] }),
      bytes({ version: 1, entries: { only: { ...good, state: 'maybe' } } }),
    ]) {
      expect(() => parseHotFolderLedger(damaged)).toThrow(HotFolderLedgerDamagedError);
    }
  });

  it.each([
    ['an unknown state', { size: 1, modified: 2, state: 'maybe', updatedAt: 3 }],
    ['a size below zero', { size: -1, modified: 2, state: 'done', updatedAt: 3 }],
    ['a time that is not a number', { size: 1, modified: null, state: 'done', updatedAt: 3 }],
    ['an odd submitted mark', { size: 1, modified: 2, state: 'queued', submitted: 'yes', output: 'o/bad.png', updatedAt: 3 }],
    ['nothing in it', null],
  ])('sets aside one entry with %s: never run, never its own output, and written back unchanged', (_name, bad) => {
    const good = { size: 1, modified: 2, state: 'done', updatedAt: 9e15 };
    const ledger = parseHotFolderLedger(bytes({ version: 1, entries: { 'good.jpg': good, 'bad.jpg': bad } }));
    expect(ledger.entries).toEqual({ 'good.jpg': good });
    expect(isNewToHotFolderLedger(ledger, 'bad.jpg', 1, 2)).toBe(false);
    expect(isNewToHotFolderLedger(ledger, 'bad.jpg', 7, 8)).toBe(false);
    expect(isNewToHotFolderLedger(ledger, 'new.jpg', 1, 2)).toBe(true);
    expect(hotFolderOutputMarks(ledger, 'o/bad.png').size).toBe(0);
    const later = withHotFolderLedgerEntry(ledger, 'new.jpg', { size: 1, modified: 2, state: 'queued', updatedAt: 4 });
    const saved = JSON.parse(new TextDecoder().decode(serializeHotFolderLedger(later))) as { entries: Record<string, unknown> };
    expect(saved.entries['bad.jpg']).toEqual(bad);
    expect(Object.keys(saved.entries).sort()).toEqual(['bad.jpg', 'good.jpg', 'new.jpg']);
  });

  it('treats a new path, size or modified time as new', () => {
    const ledger = withHotFolderLedgerEntry(emptyHotFolderLedger(), 'a.jpg', { size: 3, modified: 10, state: 'done', updatedAt: 1 });
    expect(isNewToHotFolderLedger(ledger, 'a.jpg', 3, 10)).toBe(false);
    expect(isNewToHotFolderLedger(ledger, 'a.jpg', 4, 10)).toBe(true);
    expect(isNewToHotFolderLedger(ledger, 'a.jpg', 3, 11)).toBe(true);
    expect(isNewToHotFolderLedger(ledger, 'b.jpg', 3, 10)).toBe(true);
  });

  it('knows which outputs are its own', () => {
    const ledger = withHotFolderLedgerEntry(emptyHotFolderLedger(), 'a.jpg', { size: 3, modified: 10, state: 'done', output: 'o/a.png', outputSha256: 'ab', updatedAt: 1 });
    expect([...hotFolderOutputMarks(parseHotFolderLedger(serializeHotFolderLedger(ledger)), 'o/a.png')]).toEqual(['ab']);
    expect(hotFolderOutputMarks(ledger, 'o/b.png').size).toBe(0);
  });

  it('an earlier photo\'s second key names its watched file, and a version-1 ledger with it still parses', () => {
    const key = hotFolderEarlierKey('b/a.jpg', 'doc1')!;
    expect(key).toBe('b/a.jpg:doc1');
    const earlier = { size: 3, modified: 10, state: 'queued' as const, documentId: 'doc1', head: 'h', submitted: true as const, updatedAt: 1 };
    const newer = { size: 4, modified: 11, state: 'queued' as const, documentId: 'doc2', head: 'h', updatedAt: 2 };
    let ledger = withHotFolderLedgerEntry(emptyHotFolderLedger(), 'b/a.jpg', newer);
    ledger = withHotFolderLedgerEntry(ledger, key, earlier);
    expect(hotFolderSourcePath(key, earlier)).toBe('b/a.jpg');
    expect(hotFolderSourcePath('b/a.jpg', newer)).toBe('b/a.jpg');
    expect(parseHotFolderLedger(serializeHotFolderLedger(ledger))).toEqual(ledger);
    expect(isNewToHotFolderLedger(ledger, 'b/a.jpg', 4, 11)).toBe(false);
    expect(hotFolderEarlierKey('x'.repeat(1020), 'doc1')).toBeNull();
  });
});
