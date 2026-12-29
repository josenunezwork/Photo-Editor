// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batch-export-review-lazy/batchExportReviewCopy';
import { EXPORT_RECORD_COPY as GAP } from './batch-export-review-lazy/export-record/exportRecordCopy';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';
import { useProjectBatchExportReview } from './useProjectBatchExportReview';

const { saveOpenProjectPhotos } = vi.hoisted(() => ({ saveOpenProjectPhotos: vi.fn() }));
vi.mock('./saveAllPhotos', () => ({ saveOpenProjectPhotos }));

const initialJobs = useAutomationJobsStore.getState();

vi.mock('@/lib/automation/generalImage/methodLocalCompatibility', () => ({
  installedLocalMethodCatalog: async () => null,
}));
vi.mock('@/lib/automation/generalImage/methodProtocol', () => ({
  parseStoredGeneralImageMethodVersion: () => null,
}));

beforeEach(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAutomationJobsStore.setState(initialJobs);
  useLibraryStore.setState({ projects: [] });
});

it.each([false, true])('uses the live ledger for kept-only export (captured a Keep: %s)', async (capturedKept) => {
  const documents: LibraryProject['documents'] = ['kept', 'ready', 'manual'].map(id => ({
    id, title: id + '.png', addedAt: 1, width: 5760, height: 3840, layerCount: 1, thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: id, fidelity: 'editable' },
    ...(id === 'manual' ? {
      versions: [{ id: 'manual-original', tileDocumentId: 'original', savedAt: 2, estimatedBytes: 10, revisionAtSave: 1 }],
    } : {}),
  }));
  const project: LibraryProject = { id: 'p', name: 'Catalogue', createdAt: 100, updatedAt: 100, documents };
  useLibraryStore.setState({ projects: [project] });
  const job = {
    id: 'job-1', status: 'completed', updatedAt: 200,
    plan: {
      kind: PROJECT_METHOD_JOB_KIND,
      target: { kind: 'project', projectId: project.id },
      projectMethod: {
        projectCreatedAt: project.createdAt,
        targets: documents.map(photo => ({ documentRefId: photo.id, headTileDocumentId: photo.id })),
      },
    },
  } as unknown as AutomationJobRecord;
  const items = [
    { ordinal: 0, documentRefId: 'kept', status: 'succeeded', methodKeep: { state: 'kept', publication: { headTileDocumentId: 'kept' } } },
    { ordinal: 1, documentRefId: 'ready', status: 'succeeded', methodResult: { resultId: 'result-1' } },
    { ordinal: 2, documentRefId: 'manual', status: 'cancelled' },
  ] as unknown as AutomationJobItem[];
  useAutomationJobsStore.setState({ jobs: [job], hydrationState: 'ready' });
  let resolveLedger: (value: { items: AutomationJobItem[]; corruptCount: number }) => void;
  const listItems = vi.spyOn(automationJobsDatabase, 'listItems').mockReturnValue(new Promise(resolve => { resolveLedger = resolve; }));
  const onConfirm = vi.fn();
  const scopes = PROJECT_BATCH_EXPORT_COPY.photoScopes;

  function ExportProject() {
    const { review, dialog } = useProjectBatchExportReview(project.id, project.name);
    return <>
      <button type="button" onClick={() => void review({
        documents, scope: scopes.all, lookStates: new Map(capturedKept ? [['kept', 'kept']] : []),
        scopeOptions: [
          { id: 'all', documents },
          { id: 'edited-kept', documents: documents.filter(photo => photo.id === 'manual' || (capturedKept && photo.id === 'kept')) },
        ],
      }).then(onConfirm)}>{COPY.projectTitle}</button>
      {dialog}
    </>;
  }

  render(<ExportProject />, { wrapper: TooltipPrimitive.Provider });
  expect(listItems).not.toHaveBeenCalled();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: COPY.projectTitle }));
  const scope = await screen.findByRole('combobox', { name: COPY.scopeLabel });
  const capturedCount = capturedKept ? 2 : 1;
  expect(scope.textContent).toContain(COPY.scopeOption(scopes['edited-kept'], capturedCount));
  expect(screen.getByText(COPY.lookStatus.loading)).toBeTruthy();
  const confirm = screen.getByRole<HTMLButtonElement>('button', { name: COPY.confirm(capturedCount) });
  expect(confirm.disabled).toBe(true);
  await user.click(confirm);
  expect(onConfirm).not.toHaveBeenCalled();
  await waitFor(() => expect(listItems).toHaveBeenCalledExactlyOnceWith(job.id));
  await act(async () => resolveLedger({ items, corruptCount: 0 }));
  expect(scope.textContent).toContain(COPY.scopeOption(scopes['edited-kept'], 2));
  // The hand-edited photo has no kept look, but an edit by hand is finished, as the "Finished photos" scope says: the
  // sheet does not call it unfinished.
  expect(screen.queryByText(GAP.unfinished(1))).toBeNull();
  expect(screen.getByRole('button', { name: COPY.confirm(2) })).toBeTruthy();
  await user.click(scope);
  await user.click(await screen.findByRole('option', { name: COPY.scopeOption(COPY.withLook, 1) }));
  expect(screen.getByText('1 photo · 2 left out: 1 ready but not kept, 1 not chosen')).toBeTruthy();
  if (capturedKept) {
    act(() => useAutomationJobsStore.setState({ jobs: [] }));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: COPY.confirm(0) }).disabled).toBe(true);
    expect(onConfirm).not.toHaveBeenCalled();
    return;
  }
  await user.click(screen.getByRole('button', { name: COPY.confirm(1) }));
  expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ documents: [documents[0]] }));
});

it('asks about unsaved edits before an export, and goes on only once none are left or the person says so', async () => {
  const documents: LibraryProject['documents'] = ['open', 'closed'].map(id => ({
    id, title: id + '.png', addedAt: 1, width: 80, height: 60, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: id, fidelity: 'editable' },
  }));
  const project: LibraryProject = { id: 'p', name: 'Catalogue', createdAt: 100, updatedAt: 100, documents };
  useLibraryStore.setState({ projects: [project] });
  saveOpenProjectPhotos.mockResolvedValueOnce({ saved: [], left: [{ title: 'open.png', reason: 'Storage is full.' }] });
  function ExportChanged() {
    const { review, dialog } = useProjectBatchExportReview(project.id, project.name);
    // The unsaved photo is in the project, not among the changed ones the button counts.
    return <><button type="button" onClick={() => void review({ documents: [documents[1]!], scope: 'Changed', lookStates: new Map(), unsavedPhotoIds: new Set(['open']),
      scopeOptions: [{ id: 'changed', documents: [documents[1]!] }, { id: 'all', documents }] })}>Start</button>{dialog}</>;
  }
  render(<ExportChanged />, { wrapper: TooltipPrimitive.Provider });
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Start' }));
  await user.click(await screen.findByRole('button', { name: 'Save All and Export' }));
  // What could not be saved is named, and the export has not gone on by itself.
  expect(await screen.findByText('“open.png”: Storage is full.')).toBeTruthy();
  expect(screen.queryByRole('combobox', { name: COPY.scopeLabel })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Export as Saved' }));
  expect(await screen.findByRole('combobox', { name: COPY.scopeLabel })).toBeTruthy();
});

it('a photo kept while the window is open is exported as kept, not as it was when the window opened', async () => {
  const photo = (id: string, tileDocumentId: string) => ({
    id, title: id + '.png', addedAt: 1, width: 80, height: 60, layerCount: 1, thumbnail: null, source: { kind: 'snapshot' as const, tileDocumentId, fidelity: 'editable' as const },
  });
  const documents: LibraryProject['documents'] = [photo('a', 'a-before'), photo('b', 'b')];
  const project: LibraryProject = { id: 'p', name: 'Catalogue', createdAt: 100, updatedAt: 100, documents };
  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [], hydrationState: 'ready' });
  const onConfirm = vi.fn();
  function ExportAll() {
    const { review, dialog } = useProjectBatchExportReview(project.id, project.name);
    return <><button type="button" onClick={() => void review({ documents, namingUniverse: documents, scope: 'All', lookStates: new Map(),
      scopeOptions: [{ id: 'all', documents }] }).then(onConfirm)}>Start</button>{dialog}</>;
  }
  render(<ExportAll />, { wrapper: TooltipPrimitive.Provider });
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Start' }));
  await screen.findByRole('button', { name: COPY.confirm(2) });
  const kept = photo('a', 'a-kept');
  act(() => useLibraryStore.setState({ projects: [{ ...project, updatedAt: 101, documents: [kept, documents[1]!] }] }));
  await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));
  expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ documents: [kept, documents[1]] }));
});
