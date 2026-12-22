// @vitest-environment jsdom
import { whenText } from '@/lib/shell/timeFormat';
import { webcrypto } from 'node:crypto';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ actions: { current: null as unknown }, listItems: vi.fn() }));

vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => mocks.actions.current,
}));
vi.mock('@/lib/automation/project/jobs/database', () => ({
  automationJobsDatabase: { listItems: mocks.listItems },
}));

import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { useHubProjectStatusStore } from '@/ui/hub/hubProjectStatus';
import { ProjectCard } from './ProjectCard';
import { PROJECT_CARD_COPY } from './projectCardCopy';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  mocks.actions.current = null;
});

const project: LibraryProject = {
  id: 'project-1', name: 'Summer campaign', createdAt: 1, updatedAt: 1, documents: [],
};

const photo = (index: number): LibraryDocumentRef => ({
  id: `photo-${index}`, title: `Photo ${index}`, width: 4000, height: 3000, layerCount: 1,
  thumbnail: 'data:image/webp;base64,AA==', addedAt: index,
  source: { kind: 'snapshot', tileDocumentId: `tile-${index}` },
});

function renderCard(documents: LibraryDocumentRef[], ingestPhase?: 'preparing') {
  return render(
    <CanvasActionsProvider>
      <HostedAccessGate>
        <ProjectCard ingestPhase={ingestPhase} onDuplicate={() => false} onOpen={() => undefined} project={{ ...project, documents }} />
      </HostedAccessGate>
    </CanvasActionsProvider>,
  );
}

describe('ProjectCard cover', () => {
  it('puts the sorted value on the meta line for Last opened, Date created and Stored size', () => {
    const line = (sortedBy: 'created' | 'size' | 'name' | 'opened', documents: LibraryDocumentRef[] = [], lastOpenedAt?: number) => {
      const { container, unmount } = render(
        <CanvasActionsProvider>
          <HostedAccessGate>
            <ProjectCard onDuplicate={() => false} onOpen={() => undefined}
              project={{ ...project, createdAt: Date.now() - 3 * 86_400_000, updatedAt: Date.now(), documents, lastOpenedAt }} sortedBy={sortedBy} />
          </HostedAccessGate>
        </CanvasActionsProvider>,
      );
      const text = container.querySelector('[data-project-card-meta]')!.textContent;
      unmount();
      return text;
    };
    expect(line('created')).toBe(`No photos yet · Created ${whenText(Date.now() - 3 * 86_400_000)}`);
    expect(line('size')).toMatch(/^No photos yet · \d/);
    // A snapshot with no recorded size is unknown, never zero.
    expect(line('size', [photo(0)])).toBe('1 photo · Size unknown');
    // A linked photo's file is not in the project, so the size says it counts only what is stored.
    const linked: LibraryDocumentRef = { ...photo(1), source: { kind: 'handle', handle: { name: 'ring.jpg' } as FileSystemFileHandle } };
    expect(line('size', [linked])).toMatch(/^1 photo · linked, \d[\d.]* K?B stored$/);
    const opened = Date.now() - 2 * 86_400_000;
    expect(line('opened', [], opened)).toBe(`No photos yet · Opened ${whenText(opened)}`);
    // Never opened: the line keeps the edited time rather than naming a time that does not exist.
    expect(line('opened')).toBe('No photos yet · Edited just now');
    expect(line('name')).toBe('No photos yet · Edited just now');
  });

  it('keeps the exact edited and created times one hover away', () => {
    const { container } = renderCard([]);
    expect(container.querySelector('[data-project-card-meta]')!.getAttribute('title')).toBe(PROJECT_CARD_COPY.cardDates(project.updatedAt, project.createdAt));
    expect(PROJECT_CARD_COPY.cardDates(1, 1)).toMatch(/^Edited .*\d.*\nCreated .*\d/);
  });

  it('shows import progress under the name, never over it', () => {
    const { container } = renderCard([], 'preparing');
    const progress = container.querySelector('[data-project-card-ingest]')!;
    expect(progress.className).not.toContain('absolute');
    const name = container.querySelector('[data-project-card-name]')!;
    expect(name.compareDocumentPosition(progress) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    { count: 2, tiles: 2, columns: 'grid-cols-2', rows: 'grid-rows-1' },
    { count: 3, tiles: 3, columns: 'grid-cols-[2fr_1fr]', rows: 'grid-rows-2' },
    { count: 4, tiles: 4, columns: 'grid-cols-2', rows: 'grid-rows-2' },
    { count: 8, tiles: 4, columns: 'grid-cols-2', rows: 'grid-rows-2' },
  ])('fills the cover with $tiles tiles for $count stored photos', ({ count, tiles, columns, rows }) => {
    const { container } = renderCard(Array.from({ length: count }, (_, index) => photo(index)));
    const mosaic = container.querySelector('[data-project-card-mosaic]')!;
    expect(mosaic.getAttribute('data-project-card-mosaic')).toBe(String(tiles));
    expect(mosaic.classList.contains(columns)).toBe(true);
    expect(mosaic.classList.contains(rows)).toBe(true);
    expect(mosaic.children).toHaveLength(tiles);
    expect(mosaic.querySelectorAll('.row-span-2')).toHaveLength(count === 3 ? 1 : 0);
    expect(mosaic.querySelectorAll('img.object-cover')).toHaveLength(tiles);
    expect(mosaic.querySelectorAll(`[data-project-card-cover="${project.id}"]`)).toHaveLength(1);
    if (count === 3) expect(mosaic.firstElementChild?.classList.contains('row-span-2')).toBe(true);
  });

  function loadCover(container: HTMLElement, naturalWidth: number, naturalHeight: number) {
    const image = container.querySelector<HTMLImageElement>(`img[data-project-card-cover="${project.id}"]`)!;
    Object.defineProperties(image, { naturalWidth: { value: naturalWidth }, naturalHeight: { value: naturalHeight } });
    fireEvent.load(image);
    return image;
  }

  it('fills the cover with a square single photo (no side bars)', () => {
    const { container } = renderCard([{ ...photo(0), width: 1000, height: 1000 }]);
    const image = loadCover(container, 120, 120);
    expect(image.classList.contains('object-cover')).toBe(true);
    expect(image.classList.contains('object-contain')).toBe(false);
    expect(container.querySelector('img.object-scale-down')).toBeNull();
  });

  it('fits a 3:1 single photo whole on the inset fill', () => {
    const { container } = renderCard([{ ...photo(0), width: 3000, height: 1000 }]);
    const mosaic = container.querySelector('[data-project-card-mosaic="1"]')!;
    expect(mosaic.querySelector(`img.object-contain[data-project-card-cover="${project.id}"]`)).not.toBeNull();
    const image = loadCover(container, 300, 100);
    expect(image.classList.contains('object-contain')).toBe(true);
    expect(image.parentElement!.classList.contains('bg-inset')).toBe(true);
    expect(container.querySelector('img.object-scale-down')).toBeNull();
  });

  it('reads the fit from the loaded image, not only the stored size', () => {
    const { container } = renderCard([{ ...photo(0), width: 1000, height: 1000 }]);
    expect(loadCover(container, 100, 300).classList.contains('object-contain')).toBe(true);
  });

  it('keeps every tile filled for a 3:1 photo in a multi-photo project', () => {
    const { container } = renderCard([{ ...photo(0), width: 3000, height: 1000 }, photo(1)]);
    loadCover(container, 300, 100);
    expect(container.querySelectorAll('[data-project-card-mosaic="2"] img.object-cover')).toHaveLength(2);
    expect(container.querySelector('img.object-contain, img.object-scale-down')).toBeNull();
  });

  it('fills the cover when only one thumbnail is available in a multi-photo project', () => {
    const { container } = renderCard([photo(0), { ...photo(1), thumbnail: null }]);
    expect(container.querySelector('[data-project-card-mosaic="1"] img.object-cover')).not.toBeNull();
  });

  it('shows an empty cover when there are no stored thumbnails', () => {
    const { container } = renderCard([{ ...photo(0), thumbnail: null }]);
    expect(container.querySelector('[data-project-card-mosaic]')).toBeNull();
    expect(container.querySelector('[data-project-card-cover]')).toBeNull();
  });

  it('reserves the mosaic and mounts its images only near the viewport', () => {
    const observe = vi.fn();
    let notify!: (entries: Array<{ target: Element; isIntersecting: boolean }>) => void;
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: typeof notify) { notify = callback; }
      observe = observe;
      unobserve() {}
      disconnect() {}
    });
    const { container } = renderCard([photo(0), photo(1), photo(2), photo(3)]);
    const mosaic = container.querySelector('[data-project-card-mosaic="4"]')!;
    expect(observe).toHaveBeenCalledExactlyOnceWith(mosaic);
    expect(mosaic.querySelectorAll('img')).toHaveLength(0);

    act(() => notify([{ target: mosaic, isIntersecting: true }]));
    expect(mosaic.querySelectorAll('img')).toHaveLength(4);

    act(() => notify([{ target: mosaic, isIntersecting: false }]));
    expect(mosaic.isConnected).toBe(true);
    expect(mosaic.querySelectorAll('img')).toHaveLength(0);
  });
});

/** The card's one Meta line starts with its count, then the edit time. */
const expectMetaCount = (text: string) =>
  expect(document.querySelector('[data-project-card-meta]')?.textContent?.startsWith(`${text} · Edited `)).toBe(true);

describe('ProjectCard summary', () => {
  it.each([1, 8])('calls %i single-layer items photos', (count) => {
    renderCard(Array.from({ length: count }, (_, index) => photo(index)));
    expectMetaCount(PROJECT_CARD_COPY.itemCount(count, true));
  });

  it('keeps the document wording for an empty or mixed project', () => {
    const empty = renderCard([]);
    expectMetaCount(PROJECT_CARD_COPY.itemCount(0, false));
    empty.unmount();

    renderCard([photo(0), { ...photo(1), layerCount: 2 }]);
    expectMetaCount(PROJECT_CARD_COPY.itemCount(2, false));
  });

  it('calls a known single-layer project file a document', () => {
    renderCard([{ ...photo(0), title: 'Poster.PSD' }]);
    expectMetaCount(PROJECT_CARD_COPY.itemCount(1, false));
  });

  it('counts a handleless photo by its imported version after keeping a layered look', () => {
    renderCard([{ ...photo(0), layerCount: 3, versions: [{
      id: 'original', tileDocumentId: 'original-tiles', savedAt: 2, estimatedBytes: 1, revisionAtSave: 0, layerCount: 1,
    }] }]);
    expectMetaCount(PROJECT_CARD_COPY.itemCount(1, true));
  });

  it('uses "need you" wording for checks and counts restored, non-JPEG, snapshot-filename and measured photos as photos', () => {
    expect(PROJECT_CARD_COPY.checks(6)).toBe('6 need you');
    expect(PROJECT_CARD_COPY.checks(1)).toBe('1 needs you');
    expect(PROJECT_CARD_COPY.reviewBatch('White', 2, 9)).toBe('“White” · 2 of 9 photos need you');
    expect(PROJECT_CARD_COPY.reviewBatch('White', 1, 9)).toBe('“White” · 1 of 9 photos needs you');

    renderCard([
      { ...photo(0), layerCount: 1, versions: [{ id: 'v1', tileDocumentId: 't-kept', savedAt: 2, estimatedBytes: 1, revisionAtSave: 1, layerCount: 2 }] },
      { ...photo(1), layerCount: 2, originalHandle: { kind: 'file', name: 'shoe.heic' } as FileSystemFileHandle },
      { ...photo(2), layerCount: 2, originalFolder: { grantId: 'a'.repeat(32), path: 'shop/shoe.avif' } },
      {
        ...photo(3),
        layerCount: 2,
        importedSnapshot: {
          tileDocumentId: 'tile-3',
          revision: 0,
          sourceByteHash: '0'.repeat(64),
          byteLength: 100,
          compositeHash: '1'.repeat(64),
          sourceFilename: 'shoe.jpg',
        },
      },
      { ...photo(4), layerCount: 2, versions: [{ id: 'v0', tileDocumentId: 't0', savedAt: 1, estimatedBytes: 1, revisionAtSave: 0 }] },
      {
        ...photo(5),
        layerCount: 2,
        photoMeasurements: {
          sourceKey: 's',
          fileKey: 'f',
          evidence: {
            version: 1,
            width: 4000,
            height: 3000,
            sharpness: 1,
            sharpnessRegion: 'centre-weighted',
            exposure: { mean: 128, median: 128, shadowsClipped: 0, highlightsClipped: 0 },
            noise: 0,
            colourCast: { red: 0, green: 0, blue: 0, strength: 0 },
            hash: 'h',
            subject: null,
          },
        },
      },
      photo(6),
      photo(7),
      photo(8),
    ]);
    expectMetaCount('9 photos');
  });

  it('puts rejects to review ahead of unflagged photos', () => {
    const { container } = renderCard([{ ...photo(0), flag: 'pick' }, { ...photo(1), flag: 'reject' }, photo(2)]);
    const status = container.querySelectorAll('[data-project-card-status]');
    expect(status).toHaveLength(1);
    expect(status[0].textContent).toBe(PROJECT_CARD_COPY.rejectsToReview(1));
    expect(screen.queryByText(PROJECT_CARD_COPY.leftToSort(1, true))).toBeNull();
  });

  it('shows how many photos are left once sorting has started', () => {
    renderCard([{ ...photo(0), flag: 'pick' }, photo(1), photo(2)]);
    expect(screen.getByText(PROJECT_CARD_COPY.leftToSort(2, true))).toBeTruthy();
  });

  it.each([
    { state: 'empty', documents: [] },
    { state: 'untouched', documents: [photo(0), photo(1)] },
    { state: 'all picked', documents: [{ ...photo(0), flag: 'pick' as const }] },
  ])('omits the status for a $state project', ({ documents }) => {
    const { container } = renderCard(documents);
    expect(container.querySelector('[data-project-card-status]')).toBeNull();
  });

  it('shows current import progress on its own', () => {
    const { container } = renderCard([{ ...photo(0), flag: 'reject' }], 'preparing');
    expect(screen.getByRole('status').textContent).toBe(PROJECT_CARD_COPY.importPreparing);
    expect(container.querySelector('[data-project-card-status]')).toBeNull();
  });
});

describe('ProjectCard look', () => {
  it('reads as one Meta line, with no hover slab and no Open pill (the card opens)', () => {
    const { container } = renderCard([photo(0), photo(1)]);
    expect(container.querySelector('[data-project-card-meta]')?.textContent).toMatch(/^2 photos · Edited \S/);
    const card = document.querySelector<HTMLButtonElement>(`[data-project-card="${project.id}"]`)!;
    expect(card.className).not.toMatch(/hover:bg-/);
    expect(screen.queryByRole('button', { name: PROJECT_CARD_COPY.openProject(project.name) })).toBeNull();
    const menu = screen.getByRole('button', { name: `Project actions for ${project.name}` });
    expect(menu.className).toMatch(/group-hover:opacity-100/);
    expect(menu.getAttribute('title')).toBe('Project actions');
  });
});

describe('ProjectCard ingest progress', () => {
  it('reports processed files with the project name without claiming they were added', () => {
    render(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <ProjectCard ingestProgress={{ done: 2, total: 5 }} onDuplicate={() => false} onOpen={() => undefined} project={project} />
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );
    const progress = screen.getByRole('progressbar', { name: 'Processing files for Summer campaign' });
    expect(progress.getAttribute('aria-busy')).toBe('true');
    expect(progress.getAttribute('aria-valuemin')).toBe('0');
    expect(progress.getAttribute('aria-valuemax')).toBe('5');
    expect(progress.getAttribute('aria-valuenow')).toBe('2');
    expect(progress.getAttribute('aria-valuetext')).toBe('Processed 2 of 5 files');
    const visibleProgress = progress.nextElementSibling;
    expect(visibleProgress?.textContent).toContain('Processed 2 of 5 files');
    expect(visibleProgress?.textContent).not.toContain('Added');
    expect(progress.querySelector('button')).toBeNull();
  });

  it('uses singular grammar for one processed file', () => {
    render(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <ProjectCard ingestProgress={{ done: 1, total: 1 }} onDuplicate={() => false} onOpen={() => undefined} project={project} />
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );
    expect(screen.getByRole('progressbar').getAttribute('aria-valuetext')).toBe('Processed 1 of 1 file');
  });

  it('shows an indeterminate preparing status and an available Stop before file count is known', () => {
    const onStopIngest = vi.fn();
    render(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <ProjectCard ingestPhase="preparing" onDuplicate={() => false} onOpen={() => undefined} onStopIngest={onStopIngest} project={project} />
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );

    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(PROJECT_CARD_COPY.importPreparing);
    const stop = screen.getByRole('button', { name: 'Stop preparing files for Summer campaign' });
    expect(stop.hasAttribute('disabled')).toBe(false);
  });

  it('keeps a stopped import visible but blocks duplicate Stop while its current file settles', () => {
    render(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <ProjectCard ingestPhase="stopping" ingestProgress={{ done: 2, total: 5 }} onDuplicate={() => false} onOpen={() => undefined} onStopIngest={() => undefined} project={project} />
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );

    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('2');
    expect(screen.getByRole('status').textContent).toBe(PROJECT_CARD_COPY.importStopping);
    expect(screen.getByRole('button', { name: 'Stopping import for Summer campaign' }).getAttribute('aria-disabled')).toBe('true');
  });
});

describe('ProjectCard duplicate', () => {
  it('hands the parent the exact source and connected overflow opener without opening the project', async () => {
    const onDuplicate = vi.fn(() => true);
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <ProjectCard onDuplicate={onDuplicate} onOpen={onOpen} project={project} />
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );

    const opener = screen.getByRole('button', { name: 'Project actions for Summer campaign' });
    await user.click(opener);
    await user.click(await screen.findByRole('menuitem', { name: PROJECT_CARD_COPY.cardDuplicate }));
    expect(onDuplicate).toHaveBeenCalledTimes(1);
    expect(onDuplicate).toHaveBeenCalledWith(project.id, project.name, opener);
    expect(opener.isConnected).toBe(true);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('keeps Duplicate unavailable while the parent owns a request', async () => {
    const onDuplicate = vi.fn(() => true);
    const user = userEvent.setup();
    render(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <ProjectCard duplicateBusy onDuplicate={onDuplicate} onOpen={() => undefined} project={project} />
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Project actions for Summer campaign' }));
    const duplicate = await screen.findByRole('menuitem', { name: PROJECT_CARD_COPY.cardDuplicate });
    expect(duplicate.getAttribute('aria-disabled')).toBe('true');
    await user.click(duplicate);
    expect(onDuplicate).not.toHaveBeenCalled();
  });
});

describe('ProjectCard waiting status', () => {
  const finishedJob = (id: string, createdAt: number, ids: string[]) => ({
    id, createdAt, updatedAt: createdAt, status: 'succeeded',
    plan: { kind: 'project-method-v1', recipeId: 'white', recipeVersion: '1', target: { kind: 'project', projectId: project.id },
      projectMethod: { projectCreatedAt: project.createdAt, targets: ids.map(documentRefId => ({ documentRefId })) } },
  } as unknown as AutomationJobRecord);

  it('opens Ready and checks from independent status buttons', async () => {
    const documents = Array.from({ length: 23 }, (_, index) => photo(index));
    const ready = documents.slice(17).map(ref => ref.id);
    const checks = documents.slice(0, 17).map(ref => ref.id);
    const newer = finishedJob('newer-ready', 26, ready);
    const older = finishedJob('older-checks', 25, checks);
    mocks.listItems.mockImplementation(async (id: string) => ({
      items: (id === newer.id ? ready : checks).map((documentRefId, ordinal) => ({
        documentRefId, ordinal, startedAt: 2, status: id === newer.id ? 'succeeded' : 'skipped',
        methodResult: id === newer.id ? {} : undefined,
      })),
      corruptCount: 0,
    }));
    const onOpen = vi.fn();
    render(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <ProjectCard onDuplicate={() => false} onOpen={onOpen} project={{ ...project, documents }} waitingInputs={{ jobs: [older, newer] }} />
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );

    const user = userEvent.setup();
    const checksButton = await screen.findByRole('button', { name: PROJECT_CARD_COPY.checks(17) });
    await user.click(screen.getByRole('button', { name: PROJECT_CARD_COPY.cardReady(6) }));
    await user.click(checksButton);
    expect(onOpen.mock.calls).toEqual([
      [project.id, { kind: 'review', jobId: newer.id, section: 'ready' }],
      [project.id, { kind: 'review', jobId: older.id, section: 'checks' }],
    ]);
    // One state, one hue: ready is accent blue (coral is Ask's), a needed check is yellow.
    const dot = (name: string) => screen.getByRole('button', { name }).querySelector('[data-project-card-status-dot]')!.classList;
    expect([...dot(PROJECT_CARD_COPY.cardReady(6))]).toContain('bg-accent');
    expect([...dot(PROJECT_CARD_COPY.cardReady(6))]).not.toContain('bg-ask');
    expect([...dot(PROJECT_CARD_COPY.checks(17))]).toContain('bg-warn');
  });

  it('surfaces newly dropped photos on the card ahead of lingering checks', async () => {
    vi.stubGlobal('crypto', webcrypto);
    localStorage.clear();
    const docs = [photo(0), { ...photo(1), addedAt: 3 }, { ...photo(2), addedAt: 4 }];
    const job = {
      id: 'job-checks', status: 'succeeded', createdAt: 2, updatedAt: 2,
      plan: {
        kind: 'project-method-v1', recipeId: 'white', target: { kind: 'project', projectId: project.id },
        projectMethod: { projectCreatedAt: project.createdAt, targets: [{ documentRefId: 'photo-0' }] },
      },
      batchSummary: { processed: 0, needsCheck: 1, nextOrdinal: 1 },
    } as unknown as AutomationJobRecord;
    mocks.listItems.mockResolvedValue({
      items: [{ ordinal: 0, documentRefId: 'photo-0', startedAt: 2, status: 'skipped', needsCheck: true } as unknown as AutomationJobItem],
      corruptCount: 0,
    });
    const onOpen = vi.fn();
    render(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <ProjectCard
            onDuplicate={() => false}
            onOpen={onOpen}
            project={{ ...project, documents: docs }}
            waitingInputs={{ jobs: [job], looks: [{ methodId: 'white', name: 'White Catalogue', stale: false }] }}
          />
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );
    const statusButton = await screen.findByRole('button', { name: PROJECT_CARD_COPY.newPhotosCard(2) });
    expect(statusButton.textContent).toBe('2 new photos');
    // The short form is what fits the card's one line; the sentence stays one hover away.
    expect(statusButton.querySelector('[title]')?.getAttribute('title')).toBe(PROJECT_CARD_COPY.newPhotos(2, 'White Catalogue'));
    await userEvent.setup().click(statusButton);
    expect(onOpen).toHaveBeenCalledWith(project.id, expect.objectContaining({
      kind: 'new-photos',
      methodId: 'white',
      photoIds: ['photo-1', 'photo-2'],
    }));
  });

  it('opens an older batch from the card when there are checks across runs', async () => {
    const documents = [photo(0), photo(1), photo(2)];
    const first = finishedJob('older', 3, ['photo-0', 'photo-1']);
    const second = finishedJob('newer', 4, ['photo-2']);
    mocks.listItems.mockImplementation(async (id: string) => ({
      items: (id === first.id ? ['photo-0', 'photo-1'] : ['photo-2']).map((documentRefId, ordinal) => ({
        documentRefId, ordinal, startedAt: 2, status: 'skipped',
      })),
      corruptCount: 0,
    }));
    const onOpen = vi.fn();
    const look = { methodId: 'white', name: 'White Catalogue', stale: false };
    render(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <ProjectCard onDuplicate={() => false} onOpen={onOpen} project={{ ...project, documents }}
            waitingInputs={{ jobs: [first, second], looks: [look] }} />
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: PROJECT_CARD_COPY.checks(3) }));
    await user.click(screen.getByRole('menuitem', { name: PROJECT_CARD_COPY.reviewBatch(look.name, 2, 2) }));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(project.id, { kind: 'review', jobId: first.id, section: 'checks' });
  });
});

describe('ProjectCard exported mark', () => {
  const renderMeta = (hubStatus: boolean) => render(
    <CanvasActionsProvider>
      <HostedAccessGate>
        <ProjectCard hubStatus={hubStatus} onDuplicate={() => false} onOpen={() => undefined} project={{ ...project, documents: [photo(0)] }} />
      </HostedAccessGate>
    </CanvasActionsProvider>,
  );
  const reportExported = (kind: 'exported' | 'idle') => act(() => {
    useHubProjectStatusStore.setState({ statuses: { [project.id]: {
      projectId: project.id, projectCreatedAt: project.createdAt, kind, waiting: null, secondaryWaiting: null,
    } } });
  });
  afterEach(() => { act(() => { useHubProjectStatusStore.setState({ statuses: {} }); }); });

  it('ends the meta line with Exported when the hub reports the project exported', () => {
    reportExported('exported');
    const { container } = renderMeta(true);
    const meta = container.querySelector(`[data-project-card-meta="${project.id}"]`)!;
    expect(meta.textContent).toMatch(/ · Edited .+ · Exported$/);
    expect(meta.querySelector('button')).toBeNull();
    expect(meta.className).not.toContain('truncate');
  });

  it('says nothing extra for an idle project, or when the card is not reading hub status', () => {
    reportExported('idle');
    expect(renderMeta(true).container.querySelector(`[data-project-card-meta="${project.id}"]`)!.textContent).not.toContain('Exported');
    cleanup();
    reportExported('exported');
    expect(renderMeta(false).container.querySelector(`[data-project-card-meta="${project.id}"]`)!.textContent).not.toContain('Exported');
  });
});

describe('ProjectCard as a drop target', () => {
  it('asks for photos on an empty project, in words', () => {
    const { container } = renderCard([]);
    const hint = container.querySelector('[data-project-card-empty-drop]');
    expect(hint).not.toBeNull();
    expect(hint?.textContent).toBe(PROJECT_CARD_COPY.dropHere);
    cleanup();
    expect(renderCard([photo(0)]).container.querySelector('[data-project-card-empty-drop]')).toBeNull();
  });

  it('names the project a drag will add to while files hover the card', () => {
    const { container } = render(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <ProjectCard dropActive onDuplicate={() => false} onOpen={() => undefined} project={project} />
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );
    const ring = container.querySelector('[data-project-card-drop-ring]');
    expect(ring?.textContent).toBe(PROJECT_CARD_COPY.dropToAdd(project.name));
    // The ring is a picture of the drop: it never takes the pointer from the card under it.
    expect(ring?.classList.contains('pointer-events-none')).toBe(true);
  });
});
