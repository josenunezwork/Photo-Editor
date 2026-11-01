import { describe, expect, it, vi } from 'vitest';
import type { GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { collectionReattachmentReadiness, readCollectionReattachmentCandidates } from './collectionReattachment';

const source = { originalSha256: 'a'.repeat(64), sourcePixelDigest: 'b'.repeat(64), width: 1, height: 1, encodedBytes: 80, decodeRevision: 'general-image-raster-decode-v1' as const };
const members = Array.from({ length: 30 }, (_, index) => ({ memberId: `member-${index}`, index, kind: 'image' as const, source }));
const snapshot = { revision: 2, manifestDigest: 'c'.repeat(64), fence: { projectId: 'project', collectionId: 'collection', generation: 1 }, counts: { total: members.length }, manifest: { members } } as unknown as GeneralImageCollectionSnapshot;
const rows = members.map(member => ({ member, memberId: member.memberId, executionState: member.index === 0 ? 'ready' : member.index === 1 ? 'unresolved' : 'unattempted', attemptId: member.index < 2 ? 'attempted' : null, taskId: member.index < 2 ? 'task' : null, deadlineAt: member.index < 2 ? 1 : null, result: null, reason: null as string | null }));
function store() {
  const read = vi.fn(async () => snapshot);
  const page = vi.fn(async ({ offset, limit }: { offset: number; limit: number }) => rows.slice(offset, offset + limit));
  return { port: { read, readPage: page } as unknown as GeneralImageCollectionStorePort, read, page };
}

describe('collection reattachment eligibility', () => {
  it('excludes attempted and uncertain duplicate slots before matching replacements and reads bounded pages', async () => {
    const current = store();
    const expected = await readCollectionReattachmentCandidates(current.port, snapshot, () => true);
    expect(expected?.map(item => item.memberId)).toEqual(members.slice(2).map(item => item.memberId));
    expect(expected?.some(item => item.memberId === 'member-0' || item.memberId === 'member-1')).toBe(false);
    expect(current.page.mock.calls.map(call => call[0])).toEqual([{ fence: snapshot.fence, offset: 0, limit: 25 }, { fence: snapshot.fence, offset: 25, limit: 5 }]);
  });

  it('does not offer source replacement for worker-ledger uncertainty even when no local attempt marker exists', async () => {
    const current = store();
    current.page.mockResolvedValueOnce(rows.slice(0, 25).map(row => row.memberId === 'member-2' ? { ...row, reason: 'worker-ledger-not-authorized' } : row));
    const expected = await readCollectionReattachmentCandidates(current.port, snapshot, () => true);
    expect(expected?.some(item => item.memberId === 'member-2')).toBe(false);
  });

  it('refuses a census that changes while metadata is being read', async () => {
    const current = store();
    current.read.mockResolvedValueOnce(snapshot).mockResolvedValueOnce({ ...snapshot, revision: 3 });
    expect(await readCollectionReattachmentCandidates(current.port, snapshot, () => true)).toBeNull();
  });

  it('refuses changed source identity and revoked currentness', async () => {
    const current = store();
    current.page.mockResolvedValueOnce([{ ...rows[0]!, executionState: 'unattempted', attemptId: null, taskId: null, deadlineAt: null, member: { ...members[0]!, source: { ...source, originalSha256: 'd'.repeat(64) } } }, ...rows.slice(1, 25)]);
    expect(await readCollectionReattachmentCandidates(current.port, snapshot, () => true)).toBeNull();
    expect(await readCollectionReattachmentCandidates(current.port, snapshot, () => false)).toBeNull();
  });

  it('keeps aggregate readiness after an unrelated later selection instead of trusting the latest gesture count', () => {
    const expected = members.slice(2, 4).map(member => ({ memberId: member.memberId, ordinal: member.index, sourceIdentity: source }));
    const attached = new Set(['member-2']);
    expect(collectionReattachmentReadiness(expected, memberId => attached.has(memberId))).toEqual({ ready: true, missing: true });
    // A nonmatching file attaches nothing and must leave the earlier checked binding usable.
    expect(collectionReattachmentReadiness(expected, memberId => attached.has(memberId))).toEqual({ ready: true, missing: true });
    attached.add('member-3');
    expect(collectionReattachmentReadiness(expected, memberId => attached.has(memberId))).toEqual({ ready: true, missing: false });
  });
});
