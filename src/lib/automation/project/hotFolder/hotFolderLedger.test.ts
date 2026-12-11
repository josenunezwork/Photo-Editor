import { describe, expect, it } from 'vitest';
import {
  emptyHotFolderLedger,
  isHotFolderOwnOutput,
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

  it('turns unreadable bytes into an empty ledger and drops malformed entries', () => {
    expect(parseHotFolderLedger(null)).toEqual(emptyHotFolderLedger());
    expect(parseHotFolderLedger(bytes('{not json'))).toEqual(emptyHotFolderLedger());
    expect(parseHotFolderLedger(bytes({ version: 2, entries: {} }))).toEqual(emptyHotFolderLedger());
    const ledger = parseHotFolderLedger(bytes({ version: 1, entries: {
      good: { size: 1, modified: 2, state: 'done', updatedAt: 3 },
      badState: { size: 1, modified: 2, state: 'maybe', updatedAt: 3 },
      badSize: { size: -1, modified: 2, state: 'done', updatedAt: 3 },
      badSubmitted: { size: 1, modified: 2, state: 'queued', submitted: 'yes', updatedAt: 3 },
    } }));
    expect(Object.keys(ledger.entries)).toEqual(['good']);
  });

  it('treats a new path, size or modified time as new', () => {
    const ledger = withHotFolderLedgerEntry(emptyHotFolderLedger(), 'a.jpg', { size: 3, modified: 10, state: 'done', updatedAt: 1 });
    expect(isNewToHotFolderLedger(ledger, 'a.jpg', 3, 10)).toBe(false);
    expect(isNewToHotFolderLedger(ledger, 'a.jpg', 4, 10)).toBe(true);
    expect(isNewToHotFolderLedger(ledger, 'a.jpg', 3, 11)).toBe(true);
    expect(isNewToHotFolderLedger(ledger, 'b.jpg', 3, 10)).toBe(true);
  });

  it('knows which outputs are its own', () => {
    const ledger = withHotFolderLedgerEntry(emptyHotFolderLedger(), 'a.jpg', { size: 3, modified: 10, state: 'done', output: 'o/a.png', updatedAt: 1 });
    expect(isHotFolderOwnOutput(ledger, 'o/a.png')).toBe(true);
    expect(isHotFolderOwnOutput(ledger, 'o/b.png')).toBe(false);
  });
});
