// @vitest-environment jsdom
import { useEffect } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveProject } from '@/lib/library/libraryDb';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { readCatalogueCheckSession, rememberCatalogueCheckSession } from './catalogue-flow/catalogueCheckSession';
import type { CatalogueCheckStripProps } from './catalogue-flow/CatalogueCheckStrip';
import { ProjectDetail } from './ProjectDetail';

// Closing Review opened from the check strip returns to the strip at its photo, without the strip's
// nothing-here -> Review loop. The strip and the dialog are stand-ins that expose their callbacks.

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null, PlaceholderDownloadButton: () => null, ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async (original) => ({
  ...(await original<typeof import('@/lib/library/projectDocuments')>()), snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async (original) => ({
  ...(await original<typeof import('@/lib/library/storageUsage')>()), estimateBrowserStorage: vi.fn(async () => null),
}));
const run = vi.hoisted(() => ({ active: undefined as { id: string } | undefined }));
vi.mock('./ProjectJobOutcome', async (original) => ({
  ...(await original<typeof import('./ProjectJobOutcome')>()), activeProjectMethodRun: () => run.active as AutomationJobRecord | undefined,
}));
const strip = vi.hoisted(() => ({ mounts: [] as (string | null)[] }));
vi.mock('@/ui/projects/catalogue-flow/CatalogueCheckStrip', () => ({
  CatalogueCheckStrip: ({ initialRefId, onPosition, onClose, onOpenFullReview }: CatalogueCheckStripProps) => {
    useEffect(() => { strip.mounts.push(initialRefId ?? null); }, [initialRefId]);
    return <section data-testid="strip" data-initial={initialRefId ?? ''}>
      <button type="button" onClick={() => onPosition('r24')}>Next photo</button>
      <button type="button" onClick={onOpenFullReview}>Open Review</button>
      <button type="button" onClick={() => onClose('nothing-here')}>Nothing here</button>
    </section>;
  },
}));
const dialogs = vi.hoisted(() => ({ opened: [] as (string | undefined)[] }));
vi.mock('@/ui/projects/project-methods-lazy/ProjectMethodsDialog', () => ({
  ProjectMethodsDialog: ({ reviewPhotoId, onClose, onReviewJob }: { reviewPhotoId?: string; onClose: () => void; onReviewJob?: (jobId: string | null) => void }) => {
    useEffect(() => { dialogs.opened.push(reviewPhotoId); }, [reviewPhotoId]);
    return <div role="dialog" aria-label="Review">
      <button type="button" onClick={onClose}>Close Review</button>
      <button type="button" onClick={() => onReviewJob?.(null)}>Other flow</button>
    </div>;
  },
}));

const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const project: LibraryProject = {
  id: 'project-return', name: 'Return project', createdAt: 1, updatedAt: 20,
  documents: [{ id: 'r23', title: 'Photo', width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'head', fidelity: 'editable' }, storageBytes: 80, revisionAtAdd: 1 }],
};

function mount() {
  function Detail() {
    const current = useLibraryStore(state => state.projects.find(item => item.id === project.id));
    return current ? <ProjectDetail project={current} onBack={vi.fn()} onDialogOpenChange={() => undefined} /> : null;
  }
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><Detail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
}
const user = () => userEvent.setup();
const press = async (name: string) => user().click(await screen.findByRole('button', { name }));
const stripGone = () => waitFor(() => expect(screen.queryByTestId('strip')).toBeNull());

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  await saveProject(project);
  run.active = undefined;
  strip.mounts = [];
  dialogs.opened = [];
  rememberCatalogueCheckSession(project.id, { jobId: 'job', refId: 'r23' });
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, cullRequest: null, projectAutomationProjectId: null });
});
afterEach(() => {
  cleanup();
  rememberCatalogueCheckSession(project.id, null);
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
});

it('reopens the strip on the photo it had reached when Review opened from it closes', async () => {
  mount();
  await press('Next photo');
  await press('Open Review');
  await stripGone();
  expect(dialogs.opened).toEqual(['r24']);
  await press('Close Review');
  expect((await screen.findByTestId('strip')).dataset.initial).toBe('r24');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(readCatalogueCheckSession(project.id)).toEqual({ jobId: 'job', refId: 'r24' });
});

it('closes to the band when Review was opened by the strip finding nothing here', async () => {
  mount();
  await press('Nothing here');
  await screen.findByRole('dialog');
  await press('Close Review');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByTestId('strip')).toBeNull();
  expect(strip.mounts).toEqual(['r23']);
});

it('a returned strip with nothing left closes to the band and does not reopen Review', async () => {
  mount();
  await press('Open Review');
  await press('Close Review');
  await screen.findByTestId('strip');
  await press('Nothing here');
  await stripGone();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(dialogs.opened).toHaveLength(1);
});

it('once the returned strip shows a photo, nothing here opens Review again as before', async () => {
  mount();
  await press('Open Review');
  await press('Close Review');
  await press('Next photo');
  await press('Nothing here');
  await screen.findByRole('dialog');
  expect(dialogs.opened).toHaveLength(2);
  await press('Close Review');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('drops the return when the dialog moves to another flow', async () => {
  mount();
  await press('Open Review');
  await press('Other flow');
  await press('Close Review');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByTestId('strip')).toBeNull();
});

it('drops the return when the run is live again at close', async () => {
  mount();
  await press('Open Review');
  run.active = { id: 'job' };
  await press('Close Review');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByTestId('strip')).toBeNull();
});
