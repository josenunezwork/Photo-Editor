// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';
import { writeProjectGridView } from './projectGridViewState';
import { CATALOGUE_BAND_COPY } from './catalogue-flow/catalogueBandCopy';
import { setLookProposalDismissed } from './catalogue-flow/catalogueLookProposalMemory';
import { detailTree, installProjectDetailHarness, project, renderDetail, versionedDocument } from './ProjectDetail.interactions.harness';

// Selecting a photo must not move the photos: the look keeps its place, and what the selection adds sits on the floating bar.
const mocks = vi.hoisted(() => ({ mounts: 0 }));

vi.mock('@/ui/projects/catalogue-flow/CatalogueLookProposal', () => {
  const Stub = ({ onAvailability, quiet }: { onAvailability: (available: boolean) => void; quiet?: boolean }) => {
    useEffect(() => { mocks.mounts += 1; onAvailability(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return <section data-look-stub="true" data-quiet={String(quiet)}><button type="button">Fill More</button></section>;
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
const selectionBar = () => document.querySelector<HTMLElement>('[data-project-selection-bar]');

describe('Project page: the suggested look and the selection bar', () => {
  it('keeps the look where it is when photos are selected and when they are cleared, so the grid never moves', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()).not.toBeNull());
    expect(isHidden(stub()!)).toBe(false);
    act(() => { fireEvent.click(document.querySelector<HTMLElement>('[data-project-photo-target="ref-2"]')!, { metaKey: true }); });
    await waitFor(() => expect(selectionBar()).not.toBeNull());
    expect(isHidden(stub()!)).toBe(false);
    expect(document.querySelector('[data-project-left-alone-seat="under-strip"]')).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.clearSelection }));
    await waitFor(() => expect(selectionBar()).toBeNull());
    expect(isHidden(stub()!)).toBe(false);
    expect(mocks.mounts).toBe(1);
  });

  it('offers Leave Alone on the selection bar, not on a line that would push the grid down', async () => {
    writeProjectGridView('project-1', { selected: ['ref-1', 'ref-2'], selectionMode: false });
    renderDetail(threePhotos());
    const leave = await screen.findByRole('button', { name: 'Leave Alone (2)' });
    expect(selectionBar()!.contains(leave)).toBe(true);
  });

  it('gives the look the quiet fill while the selection bar holds the filled button', async () => {
    writeProjectGridView('project-1', { selected: ['ref-1'], selectionMode: false });
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()?.dataset.quiet).toBe('true'));
    await userEvent.setup().click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.clearSelection }));
    await waitFor(() => expect(stub()?.dataset.quiet).toBe('false'));
  });

  it('leaves focus on the look when a key selects the photos', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()).not.toBeNull());
    const fill = screen.getByRole('button', { name: 'Fill More' });
    fill.focus();
    act(() => { fireEvent.keyDown(fill, { key: 'a', metaKey: true }); });
    await waitFor(() => expect(selectionBar()).not.toBeNull());
    expect(document.activeElement).toBe(fill);
  });

  it('offers Open on the bar for one selected photo and not for two', async () => {
    const open = () => document.querySelector<HTMLElement>('[data-project-selection-open-one="true"]');
    writeProjectGridView('project-1', { selected: ['ref-1'], selectionMode: false });
    renderDetail(threePhotos());
    await waitFor(() => expect(open()).not.toBeNull());
    act(() => { fireEvent.click(document.querySelector<HTMLElement>('[data-project-photo-target="ref-2"]')!, { metaKey: true }); });
    await waitFor(() => expect(open()).toBeNull());
  });

  // jsdom has no layout, so the pin is the flow itself: every visible block before the grid, down to the filter bar's rows.
  const flowAboveGrid = () => {
    const pane = document.querySelector<HTMLElement>('[data-project-detail]')!;
    const seen = (element: Element) => element.closest('[hidden], .sr-only') === null && (element.textContent !== '' || element.childElementCount > 0);
    const blocks: string[] = [];
    for (let node: Element = pane.querySelector('[role="grid"]')!; node !== pane; node = node.parentElement!) {
      for (let before = node.previousElementSibling; before; before = before.previousElementSibling) {
        if (seen(before)) blocks.push(`${before.tagName} ${before.getAttributeNames().filter(name => name.startsWith('data-')).join(' ')}`);
      }
    }
    const filterRows = [...document.querySelector('[data-project-photo-query]')!.children].filter(seen).length;
    return [...blocks, `filter rows: ${filterRows}`];
  };
  const photo = (id: string) => document.querySelector<HTMLElement>(`[data-project-photo-target="${id}"]`)!;

  it.each([
    ['selecting a photo', () => { fireEvent.click(photo('ref-2')); }, '[data-project-selection-bar]'],
    ['the Picks filter', () => { fireEvent.click(screen.getByRole('button', { name: /^Picks/ })); }, '[data-doc-batch-export]'],
    ['the Rejects filter', () => { fireEvent.click(screen.getByRole('button', { name: /^Rejects/ })); }, '[data-doc-batch-remove-rejects]'],
  ])('%s moves the top of the grid 0 px: nothing is added or taken away above it', async (name, press, shows) => {
    const plain = threePhotos();
    plain.documents = [...plain.documents, { ...plain.documents[0]!, id: 'ref-4', title: 'ref-4' }];
    writeProjectGridView('project-1', { expanded: true });
    const { rerender } = renderDetail(plain);
    await waitFor(() => expect(stub()).not.toBeNull());
    // Flagged while the look shows, as in a real pass: rejects found on opening put the cull before the look.
    rerender(detailTree({ ...plain, documents: plain.documents.map((ref, index) => ({ ...ref, flag: index < 2 ? 'pick' as const : 'reject' as const })) }));
    const before = flowAboveGrid();
    expect(before.length).toBeGreaterThan(2);
    act(press);
    await waitFor(() => expect(document.querySelector(shows)).not.toBeNull());
    // What the action brings stands on the floating bar, never in the page above the photos.
    expect(document.querySelector(shows)!.closest('[data-project-selection-floating]')).not.toBeNull();
    if (name.includes('Rejects')) expect(photo('ref-1')).toBeNull();
    expect(isHidden(stub()!)).toBe(false);
    expect(flowAboveGrid()).toEqual(before);
  });

  it('brings the put-away look back with Suggest a Look while rejects wait for review', async () => {
    setLookProposalDismissed('project-1', true);
    const rejected = threePhotos();
    renderDetail({ ...rejected, documents: rejected.documents.map((ref, index) => index === 0 ? { ...ref, flag: 'reject' as const } : ref) });
    expect(stub()).toBeNull();
    await userEvent.setup().click(await screen.findByRole('button', { name: CATALOGUE_BAND_COPY.showProposal }));
    await waitFor(() => expect(stub()).not.toBeNull());
    expect(isHidden(stub()!)).toBe(false);
  });
});
