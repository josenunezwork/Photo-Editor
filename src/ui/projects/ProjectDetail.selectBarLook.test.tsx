// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_DETAIL_COPY, PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';
import { writeProjectGridView } from './projectGridViewState';
import { installProjectDetailHarness, project, renderDetail, versionedDocument } from './ProjectDetail.interactions.harness';

// The floating selection bar sits at the pane's bottom; on a short window it covers the suggested look's controls.
// While the bar is up the look stays mounted but hidden behind one line with Show Look.
const mocks = vi.hoisted(() => ({ mounts: 0 }));

vi.mock('@/ui/projects/catalogue-flow/CatalogueLookProposal', () => {
  const Stub = ({ onAvailability }: { onAvailability: (available: boolean) => void }) => {
    useEffect(() => { mocks.mounts += 1; onAvailability(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return <section data-look-stub="true"><button type="button">Fill More</button></section>;
  };
  return { CatalogueLookProposal: Stub, default: Stub };
});
vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => null),
  estimateBrowserStorage: vi.fn(async () => null),
}));
vi.mock('@/lib/platform/fsAccess', async importOriginal => ({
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
vi.mock('@/lib/library/projectPhotoPrepScheduler', () => ({ startProjectIdlePrep: () => ({ setBlocked: () => undefined, stop: () => undefined }) }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>(),
  readSavedProjectMethods: vi.fn(async () => ({ methods: [] })),
}));

installProjectDetailHarness();

beforeAll(() => {
  vi.stubGlobal('Worker', class {});
  vi.stubGlobal('OffscreenCanvas', class {});
});
afterAll(() => { vi.unstubAllGlobals(); });
beforeEach(() => { mocks.mounts = 0; });

/** The page suggests a look only on a project with three photos or more. */
const threePhotos = () => project('project-1', ['ref-1', 'ref-2', 'ref-3'].map(id => ({ ...versionedDocument(), id, title: id })));
const stub = () => document.querySelector<HTMLElement>('[data-look-stub]');
const lookLine = () => screen.queryByText(PROJECT_DETAIL_COPY.lookHiddenWhileSelecting);
const showLook = () => screen.queryByRole('button', { name: PROJECT_DETAIL_COPY.showLook });
/** Invisible, not collapsed: the look keeps its height, so selecting a photo never moves the grid under the pointer. */
const isHidden = (element: HTMLElement) => {
  expect(element.closest('[hidden]')).toBeNull();
  return getComputedStyle(element.closest('[data-project-look-invisible]') ?? element).visibility === 'hidden';
};

describe('Project page: the suggested look and the selection bar', () => {
  it('with no selection the look shows and no line renders', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()).not.toBeNull());
    expect(isHidden(stub()!)).toBe(false);
    expect(lookLine()).toBeNull();
    expect(showLook()).toBeNull();
  });

  it('with photos selected the look is hidden behind one line; Show Look reveals it', async () => {
    writeProjectGridView('project-1', { selected: ['ref-1', 'ref-2'], selectionMode: false });
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()).not.toBeNull());
    expect(isHidden(stub()!)).toBe(true);
    expect(lookLine()).not.toBeNull();
    const user = userEvent.setup();
    await user.click(showLook()!);
    expect(isHidden(stub()!)).toBe(false);
    expect(lookLine()).toBeNull();
    expect(showLook()).toBeNull();
    expect(mocks.mounts).toBe(1);
  });

  it('clearing the selection shows the look again without remounting it, and the next selection hides it again', async () => {
    writeProjectGridView('project-1', { selected: ['ref-1'], selectionMode: false });
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()).not.toBeNull());
    expect(isHidden(stub()!)).toBe(true);
    const user = userEvent.setup();
    await user.click(showLook()!);
    await user.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.clearSelection }));
    await waitFor(() => expect(isHidden(stub()!)).toBe(false));
    expect(lookLine()).toBeNull();
    expect(mocks.mounts).toBe(1);
    // A fresh selection starts hidden again: Show Look lasted only for the earlier one.
    act(() => { fireEvent.click(document.querySelector<HTMLElement>('[data-project-photo-target="ref-2"]')!, { metaKey: true }); });
    await waitFor(() => expect(isHidden(stub()!)).toBe(true));
    expect(lookLine()).not.toBeNull();
    expect(mocks.mounts).toBe(1);
  });

  it('focus inside the look moves to Show Look when the look hides', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()).not.toBeNull());
    const fill = screen.getByRole('button', { name: 'Fill More' });
    fill.focus();
    expect(document.activeElement).toBe(fill);
    // Cmd+A selects without moving focus; a clicked photo takes focus itself.
    act(() => { fireEvent.keyDown(fill, { key: 'a', metaKey: true }); });
    await waitFor(() => expect(isHidden(stub()!)).toBe(true));
    expect(document.activeElement).toBe(showLook());
  });
});
