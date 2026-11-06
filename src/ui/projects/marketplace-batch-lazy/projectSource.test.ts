import { describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { projectDocumentItems } from './projectSource';
vi.mock('@/lib/library/projectDocuments', () => ({ PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID: '__composite__', loadProjectDocumentSnapshotResource: vi.fn(async () => ({ width: 1, height: 1, data: new Uint8Array([125, 60, 30, 2]) })) }));
vi.mock('@/lib/platform/fsAccess', () => ({ ensureReadPermission: vi.fn(async () => true) }));
describe('project inputs', () => {
  it('preserves snapshot straight-alpha bytes and reports missing sources', async () => {
    const project = { id: 'p', name: 'Project', documents: [{ id: 'a', title: 'Snapshot', source: { kind: 'snapshot', tileDocumentId: 'tile' } }, { id: 'b', title: 'Missing', source: { kind: 'placeholder' } }] } as LibraryProject;
    const inputs = projectDocumentItems(project); const signal = new AbortController().signal;
    expect(await inputs[0]!.load(signal)).toEqual({ kind: 'pixels', width: 1, height: 1, rgba: new Uint8Array([125, 60, 30, 2]) });
    await expect(inputs[1]!.load(signal)).rejects.toThrow('unavailable');
  });
});
