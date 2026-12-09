// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import type { ProjectExportWriter } from '@/lib/library/batchExport';
import { readProjectExportActivity } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import { ExportDepartureConfirm } from './ExportDepartureConfirm';
import { guardExportDeparture } from './exportDepartureGuard';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';
import { useProjectBatchExportWorkflow } from './useProjectBatchExportWorkflow';

const copy = PROJECT_BATCH_EXPORT_COPY.departure;
const documents: LibraryDocumentRef[] = Array.from({ length: 4 }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 100, height: 100, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));
const project: LibraryProject = { id: 'library-project-guard', name: 'Guard', createdAt: 7, updatedAt: 7, documents };

let release: () => void = () => {};
let writes = 0;
let result: Promise<unknown> | null = null;

/** The page's own wiring: the real workflow, its stop, and the Back button that routes through the guard. */
function Page() {
  const workflow = useProjectBatchExportWorkflow('detail', project.id);
  return (
    <div>
      <button onClick={() => guardExportDeparture(() => useLibraryStore.getState().selectHubProject(null))} type="button">All projects</button>
      <button onClick={() => {
        result = workflow.run(project, 'All photos', documents, {
          resolveFile: async () => new File(['x'], 'x.png'),
          delivery: { kind: 'folder', open: async (): Promise<ProjectExportWriter> => ({ write: async () => {
            writes += 1;
            // The second photo is mid-write until released, so the export is genuinely running.
            if (writes === 2) await new Promise<void>(resolve => { release = resolve; });
            return true;
          } }) },
        }, { current: () => true });
      }} type="button">Start</button>
      <span data-testid="phase">{workflow.view?.phase ?? 'idle'}</span>
      <ExportDepartureConfirm onStop={workflow.stop} running={workflow.view?.phase === 'running'} />
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
  writes = 0;
  result = null;
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id,
    cullRequest: null, projectAutomationProjectId: null });
});
afterEach(cleanup);

const start = async () => {
  render(<Page />);
  fireEvent.click(screen.getByText('Start'));
  await waitFor(() => expect(writes).toBe(2));
  await waitFor(() => expect(screen.getByTestId('phase').textContent).toBe('running'));
};

it('asks before leaving a running export; Keep Exporting leaves it running on the page', async () => {
  await start();
  fireEvent.click(screen.getByText('All projects'));
  expect(await screen.findByRole('alertdialog')).toBeTruthy();
  expect(useLibraryStore.getState().hubProjectId).toBe(project.id);
  fireEvent.click(screen.getByRole('button', { name: copy.keep }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.getByTestId('phase').textContent).toBe('running');
  expect(useLibraryStore.getState().hubProjectId).toBe(project.id);
  expect(readProjectExportActivity()).toHaveLength(0);
  await act(async () => { release(); await result; });
  expect(screen.getByTestId('phase').textContent).toBe('completed');
  expect(readProjectExportActivity()[0]).toMatchObject({ outcome: 'completed', requested: 4 });
});

it('Stop and Leave leaves the page and records one receipt with the true stopped counts', async () => {
  await start();
  fireEvent.click(screen.getByText('All projects'));
  fireEvent.click(await screen.findByRole('button', { name: copy.stop }));
  expect(useLibraryStore.getState().hubProjectId).toBeNull();
  await act(async () => { release(); await result; });
  const receipts = readProjectExportActivity();
  expect(receipts).toHaveLength(1);
  expect(receipts[0]).toMatchObject({ outcome: 'stopped', total: 4 });
  expect(receipts[0]!.requested).toBeLessThan(4);
  expect(receipts[0]!.requested + receipts[0]!.failed + receipts[0]!.unrequested).toBe(4);
});

it('leaves without a question when no export is running', async () => {
  render(<Page />);
  fireEvent.click(screen.getByText('All projects'));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(useLibraryStore.getState().hubProjectId).toBeNull();
  expect(readProjectExportActivity()).toHaveLength(0);
});
