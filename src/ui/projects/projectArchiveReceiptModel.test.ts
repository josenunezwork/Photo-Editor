import { describe, expect, it } from 'vitest';
import type { ProjectArchiveManifest } from '@/lib/project/projectArchive';
import { captureProjectArchiveReceipt, projectArchiveReceiptFilename } from './projectArchiveReceiptModel';
import { PROJECT_DETAIL_COPY } from './projectDetailCopy';

function manifest(): ProjectArchiveManifest {
  return { format: 'gimpshop-project', version: 1, project: { name: 'Portraits', createdAt: 1, updatedAt: 2 },
    documents: [{ id: 'snapshot', title: 'Saved', width: 4, height: 3, layerCount: 2, addedAt: 1,
      sourceKind: 'snapshot', entry: 'snapshot.gimpshop' },
    { id: 'linked', title: 'Original', width: 8, height: 6, layerCount: 1, addedAt: 1,
      sourceKind: 'handle', entry: 'original.png' }], excluded: [{ title: 'Remote', reason: 'Unavailable' }] };
}
describe('bounded detached backup receipts', () => {
  it('names the actual backup file extension in the backup action', () => {
    const filename = projectArchiveReceiptFilename(manifest());
    const extension = filename.slice(filename.lastIndexOf('.'));
    expect(PROJECT_DETAIL_COPY.backupProject).toBe('Back Up Project…');
    expect(extension).toBe('.gatesproject');
    expect(PROJECT_DETAIL_COPY.backupProjectName).toBe('Back Up Project');
  });

  it('captures native totals and scalar detail independently of subsequent manifest mutation', () => {
    const returned = manifest();
    const receipt = captureProjectArchiveReceipt(returned, 123);
    returned.documents[0].title = 'Changed';
    returned.excluded[0].reason = 'Changed';
    returned.project.name = 'Changed';
    expect(receipt).toMatchObject({ filename: 'Portraits.gatesproject', byteCount: 123, projectName: 'Portraits',
      includedCount: 2, excludedCount: 1, snapshotCount: 1, originalFileCount: 1, detailsAvailable: true, requestStatus: 'ready' });
    expect(receipt.rows).toEqual([{ kind: 'included', id: 'snapshot', title: 'Saved', sourceKind: 'snapshot', width: 4, height: 3 },
      { kind: 'included', id: 'linked', title: 'Original', sourceKind: 'handle', width: 8, height: 6 },
      { kind: 'excluded', title: 'Remote', reason: 'Unavailable' }]);
  });
  it('retains all rows or none while preserving full native totals at the row cap', () => {
    const returned = manifest();
    returned.excluded = Array.from({ length: 510 }, () => ({ title: 'Excluded', reason: 'Unavailable' }));
    expect(captureProjectArchiveReceipt(returned, 1).rows).toHaveLength(512);
    returned.excluded.push({ title: 'Overflow', reason: 'Unavailable' });
    expect(captureProjectArchiveReceipt(returned, 1)).toMatchObject({ rows: [], detailsAvailable: false,
      includedCount: 2, excludedCount: 511, snapshotCount: 1, originalFileCount: 1 });
  });
  it('drops oversize text detail and bounds an oversize suggested filename', () => {
    const returned = manifest();
    returned.documents[0].title = 'x'.repeat(65_536);
    expect(captureProjectArchiveReceipt(returned, 1)).toMatchObject({ rows: [], detailsAvailable: false, includedCount: 2 });
    returned.project.name = 'x'.repeat(65_536);
    expect(projectArchiveReceiptFilename(returned)).toBe('project.gatesproject');
    expect(captureProjectArchiveReceipt(returned, 1)).toMatchObject({ projectName: null, filename: 'project.gatesproject' });
  });

  it('names photos saved in 8 bits when their 16-bit copy could not be read', () => {
    const returned = manifest();
    returned.documents[0] = { ...returned.documents[0]!, depthUnreadable: true };
    const receipt = captureProjectArchiveReceipt(returned, 123);
    expect(receipt.leftOut).toContain('“Saved”: saved in 8 bits, its 16-bit copy cannot be read.');
    expect(receipt.rows[0]).toMatchObject({ kind: 'included', id: 'snapshot', depthUnreadable: true });
  });
});
