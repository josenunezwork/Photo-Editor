// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import * as snapshots from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from './projectMethodHandBuilt';
import { PROJECT_METHODS_COPY } from './projectMethodsCopy';
import { proofSheetRingArcs } from './ProjectMethodProofSheetDialog';
import { PROJECT_METHOD_PROOF_SHEET_COPY as COPY } from './projectMethodProofSheetCopy';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';

/** Review's Proof Sheet… is the first item in its footer's More menu; Enter opens More as a keyboard user would. */
async function openFromReviewMore(footer: HTMLElement): Promise<HTMLElement> {
  fireEvent.keyDown(await within(footer).findByRole('button', { name: REVIEW_COPY.moreLabel }), { key: 'Enter' });
  const launch = await screen.findByRole('menuitem', { name: COPY.launch });
  expect(screen.getAllByRole('menuitem')[0]).toBe(launch);
  expect(within(footer).queryByRole('button', { name: COPY.launch })).toBeNull();
  return launch;
}

const mocks = vi.hoisted(() => ({
  items: [] as AutomationJobItem[],
  jobs: [] as AutomationJobRecord[],
  readCandidate: vi.fn(),
  keep: vi.fn(),
  downloadBlob: vi.fn(),
  savedMethods: vi.fn(),
  coverage: vi.fn(),
  estimatePublication: vi.fn(),
}));

vi.mock('@/lib/automation/project/jobs/database', () => ({
  automationJobsDatabase: {
    list: async () => ({ jobs: mocks.jobs }),
    load: async (id: string) => ({ job: mocks.jobs.find((j) => j.id === id) ?? null }),
    listItems: async () => ({ items: mocks.items, corruptCount: 0 }),
    readMethodCandidate: mocks.readCandidate,
  },
}));

vi.mock('@/lib/automation/project/jobs/projectMethodKeep', () => ({
  keepProjectMethodResults: mocks.keep,
  undoProjectMethodResult: vi.fn(),
  reconcileProjectMethodKeep: vi.fn(),
  reconcileProjectMethodUndo: vi.fn(),
}));

vi.mock('./projectMethodKeepHost', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./projectMethodKeepHost')>()),
  projectMethodKeepPorts: () => ({
    publish: vi.fn(),
    undo: vi.fn(),
    readSource: vi.fn(),
    estimatePublication: mocks.estimatePublication,
    estimatePublications: vi.fn(async (projectId: string, entries: readonly { ordinal: number; target: unknown; profile: unknown }[]) =>
      new Map(await Promise.all(entries.map(async entry => [entry.ordinal, await Promise.resolve(mocks.estimatePublication(projectId, entry.target, entry.profile)).catch(() => null)] as const)))),
    checkRekeepSource: vi.fn(async () => null),
    rekeepCardState: vi.fn(() => null),
  }),
  projectMethodRekeepCardState: vi.fn(() => null),
}));

vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: {
    get: () => ({ phase: 'absent' }),
    subscribe: () => () => {},
  },
}));

vi.mock('@/lib/export/encode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/export/encode')>()),
  downloadBlob: mocks.downloadBlob,
}));

vi.mock('./projectMethodFlow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./projectMethodFlow')>()),
  readSavedProjectMethods: mocks.savedMethods,
}));

vi.mock('@/ui/projects/useProjectMethodCoverage', () => ({
  useProjectMethodCoverage: mocks.coverage,
}));

vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }),
}));

const { ProjectMethodReview } = await import('./ProjectMethodReview');
const { ProjectMethodsDialog } = await import('./ProjectMethodsDialog');

function tinyPixels(rgb: readonly [number, number, number]) {
  return { width: 4, height: 4, rgba: new Uint8Array(Array.from({ length: 16 }, () => [...rgb, 255]).flat()) };
}

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(10_000);
  mocks.estimatePublication.mockResolvedValue(40);
  mocks.readCandidate.mockImplementation(async (_jobId: string, ordinal: number) => ({
    id: `c-${ordinal}`,
    jobId: 'job-review',
    ordinal,
    candidate: {
      source: tinyPixels([120, 80, 40]),
      preview: tinyPixels([255, 255, 255]),
      transform: { scale: 1, translateX: 0, translateY: 0 },
    },
    nativePixels: {},
    receipt: { failures: [] },
    payloadDigest: '0'.repeat(64),
  }));
});

afterEach(() => {
  cleanup();
  document.querySelector('footer')?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  mocks.items = [];
  mocks.jobs = [];
  mocks.readCandidate.mockReset();
  mocks.keep.mockReset();
  mocks.downloadBlob.mockReset();
  mocks.savedMethods.mockReset();
  mocks.coverage.mockReset();
  mocks.estimatePublication.mockReset();
  useAutomationJobsStore.setState({ jobs: [] });
});

async function seedReviewRun(photoCount = 8) {
  const version = await handBuiltMethodVersion({
    ...HAND_BUILT_DEFAULTS,
    name: 'Mailbox Square',
    request: 'White square',
    margin: 0.1,
    size: { width: 600, height: 600 },
  });
  const ids = Array.from({ length: photoCount }, (_unused, i) => `photo-${i + 1}`);
  const project: LibraryProject = {
    id: 'catalogue',
    name: 'Catalogue',
    createdAt: 1,
    updatedAt: 1,
    documents: ids.map((id) => ({
      id,
      title: `${id}.jpg`,
      width: 1000,
      height: 1000,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    })),
  };

  mocks.items = ids.map((id, ordinal) => {
    if (ordinal === photoCount - 1) {
      return {
        jobId: 'job-review',
        ordinal,
        attachmentId: `m:${ordinal}`,
        documentRefId: id,
        status: 'skipped',
        startedAt: 1,
        endedAt: 2,
        exportCount: 0,
        skipReason: 'check',
        methodFailureJson: JSON.stringify({ failures: ['more-than-one-product'] }),
      } as AutomationJobItem;
    }
    const isKept = ordinal < 4;
    return {
      jobId: 'job-review',
      ordinal,
      attachmentId: `m:${ordinal}`,
      documentRefId: id,
      status: 'succeeded',
      startedAt: 1,
      endedAt: 2,
      exportCount: 0,
      skipReason: null,
      methodResult: { candidateId: `c-${ordinal}`, payloadDigest: '0'.repeat(64), storageBytes: 1, executionJson: '{}' },
      ...(isKept
        ? {
            methodKeep: {
              operationId: `op-${ordinal}`,
              state: 'kept',
              publication: {
                operationId: `op-${ordinal}`,
                commandId: `cmd-${ordinal}`,
                versionId: `op-${ordinal}`,
                headTileDocumentId: `tile-${id}`,
                priorHeadTileDocumentId: `prior-${id}`,
                documentRevision: 1,
              },
            },
          }
        : {}),
    } as AutomationJobItem;
  });

  const job = {
    id: 'job-review',
    status: 'succeeded',
    lease: null,
    createdAt: 10,
    updatedAt: 11,
    plan: {
      kind: PROJECT_METHOD_JOB_KIND,
      recipeId: version.methodId,
      recipeSnapshot: { name: version.definition.name },
      target: { kind: 'project', projectId: project.id },
      projectMethod: {
        projectCreatedAt: project.createdAt,
        versionJson: JSON.stringify(version),
        targets: ids.map((documentRefId) => ({ documentRefId })),
      },
    },
  } as unknown as AutomationJobRecord;

  mocks.jobs = [job];
  useAutomationJobsStore.setState({ jobs: [job] });
  return { project, version, job };
}

describe('ProjectMethodProofSheetDialog', () => {
  it('opens from Review Results, updates live preview pages across the three choices, and downloads PDF and PNG without mutating the project', async () => {
    const { project } = await seedReviewRun(8);
    const footer = document.createElement('footer');
    document.body.append(footer);
    render(
      <ProjectMethodReview
        actions={{} as CanvasActions}
        footerHost={footer}
        jobId="job-review"
        onDone={vi.fn()}
        project={project}
      />,
    );

    fireEvent.click(await openFromReviewMore(footer));

    const dialog = await screen.findByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    // Default "All" has 7 pairs (2 pages at 6/page) + 1 check page = 3 pages
    await within(dialog).findByText(COPY.summaryPdf(3));
    expect(within(dialog).getByText('Mailbox Square · 8 photos')).toBeTruthy();
    const initialSave = within(dialog).getByRole('button', { name: 'Save 3-Page PDF' });
    const closeBtn = within(dialog).getByRole('button', { name: COPY.close });
    const proofFooter = dialog.querySelector('[data-proof-sheet-footer="true"]') as HTMLElement;
    expect(within(proofFooter).getAllByRole('button')).toEqual([closeBtn, initialSave]);
    expect(document.activeElement).toBe(initialSave);
    const preview = within(dialog).getByRole('img', { name: COPY.previewLabel(1, 3) });
    expect(preview.getAttribute('data-proof-sheet-preview-kind')).toBe('pairs');

    // Navigate to page 3 (the "Need a check" page)
    fireEvent.click(within(dialog).getByRole('button', { name: COPY.nextPage }));
    fireEvent.click(within(dialog).getByRole('button', { name: COPY.nextPage }));
    const checkPreview = await within(dialog).findByRole('img', { name: COPY.previewLabel(3, 3) });
    expect(checkPreview.getAttribute('data-proof-sheet-preview-kind')).toBe('checks');

    // Switch to 12 pairs/page: 7 pairs fit on 1 page + 1 check page = 2 pages
    fireEvent.click(within(dialog).getByRole('radio', { name: COPY.pairsOption(12) }));
    await within(dialog).findByText(COPY.summaryPdf(2));

    // Switch to Kept (4): 1 page, no check page
    fireEvent.click(within(dialog).getByRole('radio', { name: COPY.photosKept(4) }));
    await within(dialog).findByText(COPY.summaryPdf(1));

    // Save PDF
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save 1-Page PDF' }));
    await waitFor(() => expect(mocks.downloadBlob).toHaveBeenCalledTimes(1));
    const [pdfBlob, pdfName] = mocks.downloadBlob.mock.calls[0] as [Blob, string];
    expect(pdfBlob.type).toBe('application/pdf');
    expect(pdfName).toBe('Catalogue - Mailbox Square - proof sheet.pdf');

    // Switch to PNG contact sheet and save
    fireEvent.click(within(dialog).getByRole('radio', { name: COPY.formatPng }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save 4-Photo PNG' }));
    await waitFor(() => expect(mocks.downloadBlob).toHaveBeenCalledTimes(2));
    const [pngBlob, pngName] = mocks.downloadBlob.mock.calls[1] as [Blob, string];
    expect(pngBlob.type).toBe('image/png');
    expect(pngName).toBe('Catalogue - Mailbox Square - proof sheet.png');

    // Project state and Keep ports are untouched
    expect(mocks.keep).not.toHaveBeenCalled();
  });

  it('cancels a multi-page render cleanly without requesting a download', async () => {
    const { project } = await seedReviewRun(14);
    const slowGate: { resolve: (() => void) | null } = { resolve: null };
    mocks.readCandidate.mockImplementation(
      (_jobId: string, ordinal: number) =>
        new Promise((resolve) => {
          const finish = () =>
            resolve({
              id: `c-${ordinal}`,
              jobId: 'job-review',
              ordinal,
              candidate: {
                source: tinyPixels([90, 90, 90]),
                preview: tinyPixels([255, 255, 255]),
                transform: { scale: 1, translateX: 0, translateY: 0 },
              },
              nativePixels: {},
              receipt: { failures: [] },
              payloadDigest: '0'.repeat(64),
            });
          if (ordinal === 6 && !slowGate.resolve) {
            slowGate.resolve = finish;
          } else {
            finish();
          }
        }),
    );

    const footer = document.createElement('footer');
    document.body.append(footer);
    render(
      <ProjectMethodReview
        actions={{} as CanvasActions}
        footerHost={footer}
        jobId="job-review"
        onDone={vi.fn()}
        project={project}
      />,
    );

    fireEvent.click(await openFromReviewMore(footer));
    const dialog = await screen.findByRole('dialog', { name: COPY.title });
    await within(dialog).findByText(COPY.summaryPdf(4));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Save 4-Page PDF' }));
    const cancel = await within(dialog).findByRole('button', { name: COPY.cancel });
    expect(within(dialog).getByRole('status').textContent).toContain('Preparing page');

    fireEvent.click(cancel);
    slowGate.resolve?.();

    await within(dialog).findByText(COPY.cancelled);
    expect(mocks.downloadBlob).not.toHaveBeenCalled();
  });

  it('offers Proof Sheet… in Saved Looks only for looks that have kept or prepared results', async () => {
    const { project, version } = await seedReviewRun(6);
    const { proof } = await sampleTestProof(await sampleTestVersion(), 3);
    const withResults = {
      methodId: version.methodId,
      name: version.definition.name,
      versions: [{ version, proof, stale: false }],
    };
    const withoutResultsVersion = await sampleTestVersion();
    const withoutResults = {
      methodId: withoutResultsVersion.methodId,
      name: 'Unused Look',
      versions: [{ version: withoutResultsVersion, proof, stale: false }],
    };

    mocks.savedMethods.mockResolvedValue({ methods: [withResults, withoutResults] });
    mocks.coverage.mockReturnValue(
      new Map([
        [withResults.methodId, { kept: 4, prepared: 1, total: 6, newPhotoIds: [] }],
        [withoutResults.methodId, { kept: 0, prepared: 0, total: 6, newPhotoIds: ['photo-1'] }],
      ]),
    );

    render(
      <TooltipProvider>
        <ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={[]} />
      </TooltipProvider>,
    );

    await screen.findByText(PROJECT_METHODS_COPY.coverage(4, 6, 1, 0));
    const user = userEvent.setup();
    const withoutRow = document.querySelector(`[data-project-method-saved="${withoutResults.methodId}"]`) as HTMLElement;
    await user.click(within(withoutRow).getByRole('button', { name: PROJECT_METHODS_COPY.reviewMore }));
    expect(screen.queryByRole('menuitem', { name: COPY.launch })).toBeNull();
    await user.keyboard('{Escape}');

    const withRow = document.querySelector(`[data-project-method-saved="${withResults.methodId}"]`) as HTMLElement;
    await user.click(within(withRow).getByRole('button', { name: PROJECT_METHODS_COPY.reviewMore }));
    await user.click(await screen.findByRole('menuitem', { name: COPY.launch }));
    const sheetDialog = await screen.findByRole('dialog', { name: COPY.title });
    await within(sheetDialog).findByText(COPY.summaryPdf(2));
  });
});

describe('ProjectMethodProofSheetDialog results summary', () => {
  async function openSheet(photoCount: number) {
    const { project } = await seedReviewRun(photoCount);
    const footer = document.createElement('footer');
    document.body.append(footer);
    render(
      <ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job-review" onDone={vi.fn()} project={project} />,
    );
    fireEvent.click(await openFromReviewMore(footer));
    return screen.findByRole('dialog', { name: COPY.title });
  }

  it('splits the ring into kept, ready and needs-check arcs that stay inside one turn', () => {
    const arcs = proofSheetRingArcs(4, 3, 1);
    expect(arcs.map((arc) => arc.bucket)).toEqual(['kept', 'ready', 'needs-check']);
    const last = arcs[arcs.length - 1]!;
    expect(last.start + last.length).toBeLessThanOrEqual(100);
    expect(arcs[0]!.length).toBeCloseTo(50 - 1.5);
    expect(proofSheetRingArcs(0, 0, 0)).toEqual([]);
    expect(proofSheetRingArcs(0, 0, 2).map((arc) => arc.bucket)).toEqual(['needs-check']);
  });

  it('shows n/N passed, one arc per bucket and one stamped glyph per photo, with the stamps 30ms apart', async () => {
    const animate = vi.fn(() => ({}) as Animation);
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
    try {
      const dialog = await openSheet(8);
      const results = await waitFor(() => {
        const found = dialog.querySelector('[data-proof-sheet-results="true"]');
        expect(found).not.toBeNull();
        return found as HTMLElement;
      });
      // 4 kept + 3 ready of 8; the last photo needs a check.
      expect(results.querySelector('[data-proof-sheet-ring]')?.getAttribute('data-proof-sheet-ring')).toBe('7/8');
      expect(within(results).getByText('7 of 8 passed')).toBeTruthy();
      expect(results.querySelector('[data-proof-sheet-legend]')?.textContent).toBe(COPY.sheetCounts(4, 3, 1));
      expect([...results.querySelectorAll('[data-proof-sheet-arc]')].map((arc) => arc.getAttribute('data-proof-sheet-arc'))).toEqual(['kept', 'ready', 'needs-check']);
      expect(results.querySelectorAll('[data-proof-sheet-tile="kept"]')).toHaveLength(4);
      expect(results.querySelectorAll('[data-proof-sheet-tile="ready"]')).toHaveLength(3);
      expect(results.querySelectorAll('[data-proof-sheet-glyph="needs-check"]')).toHaveLength(1);
      expect(results.querySelector('[data-proof-sheet-tiles="true"]')?.getAttribute('aria-hidden')).toBe('true');
      await waitFor(() => {
        expect((results.querySelector('[data-proof-sheet-arc="kept"]') as SVGElement).getAttribute('stroke-dasharray')).toMatch(/^4[78]\./);
      });
      const delays = (animate.mock.calls as unknown as [unknown, { delay: number }][]).map(([, options]) => options.delay);
      expect(delays.slice(0, 4)).toEqual([0, 30, 60, 90]);
      expect(delays).toHaveLength(8);
      // Changing the scope does not replay the stamps.
      fireEvent.click(within(dialog).getByRole('radio', { name: COPY.photosKept(4) }));
      expect(animate).toHaveBeenCalledTimes(8);
    } finally {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
    }
  });

  it('keeps everything still under reduced motion: arcs are drawn at once and nothing animates', async () => {
    const animate = vi.fn(() => ({}) as Animation);
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
    try {
      const dialog = await openSheet(8);
      const arc = await waitFor(() => {
        const found = dialog.querySelector('[data-proof-sheet-arc="kept"]');
        expect(found).not.toBeNull();
        return found as SVGElement;
      });
      expect(arc.getAttribute('stroke-dasharray')).toMatch(/^4[78]\./);
      expect(arc.getAttribute('style') ?? '').not.toContain('transition');
      expect(animate).not.toHaveBeenCalled();
    } finally {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
    }
  });
});
