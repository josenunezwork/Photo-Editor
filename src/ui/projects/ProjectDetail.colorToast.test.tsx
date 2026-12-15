// @vitest-environment jsdom
// Choosing a colour on the project page confirms it with a toast that can undo it, as the project card does.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProjectColorTag } from '@/lib/library/types';
import { UNDOABLE_NOTIFICATION_DELAY_MS } from '@/lib/platform/notifications';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_CARD_COPY } from './projectCardCopy';
import { PROJECT_DETAIL_COPY } from './projectDetailCopy';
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

vi.mock('@/lib/library/bulkIngest', () => ({
  isIngestableFileName: (name: string) => name.endsWith('.png'),
  ingestFilesToProject: vi.fn(async () => ({ added: 1, skipped: [], total: 1, stopped: false })),
  ingestSummaryToast: vi.fn(() => 'Added one file.'),
}));

installProjectDetailHarness();

type Toast = { label: string; run: () => void } | undefined;

async function chooseColor(current: ProjectColorTag | undefined, setProjectColor: ReturnType<typeof vi.fn>) {
  const shown = { ...project(), colorTag: current };
  const showToast = vi.fn();
  useLibraryStore.setState({ projects: [shown], setProjectColor } as unknown as Partial<ReturnType<typeof useLibraryStore.getState>>);
  renderDetail(shown, { canAddDocumentTab: true, showToast } as unknown as CanvasActions);
  const user = userEvent.setup();
  // By keyboard, as jsdom has no layout for the submenu's pointer grace area.
  screen.getByRole('button', { name: 'Project options' }).focus();
  await user.keyboard('{Enter}');
  (await screen.findByRole('menuitem', { name: PROJECT_CARD_COPY.colorLabel })).focus();
  await user.keyboard('{ArrowRight}');
  (await screen.findByRole('menuitemradio', { name: 'Set project color blue' })).focus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(setProjectColor).toHaveBeenCalledWith('project-1', 'blue'));
  return showToast;
}

describe('Project page colour change', () => {
  it('confirms a new colour with an Undo that restores the previous one', async () => {
    const setProjectColor = vi.fn(async () => undefined);
    const showToast = await chooseColor('red', setProjectColor);
    await waitFor(() => expect(showToast).toHaveBeenCalledTimes(1));
    const [message, tone, action, , options] = showToast.mock.calls[0] as [string, string, Toast, unknown, Record<string, unknown>];
    expect(message).toBe(PROJECT_CARD_COPY.colorSet('Portrait project', 'blue'));
    expect(tone).toBe('success');
    expect(action?.label).toBe(PROJECT_CARD_COPY.colorUndo);
    expect(options).toEqual({
      subject: { kind: 'application', key: 'project-color:project-1' }, replaceKey: 'project-color:project-1',
      ending: { kind: 'timed', delayMs: UNDOABLE_NOTIFICATION_DELAY_MS },
    });
    action!.run();
    expect(setProjectColor).toHaveBeenLastCalledWith('project-1', 'red');
  });

  it('confirms the current colour without an Undo', async () => {
    const showToast = await chooseColor('blue', vi.fn(async () => undefined));
    await waitFor(() => expect(showToast).toHaveBeenCalledTimes(1));
    expect(showToast.mock.calls[0]?.[1]).toBe('success');
    expect(showToast.mock.calls[0]?.[2]).toBeUndefined();
  });

  it('shows only the error toast when the colour does not save', async () => {
    const showToast = await chooseColor(undefined, vi.fn(async () => { throw new Error('write failed'); }));
    await waitFor(() => expect(showToast).toHaveBeenCalledTimes(1));
    expect(showToast).toHaveBeenCalledWith(PROJECT_DETAIL_COPY.colorSaveFailed('Portrait project'), 'error');
  });
});
