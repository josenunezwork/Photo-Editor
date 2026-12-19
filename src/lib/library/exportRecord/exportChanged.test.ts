import { describe, expect, it } from 'vitest';

import { captureDeliveryHeads, diffProjectDeliveryState, type ProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { lastExportOf, lastWrittenNamesOf, sameContentIds, withoutSameContent } from './exportChanged';

const H = (n: number) => n.toString(16).padStart(64, '0');
const refs = (count: number, tile: string): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 10, height: 10, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `${tile}-${index}`, fidelity: 'editable' },
}));
let seq = 0;
const exported = (refId: string, contentKey: string | null, receiptId = 'receipt-1') =>
  ({ type: 'exported', seq: ++seq, at: seq, refId, receiptId, fileName: `${refId}.png`, fileDigest: H(1), fileByteLength: 1, contentKey });
const finished = (receiptId: string, over: Record<string, unknown> = {}) => ({
  type: 'export-finished', seq: ++seq, at: 100 + seq, refId: null, receiptId, destination: 'folder', outcome: 'completed',
  inProject: 2, asked: 2, written: 2, failed: 0, notReached: 0, leftOut: 0, unhashed: 0, ...over,
});

describe('withoutSameContent: the bar', () => {
  it('20 exported, all kept again, 5 with a different result now: 5 changed', () => {
    const before = refs(20, 'first');
    const heads: ProjectDeliveryHeads = { projectId: 'p', projectCreatedAt: 1, receiptId: 'receipt-1', at: 1,
      heads: Object.fromEntries(captureDeliveryHeads(before)) };
    const keptAgain = refs(20, 'kept-again');
    const changedOrNew = diffProjectDeliveryState(keptAgain, heads).changedOrNew;
    expect(changedOrNew).toHaveLength(20);

    const rows = before.map((ref, index) => exported(ref.id, H(index + 10)));
    const now = new Map(before.map((ref, index) => [ref.id, H(index < 5 ? index + 500 : index + 10)]));
    const left = withoutSameContent(changedOrNew, sameContentIds(rows, now));
    expect(left.map(ref => ref.id)).toEqual(['photo-0', 'photo-1', 'photo-2', 'photo-3', 'photo-4']);
  });
});

describe('sameContentIds', () => {
  it('keeps a photo changed when either key is null or unknown', () => {
    const rows = [exported('a', null), exported('b', H(2)), exported('c', H(3))];
    const same = sameContentIds(rows, new Map([['a', H(1)], ['b', null]]));
    expect([...same]).toEqual([]);
    expect([...sameContentIds([exported('a', null)], new Map([['a', null]]))]).toEqual([]);
  });

  it('reads only the newest exported row of a photo', () => {
    const rows = [exported('a', H(1)), exported('a', H(2))];
    expect([...sameContentIds(rows, new Map([['a', H(2)]]))]).toEqual(['a']);
    expect([...sameContentIds(rows, new Map([['a', H(1)]]))]).toEqual([]);
    expect([...sameContentIds([...rows].reverse(), new Map([['a', H(2)]]))]).toEqual(['a']);
  });

  it('ignores rows that are not exported rows', () => {
    expect([...sameContentIds([null, 3, { type: 'exported', seq: 0, refId: 'a', contentKey: H(1) }, finished('r')], new Map([['a', H(1)]]))]).toEqual([]);
  });

  it('returns the very list when nothing is the same', () => {
    const list = [{ id: 'a' }];
    expect(withoutSameContent(list, new Set())).toBe(list);
  });
});

describe('lastExportOf', () => {
  it('returns the newest export-finished and only its files, in written order', () => {
    const rows = [exported('a', null, 'old'), exported('b', null, 'new'), exported('c', null, 'new')];
    const last = lastExportOf(rows, [finished('old'), finished('new', { outcome: 'stopped', destination: 'zip' })]);
    expect(last).toMatchObject({ receiptId: 'new', destination: 'zip', outcome: 'stopped', counts: { written: 2, receiptId: 'new' } });
    expect(last?.files).toEqual([{ photoId: 'b', fileName: 'b.png' }, { photoId: 'c', fileName: 'c.png' }]);
  });

  it('is null with no export-finished row', () => {
    expect(lastExportOf([exported('a', null)], [])).toBeNull();
    expect(lastExportOf([], [{ type: 'export-finished', seq: 1 }])).toBeNull();
  });
});

describe('lastWrittenNamesOf', () => {
  const row = (seqNum: number, refId: string, fileName: string, receiptId = 'r-1') => ({
    type: 'exported', seq: seqNum, at: seqNum, refId, receiptId, fileName, fileDigest: H(1), fileByteLength: 1, contentKey: null,
  });

  it('groups newest written names per directory (flat, preset folders, nested subfolders) across multiple exports', () => {
    const names = lastWrittenNamesOf([
      row(1, 'p1', 'Summer_001.jpg', 'r-1'),
      row(2, 'p3', 'Summer_002.jpg', 'r-1'),
      row(3, 'p1', 'Large/Summer_001.jpg', 'r-2'),
      row(4, 'p3', 'Large/Summer_002.jpg', 'r-2'),
      row(5, 'p3', 'Thumb/Summer_002.webp', 'r-2'),
      row(6, 'p3', 'Large/SKU-1/Summer_002.jpg', 'r-3'),
      row(7, 'p1', 'Summer_001 (2).jpg', 'r-4'),
    ]);
    expect(names.get('')?.byPhoto.get('p1')).toEqual(['Summer_001 (2).jpg', 'Summer_001.jpg']);
    expect(names.get('')?.byPhoto.get('p3')).toEqual(['Summer_002.jpg']);
    expect(names.get('large')?.byPhoto.get('p3')).toEqual(['Summer_002.jpg']);
    expect(names.get('thumb')?.byPhoto.get('p3')).toEqual(['Summer_002.webp']);
    expect(names.get('large/sku-1')?.byPhoto.get('p3')).toEqual(['Summer_002.jpg']);
  });

  it('tracks the most recent photo that wrote each filename and ignores sha256 digests', () => {
    const names = lastWrittenNamesOf([
      row(5, 'p2', 'Summer_001.jpg', 'r-2'),
      row(1, 'p1', 'Summer_001.jpg', 'r-1'),
      row(6, 'p3', `sha256:${H(9)}`, 'r-3'),
    ]);
    expect(names.get('')?.latestOwnerByName.get('summer_001.jpg')).toBe('p2');
    expect(names.get('')?.byPhoto.has('p3')).toBe(false);
    expect([...names.get('')?.sharedNames ?? []]).toEqual(['summer_001.jpg']);
  });
});
