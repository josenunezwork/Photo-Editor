// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeProjectGridView } from './projectGridViewState';
import { installProjectDetailHarness, project, renderDetail, versionedDocument } from './ProjectDetail.interactions.harness';

// The look keeps its place while photos are selected. When it hid, the first click of a double click moved the grid up
// and the second landed on something else, so the photo never opened.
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
const isHidden = (element: HTMLElement) => element.closest('[hidden]') !== null;

const row = () => document.querySelector<HTMLElement>('[data-project-left-alone-seat="under-strip"]');
const photo = (id: string) => document.querySelector<HTMLElement>(`[data-project-photo-target="${id}"]`)!;
const openButton = () => document.querySelector<HTMLElement>('[data-project-selection-open-one="true"]');

describe('Project page: the suggested look and the selection bar', () => {
  it('selecting a photo hides nothing above the grid, and the row under the look is held before it has words', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()).not.toBeNull());
    const held = row();
    expect(held?.classList.contains('min-h-7')).toBe(true);
    expect(held?.textContent).toBe('');
    fireEvent.click(photo('ref-2'));
    await waitFor(() => expect(document.querySelector('[data-project-selection-bar="true"]')).not.toBeNull());
    expect(isHidden(stub()!)).toBe(false);
    expect(row()).toBe(held);
    expect(mocks.mounts).toBe(1);
  });

  it('leaves the look and the keyboard focus inside it alone when a selection is made from there', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()).not.toBeNull());
    const fill = screen.getByRole('button', { name: 'Fill More' });
    fill.focus();
    act(() => { fireEvent.keyDown(fill, { key: 'a', metaKey: true }); });
    await waitFor(() => expect(document.querySelector('[data-project-selection-bar="true"]')).not.toBeNull());
    expect(isHidden(stub()!)).toBe(false);
    expect(document.activeElement).toBe(fill);
  });

  it('offers Open on the bar for one selected photo and not for two', async () => {
    writeProjectGridView('project-1', { selected: ['ref-1'], selectionMode: false });
    renderDetail(threePhotos());
    await waitFor(() => expect(openButton()).not.toBeNull());
    act(() => { fireEvent.click(photo('ref-2'), { metaKey: true }); });
    await waitFor(() => expect(openButton()).toBeNull());
  });
});
