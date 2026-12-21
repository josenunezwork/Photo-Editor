// @vitest-environment jsdom
// Busy photo controls stay focusable while another photo's work runs: refused by aria-disabled, not native disabled.
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { PROJECT_LINKED_COPY } from './projectLinkedCopy';
import { describe, expect, it, vi } from 'vitest';
import { installProjectDetailHarness, project, renderDetail } from './ProjectDetail.interactions.harness';

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => null),
  estimateBrowserStorage: vi.fn(async () => null),
}));

vi.mock('@/lib/platform/fsAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  supportsFileSystemAccess: vi.fn(() => false),
  supportsDirectoryPicker: vi.fn(() => false),
  getHandleFromDataTransferItem: vi.fn(),
}));

const exportHold = vi.hoisted(() => ({ release: null as (() => void) | null }));
vi.mock('./projectEditExport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./projectEditExport')>()),
  projectDocumentHasEdits: vi.fn(() => false),
  projectEditExportFile: vi.fn(() => new Promise<null>((resolve) => { exportHold.release = () => resolve(null); })),
}));

// A linked editor session with an unsaved edit shows the tile's Save; only the linked-Save case turns it on.
const linked = vi.hoisted(() => ({ on: false }));
vi.mock('./projectEditorSession', async (importOriginal) => {
  const original = await importOriginal<typeof import('./projectEditorSession')>();
  return {
    ...original,
    projectEditorSession: ((...args: Parameters<typeof original.projectEditorSession>) => linked.on
      ? { tabId: 'tab-linked', document: { id: 'doc-linked', revision: 2 } }
      : original.projectEditorSession(...args)) as typeof original.projectEditorSession,
    projectSessionHasUnsavedEdit: ((...args: Parameters<typeof original.projectSessionHasUnsavedEdit>) => linked.on
      ? true : original.projectSessionHasUnsavedEdit(...args)) as typeof original.projectSessionHasUnsavedEdit,
    projectUnsavedSessionPreview: ((...args: Parameters<typeof original.projectUnsavedSessionPreview>) => linked.on
      ? null : original.projectUnsavedSessionPreview(...args)) as typeof original.projectUnsavedSessionPreview,
  };
});

vi.mock('@/lib/library/bulkIngest', () => ({
  isIngestableFileName: (name: string) => name.endsWith('.png'),
  ingestFilesToProject: vi.fn(async () => ({ added: 1, skipped: [], total: 1, stopped: false })),
  ingestSummaryToast: vi.fn(() => 'Added one file.'),
}));

installProjectDetailHarness();

const dialogs = () => document.querySelectorAll('[role="dialog"], [role="alertdialog"]').length;
const q = (selector: string) => document.querySelector<HTMLButtonElement>(selector);

async function openDetails(user: ReturnType<typeof userEvent.setup>) {
  const actions = { canAddDocumentTab: true, openLibrarySnapshotInTab: vi.fn(), showToast: vi.fn() } as unknown as CanvasActions;
  const setDocumentFlag = vi.fn(async () => undefined);
  const setDocumentRating = vi.fn(async () => undefined);
  const removeDocumentFromProject = vi.fn(async () => ({ status: 'changed' as const, project: project() }));
  useLibraryStore.setState({ setDocumentFlag, setDocumentRating, removeDocumentFromProject } as unknown as Partial<ReturnType<typeof useLibraryStore.getState>>);
  renderDetail(project(), actions);
  await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
  return { setDocumentFlag, setDocumentRating, removeDocumentFromProject };
}

/** Starts the photo's export without moving focus, as a click on a sibling control would not steal it. */
async function startExport() {
  const exportButton = q('[data-project-doc-export="ref-1"]')!;
  expect(exportButton).not.toBeNull();
  await act(async () => { fireEvent.click(exportButton); });
  await waitFor(() => expect(exportButton.getAttribute('aria-disabled')).toBe('true'));
}

function expectRefused(button: HTMLButtonElement | null) {
  expect(button).not.toBeNull();
  expect(button!.disabled).toBe(false);
  expect(button!.getAttribute('aria-disabled')).toBe('true');
}

describe('Photo controls while another photo exports', () => {
  it('keeps Flag focused through the busy flip and refuses flag, rate, rename and remove', async () => {
    linked.on = false;
    const user = userEvent.setup();
    const calls = await openDetails(user);
    const flag = q('[data-project-doc-flag-toggle="ref-1"]')!;
    flag.focus();
    expect(document.activeElement).toBe(flag);
    await startExport();
    expect(document.activeElement).toBe(flag);

    const star = q('[data-project-doc-rating-star="3"]');
    const remove = q('[data-project-doc-remove="ref-1"]');
    const rename = screen.getAllByRole<HTMLButtonElement>('button').find(button => button.textContent === PROJECT_GRID_COPY.renameOne) ?? null;
    for (const control of [flag, star, remove, rename]) expectRefused(control);

    const before = dialogs();
    for (const control of [flag, star, remove, rename]) await user.click(control!);
    expect(calls.setDocumentFlag).not.toHaveBeenCalled();
    expect(calls.setDocumentRating).not.toHaveBeenCalled();
    expect(dialogs()).toBe(before);

    exportHold.release?.();
    await waitFor(() => expect(flag.getAttribute('aria-disabled')).toBeNull());
    expect(remove!.getAttribute('aria-disabled')).toBeNull();
  });

  it('refuses version Restore and Review without disabling them', async () => {
    linked.on = false;
    const user = userEvent.setup();
    await openDetails(user);
    await user.click(q('[data-doc-versions="ref-1"]')!);
    const restore = await waitFor(() => {
      const found = q('[data-doc-version-restore="version-1"]');
      expect(found).not.toBeNull();
      return found!;
    });
    const review = q('[data-doc-versions-review="ref-1"]');
    expect(review).not.toBeNull();
    // RotateCcw means Reset only: restoring a version draws the History clock.
    expect(restore.querySelector('svg')?.getAttribute('class')).toMatch(/lucide-history/);
    await startExport();
    expectRefused(restore);
    expectRefused(review);
    restore.focus();
    const before = dialogs();
    await user.click(restore);
    await user.click(review!);
    expect(dialogs()).toBe(before);
    expect(document.querySelector('[data-doc-versions-popover="ref-1"]')).not.toBeNull();
    exportHold.release?.();
    await waitFor(() => expect(restore.getAttribute('aria-disabled')).toBeNull());
    expect(review!.getAttribute('aria-disabled')).toBeNull();
  });

  it('refuses the linked Save without opening the save dialog', async () => {
    linked.on = true;
    try {
      const user = userEvent.setup();
      await openDetails(user);
      const save = screen.getAllByRole<HTMLButtonElement>('button').find(button => button.textContent === PROJECT_LINKED_COPY.save) ?? null;
      expect(save).not.toBeNull();
      save!.focus();
      await startExport();
      expectRefused(save);
      expect(document.activeElement).toBe(save);
      const before = dialogs();
      await user.click(save!);
      expect(dialogs()).toBe(before);
      exportHold.release?.();
      await waitFor(() => expect(save!.getAttribute('aria-disabled')).toBeNull());
    } finally {
      linked.on = false;
    }
  });
});
