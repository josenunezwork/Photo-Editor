// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import type { ProjectExportWriter } from '@/lib/library/batchExport';
import { diffProjectDeliveryState, readProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { readProjectExportActivity } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import { useProjectBatchExportWorkflow } from './useProjectBatchExportWorkflow';

const refs = (count: number): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 100, height: 100, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));

function setup(count: number) {
  const documents = refs(count);
  const project: LibraryProject = { id: 'library-project-cat', name: 'Catalogue', createdAt: 7, updatedAt: 7, documents };
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id,
    cullRequest: null, projectAutomationProjectId: null });
  const hook = renderHook(() => useProjectBatchExportWorkflow('detail', project.id));
  return { project, documents, hook };
}
const file = () => new File(['x'], 'x.png');

beforeEach(() => localStorage.clear());
afterEach(cleanup);

it('records the delivered heads with the receipt, so only photos changed later read as changed', async () => {
  const { project, documents, hook } = setup(4);
  await act(async () => {
    await hook.result.current.run(project, 'All photos', documents, {
      resolveFile: async () => file(),
      delivery: { kind: 'zip', open: async (): Promise<ProjectExportWriter> => ({ write: async () => true, finish: async () => true }) },
    }, { current: () => true });
  });
  const ledger = readProjectDeliveryHeads(project.id, project.createdAt);
  expect(ledger?.receiptId).toBe(readProjectExportActivity()[0]?.id);
  const later = documents.map((ref, index) => index === 2
    ? { ...ref, source: { kind: 'snapshot' as const, tileDocumentId: 'snap-kept', fidelity: 'editable' as const } } : ref);
  expect(diffProjectDeliveryState(later, ledger).changedOrNew.map(ref => ref.id)).toEqual(['photo-2']);
});

it('records only the photos a stopped folder export actually saved', async () => {
  const { project, documents, hook } = setup(3);
  let writes = 0;
  await act(async () => {
    await hook.result.current.run(project, 'All photos', documents, {
      resolveFile: async () => file(),
      delivery: { kind: 'folder', open: async () => ({ write: async () => (writes += 1) < 2 }) },
    }, { current: () => true });
  });
  const state = diffProjectDeliveryState(documents, readProjectDeliveryHeads(project.id, project.createdAt));
  expect(state.unchangedExportedCount).toBe(1);
  expect(state.changedOrNew.map(ref => ref.id)).toEqual(['photo-1', 'photo-2']);
});

it('records no heads when the export reports no outcome', async () => {
  const { project, documents, hook } = setup(3);
  await act(async () => {
    await hook.result.current.run(project, 'All photos', documents, { resolveFile: async () => file(), download: () => {} },
      { current: () => true }, done => { if (done === 2) throw new Error('lost'); });
  });
  expect(readProjectExportActivity()[0]?.outcome).toBe('unconfirmed');
  expect(readProjectDeliveryHeads(project.id, project.createdAt)).toBeNull();
});
