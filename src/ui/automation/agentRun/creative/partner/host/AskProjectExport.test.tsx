// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { askProjectExportRequest } from '@/lib/command/askProjectExport';
import { AskProjectExport, type AskProjectExportPlan } from './AskProjectExport';
import { ASK_PROJECT_COPY as COPY } from './askProjectCopy';

const mocks = vi.hoisted(() => ({ file: vi.fn(), download: vi.fn() }));
vi.mock('./askProjectExportFile', () => ({ askProjectExportFile: mocks.file }));
vi.mock('@/lib/export/encode', () => ({ downloadBlob: mocks.download }));
const project: LibraryProject = { id: 'p', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [{ id: 'r', title: 'Photo.png', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile' } }] };
const plan: AskProjectExportPlan = { id: 1, project, photos: project.documents, request: askProjectExportRequest('export everything for my shop')! };
afterEach(() => { cleanup(); vi.clearAllMocks(); useLibraryStore.setState({ projects: [] }); });

it('prepares no pixels or downloads before the explicit Export gesture and offers the actual exported file', async () => {
  useLibraryStore.setState({ projects: [project], cullRequest: null, projectAutomationProjectId: null });
  const file = new File(['jpeg'], 'Photo.jpg', { type: 'image/jpeg' });
  mocks.file.mockResolvedValue(file);
  const reply = vi.fn();
  render(<AskProjectExport plan={plan} actions={{} as CanvasActions} active onReply={reply} />);
  expect(mocks.file).not.toHaveBeenCalled(); expect(mocks.download).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.export }));
  await screen.findByText(COPY.exported(1));
  expect(mocks.download).toHaveBeenCalledExactlyOnceWith(file, 'Photo.jpg');
  expect(reply).toHaveBeenCalledWith(COPY.exported(1), ['r']);
  fireEvent.click(screen.getByRole('button', { name: COPY.reveal }));
  expect(screen.getByRole('button', { name: `${COPY.downloadAgain}: Photo.jpg` })).toBeTruthy();
});
it('asks once when edited and original versions coexist, then exports the chosen version', async () => {
  const ref = { ...project.documents[0]!, originalHandle: {} as FileSystemFileHandle };
  const editedProject = { ...project, documents: [ref] };
  useLibraryStore.setState({ projects: [editedProject], cullRequest: null, projectAutomationProjectId: null });
  mocks.file.mockResolvedValue(new File(['jpeg'], 'Photo.jpg', { type: 'image/jpeg' }));
  render(<AskProjectExport plan={{ ...plan, project: editedProject, photos: [ref] }} actions={{} as CanvasActions} active onReply={vi.fn()} />);
  expect((screen.getByRole('button', { name: COPY.export }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('radio', { name: COPY.edited }));
  fireEvent.click(screen.getByRole('button', { name: COPY.export }));
  await waitFor(() => expect(mocks.file).toHaveBeenCalledWith('p', ref, 'edited', plan.request.preset, {}));
});
it('offers the source choice when snapshot-backed photos have saved versions', async () => {
  const ref = {
    ...project.documents[0]!,
    revisionAtAdd: 2,
    versions: [{ id: 'v1', tileDocumentId: 'tile-orig', savedAt: 10, estimatedBytes: 32, revisionAtSave: 0 }],
  };
  const editedProject = { ...project, documents: [ref] };
  useLibraryStore.setState({ projects: [editedProject], cullRequest: null, projectAutomationProjectId: null });
  mocks.file.mockResolvedValue(new File(['jpeg'], 'Photo.jpg', { type: 'image/jpeg' }));
  render(<AskProjectExport plan={{ ...plan, project: editedProject, photos: [ref] }} actions={{} as CanvasActions} active onReply={vi.fn()} />);
  expect((screen.getByRole('button', { name: COPY.export }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('radio', { name: COPY.originals }));
  fireEvent.click(screen.getByRole('button', { name: COPY.export }));
  await waitFor(() => expect(mocks.file).toHaveBeenCalledWith('p', ref, 'originals', plan.request.preset, {}));
});
it('revokes a pending file handoff when Ask leaves the foreground', async () => {
  useLibraryStore.setState({ projects: [project], cullRequest: null, projectAutomationProjectId: null });
  let finish!: (file: File) => void;
  mocks.file.mockReturnValue(new Promise<File>(resolve => { finish = resolve; }));
  const props = { plan, actions: {} as CanvasActions, onReply: vi.fn() };
  const mounted = render(<AskProjectExport {...props} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.export }));
  await waitFor(() => expect(mocks.file).toHaveBeenCalledOnce());
  mounted.rerender(<AskProjectExport {...props} active={false} />);
  finish(new File(['jpeg'], 'Photo.jpg', { type: 'image/jpeg' }));
  await waitFor(() => expect(screen.queryByText(COPY.exportFailed)).toBeTruthy());
  expect(mocks.download).not.toHaveBeenCalled();
});
