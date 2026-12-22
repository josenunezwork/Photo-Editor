// @vitest-environment jsdom
// The band's own busy/not-ready names are pinned in catalogue-flow/CatalogueBand.test.tsx and CatalogueBand.export.test.tsx.
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { installProjectDetailHarness, project, renderDetail } from './ProjectDetail.interactions.harness';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import * as selectionPort from './useProjectDocumentSelection';
import { PROJECT_BUSY_REFUSAL } from './refusedProjectControlCopy';

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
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
afterEach(() => vi.restoreAllMocks());

type WorkPorts = Parameters<typeof selectionPort.useProjectDocumentSelection>[2];

/** Renders the page, with the editor ready, and returns a way to hold it busy the way any document action does. */
function renderWithBusyHandle() {
  const ports = { current: null as WorkPorts | null };
  const useSelection = selectionPort.useProjectDocumentSelection;
  vi.spyOn(selectionPort, 'useProjectDocumentSelection').mockImplementation((...args) => {
    ports.current = args[2];
    return useSelection(...args);
  });
  renderDetail(project(), { showToast: vi.fn() } as unknown as CanvasActions);
  return () => { act(() => { expect(ports.current!.claim()).toBe(true); }); };
}

describe('Project page: why a control is held', () => {
  it('keeps the photo details names plain when nothing is running', async () => {
    renderWithBusyHandle();
    await userEvent.setup().click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    const star = screen.getByRole<HTMLButtonElement>('button', { name: 'Rate Portrait 3 stars' });
    expect(star.disabled).toBe(false);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: PROJECT_GRID_COPY.renameOne }).disabled).toBe(false);
  });

  it('says why the project menu’s Archive and Find Duplicates… wait while an action runs', async () => {
    const hold = renderWithBusyHandle();
    hold();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Project options' }));
    for (const hook of ['data-project-archive', 'data-project-find-duplicates']) {
      const item = document.querySelector(`[role="menuitem"][${hook}]`)!;
      expect(item.getAttribute('aria-disabled'), hook).toBe('true');
      expect(document.getElementById(item.getAttribute('aria-describedby') ?? '')?.textContent, hook).toBe(PROJECT_BUSY_REFUSAL);
    }
  });

  it('names the busy reason on Rename and every star while an action runs', async () => {
    const hold = renderWithBusyHandle();
    await userEvent.setup().click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    hold();
    const rename = screen.getByRole<HTMLButtonElement>('button', { name: PROJECT_GRID_COPY.renameOne + ' — ' + PROJECT_BUSY_REFUSAL });
    // Refused but still focusable, so a focused control keeps its place when work starts.
    expect(rename.disabled).toBe(false);
    expect(rename.getAttribute('aria-disabled')).toBe('true');
    const stars = document.querySelectorAll<HTMLButtonElement>('[data-project-doc-rating-star]');
    expect(stars).toHaveLength(5);
    for (const star of stars) {
      expect(star.disabled).toBe(false);
      expect(star.getAttribute('aria-disabled')).toBe('true');
      expect(star.getAttribute('aria-label')).toMatch(/^Rate Portrait \d stars?( — |$)/);
      expect(star.getAttribute('aria-label')!.endsWith(' — ' + PROJECT_BUSY_REFUSAL)).toBe(true);
    }
  });
});
