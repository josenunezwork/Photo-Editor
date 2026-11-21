// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { createBlankDocument } from '@/model/Document';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { TooltipProvider } from '@/ui/primitives';
import { AskSetSheet } from './AskSetSheet';
import { openAskSetProjectPhoto } from './askSetProject';
import { ASK_SET_COPY as COPY } from './askSetCopy';
import type { KeptAskLook } from './askSetLook';

vi.mock('./askSetProject', () => ({ openAskSetProjectPhoto: vi.fn() }));
const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const project: LibraryProject = { id: 'spring-project', name: 'Spring', createdAt: 1, updatedAt: 1,
  documents: ['One', 'Two', 'Three'].map(title => ({ id: title, title, addedAt: 1, width: 4000, height: 3000, layerCount: 1,
    thumbnail: null, source: { kind: 'snapshot', tileDocumentId: title } })) };
const document = createBlankDocument(8, 8);
const look: KeptAskLook = { name: 'Warm look', sourceDocumentId: 'kept', sourceLongEdge: 8,
  operations: [{ kind: 'exposure', exposureMilliEv: 200 }], target: analysePhotoStatistics(new Uint8Array(8 * 8 * 4).fill(128))! };
const preview = vi.fn(async () => ({ before: document, after: { ...document }, url: 'data:image/png;base64,', plainUrl: '', operations: look.operations }));
const actions = { previewAskSetLook: preview, switchDocumentTab: vi.fn(async () => {}) } as unknown as CanvasActions;
beforeEach(() => {
  vi.clearAllMocks();
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  rememberProjectPhotoSelection(project.id, ['One', 'Two']);
  vi.mocked(openAskSetProjectPhoto).mockImplementation(async (_project, id) => ({ id, name: id, document, projectRefId: id }));
});
afterEach(() => {
  cleanup();
  useLibraryStore.setState(initialLibrary, true);
  useEditorStore.setState(initialEditor, true);
  rememberProjectPhotoSelection(project.id, []);
});

it('previews the selected grid photos by default, counts only checked previews, and can review the whole project', async () => {
  const user = userEvent.setup();
  const before = useEditorStore.getState();
  render(<TooltipProvider><AskSetSheet look={look} actions={actions} onClose={vi.fn()} /></TooltipProvider>);
  const keep = await screen.findByRole('button', { name: COPY.keepCount(2) });
  await waitFor(() => expect(keep.hasAttribute('disabled')).toBe(false));
  expect((screen.getByRole('combobox', { name: COPY.targets }) as HTMLSelectElement).value).toBe('selection');
  expect(vi.mocked(openAskSetProjectPhoto).mock.calls.map(call => call[1])).toEqual(['One', 'Two']);
  expect(screen.getAllByRole('presentation')).toHaveLength(2);
  expect(screen.getByText(COPY.reviewCount(2, 2))).toBeTruthy();
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);
  await user.click(screen.getByRole('checkbox', { name: 'Two' }));
  expect(screen.getByRole('button', { name: COPY.keepCount(1) })).toBeTruthy();
  await user.selectOptions(screen.getByRole('combobox', { name: COPY.targets }), 'project');
  await waitFor(() => expect(screen.getByText(COPY.reviewCount(2, 3))).toBeTruthy());
  expect(screen.getAllByRole('presentation')).toHaveLength(3);
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);
});

it('does not offer a Keep for photos whose previews could not load', async () => {
  vi.mocked(openAskSetProjectPhoto).mockRejectedValue(new Error(COPY.loadFailed));
  render(<TooltipProvider><AskSetSheet look={look} actions={actions} onClose={vi.fn()} /></TooltipProvider>);
  await screen.findByText(COPY.reviewCount(0, 2));
  expect(screen.getByRole('button', { name: COPY.keepCount(0) }).hasAttribute('disabled')).toBe(true);
  expect(preview).not.toHaveBeenCalled();
});

it('does not display exception details when a preview fails', async () => {
  vi.mocked(openAskSetProjectPhoto).mockRejectedValue(new Error('RAW_PRIVATE_PATH 409'));
  render(<TooltipProvider><AskSetSheet look={look} actions={actions} onClose={vi.fn()} /></TooltipProvider>);
  await screen.findByText(COPY.reviewCount(0, 2));
  expect(window.document.body.textContent).not.toContain('RAW_PRIVATE_PATH 409');
  expect(screen.getAllByText(COPY.previewFailed).length).toBeGreaterThan(0);
});
