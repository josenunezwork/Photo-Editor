import { describe, expect, it } from 'vitest';
import type { SnapshotOpenTarget } from '@/ui/projects/snapshot-open-lazy/snapshotOpenModel';
import { projectSelectionCanOpen } from './projectSelectedOpenModel';
const linked: SnapshotOpenTarget = { id: 'linked', title: 'Linked photo', kind: 'handle', identity: 'linked', tileDocumentId: null };
describe('selected project photo admission', () => {
  it('admits linked files and mixed local sources while refusing unavailable photos', () => {
    expect(projectSelectionCanOpen([linked])).toBe(true);
    expect(projectSelectionCanOpen([linked, { ...linked, id: 'saved', kind: 'snapshot', tileDocumentId: 'saved' }])).toBe(true);
    expect(projectSelectionCanOpen([linked, { ...linked, kind: 'placeholder' }])).toBe(false);
    expect(projectSelectionCanOpen([linked, { ...linked, kind: 'snapshot' }])).toBe(false);
    expect(projectSelectionCanOpen([])).toBe(false);
  });
});
