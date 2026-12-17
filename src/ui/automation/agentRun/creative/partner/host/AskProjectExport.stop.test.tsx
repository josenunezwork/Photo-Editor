// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { askProjectExportRequest } from '@/lib/command/askProjectExport';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';
import { AskProjectExport, type AskProjectExportPlan } from './AskProjectExport';
import { ASK_PROJECT_COPY as COPY } from './askProjectCopy';

const mocks = vi.hoisted(() => ({ file: vi.fn(), download: vi.fn() }));
vi.mock('./askProjectExportFile', () => ({ askProjectExportFile: mocks.file }));
vi.mock('@/lib/export/encode', () => ({ downloadBlob: mocks.download }));
const doc = (id: string, title: string) => ({ id, title, width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}` } });
const project: LibraryProject = { id: 'p', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [doc('a', 'One.png'), doc('b', 'Two.png')] };
const plan: AskProjectExportPlan = { id: 1, project, photos: project.documents, request: askProjectExportRequest('export everything for my shop')! };
afterEach(() => { cleanup(); vi.clearAllMocks(); useLibraryStore.setState({ projects: [] }); });

it('keeps focus on Export → Stop, keeps Stop focusable while stopping, and replies with the stopped line', async () => {
  useLibraryStore.setState({ projects: [project], cullRequest: null, projectAutomationProjectId: null });
  let finish!: (file: File) => void;
  mocks.file.mockImplementationOnce(() => new Promise<File>(resolve => { finish = resolve; }))
    .mockResolvedValue(new File(['jpeg'], 'Two.jpg', { type: 'image/jpeg' }));
  const reply = vi.fn();
  render(<AskProjectExport plan={plan} actions={{} as CanvasActions} active onReply={reply} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.export }));
  const stop = await screen.findByRole('button', { name: PROJECT_BATCH_EXPORT_COPY.running });
  await waitFor(() => expect(document.activeElement).toBe(stop));
  expect(document.activeElement).not.toBe(document.body);
  fireEvent.click(stop);
  const stopping = screen.getByRole('button', { name: PROJECT_BATCH_EXPORT_COPY.stopping }) as HTMLButtonElement;
  expect(stopping.disabled).toBe(false);
  expect(stopping.getAttribute('aria-disabled')).toBe('true');
  finish(new File(['jpeg'], 'One.jpg', { type: 'image/jpeg' }));
  await waitFor(() => expect(reply).toHaveBeenCalledOnce());
  const [text] = reply.mock.calls[0]! as [string, readonly string[]];
  expect(text).not.toBe(COPY.exported(0));
  expect(text).not.toBe(COPY.exported(1));
  expect([COPY.stopped(0, 2), COPY.stopped(1, 2)]).toContain(text);
  expect(screen.getByRole('button', { name: COPY.exportAgain })).toBeTruthy();
});

it('says how many need a look when an export completes with failures, and offers Export again', async () => {
  useLibraryStore.setState({ projects: [project], cullRequest: null, projectAutomationProjectId: null });
  mocks.file.mockResolvedValueOnce(new File(['jpeg'], 'One.jpg', { type: 'image/jpeg' })).mockRejectedValueOnce(new Error('unreadable'));
  const reply = vi.fn();
  render(<AskProjectExport plan={plan} actions={{} as CanvasActions} active onReply={reply} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.export }));
  await waitFor(() => expect(reply).toHaveBeenCalledOnce());
  expect(reply.mock.calls[0]![0]).toBe(COPY.exportedWithIssues(1, 1));
  expect(COPY.exportedWithIssues(1, 1)).toBe('Exported 1 photo; 1 needs a look.');
  expect(screen.getByRole('button', { name: COPY.exportAgain })).toBeTruthy();
});

it('words the stopped line with a counted noun', () => {
  expect(COPY.stopped(1, 2)).toBe('Stopped after exporting 1 of 2 photos.');
  expect(COPY.stopped(0, 1)).toBe('Stopped after exporting 0 of 1 photo.');
});
