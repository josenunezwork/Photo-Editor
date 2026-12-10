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
import { readCatalogueCheckSession, rememberCatalogueCheckReturn, rememberCatalogueCheckSession } from './catalogue-flow/catalogueCheckSession';
import type { CatalogueCheckStripProps } from './catalogue-flow/CatalogueCheckStrip';
import { ProjectDetail } from './ProjectDetail';

// Review opened from the strip, then the page remounts (Keep, Ask): closing Review still returns to the strip's photo,
// and the nothing-here -> Review loop guard still holds. The strip and the dialog are stand-ins that expose their callbacks.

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

function Detail() {
  const current = useLibraryStore(state => state.projects.find(item => item.id === project.id));
  return current ? <ProjectDetail project={current} onBack={vi.fn()} onDialogOpenChange={() => undefined} /> : null;
}
const tree = (key: number) => <CanvasActionsProvider><HostedAccessGate><TooltipProvider><Detail key={key} /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>;
let view = null as ReturnType<typeof render> | null;
function mount() { view = render(tree(0)); }
const remount = () => view?.rerender(tree(1));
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
  rememberCatalogueCheckReturn(project.id, null);
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
});

it('reopens the strip on the same photo when the page remounts while Review is open', async () => {
  mount();
  await press('Next photo');
  await press('Open Review');
  await stripGone();
  remount();
  await screen.findByRole('dialog');
  await press('Close Review');
  expect((await screen.findByTestId('strip')).dataset.initial).toBe('r24');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('drops a remembered return for another job', async () => {
  mount();
  await press('Open Review');
  await stripGone();
  rememberCatalogueCheckReturn(project.id, { jobId: 'other-job', refId: 'r99' });
  remount();
  await screen.findByRole('dialog');
  await press('Close Review');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByTestId('strip')).toBeNull();
});

it('a strip returned to after a remount with nothing left closes to the band, not back to Review', async () => {
  mount();
  await press('Open Review');
  await stripGone();
  remount();
  await screen.findByRole('dialog');
  await press('Close Review');
  await screen.findByTestId('strip');
  await press('Nothing here');
  await stripGone();
  expect(screen.queryByRole('dialog')).toBeNull();
});
