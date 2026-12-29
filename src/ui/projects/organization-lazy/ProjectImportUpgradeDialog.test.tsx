// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { loadProjectDocumentSnapshotHeader } from '@/lib/library/projectDocuments';
import { compareThumbnailsLookDifferent } from '@/lib/library/organization-lazy/projectImportUpgradeVisual';
import { PROJECT_IMPORT_UPGRADE_COPY as UPGRADE_COPY } from '@/lib/library/organization-lazy/projectImportUpgradeCopy';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { dimensionText } from '@/lib/shell/copyFormat';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { rememberProjectDocumentLink, forgetProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { PROJECT_IMPORT_RESULT_COPY } from '@/ui/projects/projectImportResultCopy';
import { ProjectImportResultNotice } from '@/ui/projects/ProjectImportResultNotice';
import { useProjectImportResults, type ProjectImportResults } from '@/ui/projects/useProjectImportResults';

const THUMB_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
const THUMB_B = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPgPAAEDAQAIicLsAAAASUVORK5CYII=';

vi.mock('@/lib/library/projectDocuments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/library/projectDocuments')>();
  return {
    ...actual,
    loadProjectDocumentSnapshotHeader: vi.fn(async () => ({ document: { id: 'doc', width: 1200, height: 1200 } })),
  };
});

vi.mock('@/lib/library/organization-lazy/projectImportUpgradeVisual', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/library/organization-lazy/projectImportUpgradeVisual')>();
  return {
    ...actual,
    compareThumbnailsLookDifferent: vi.fn(async (pairs: readonly { existingId: string }[]) => (
      new Map(pairs.map(pair => [pair.existingId, false]))
    )),
  };
});

function makeDoc(
  id: string,
  title: string,
  width: number,
  height: number,
  thumbnail = THUMB_A,
  extras: Partial<LibraryDocumentRef> = {},
): LibraryDocumentRef {
  return {
    id,
    title,
    width,
    height,
    layerCount: 1,
    thumbnail,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}`, fidelity: 'editable' },
    addedAt: 10,
    revisionAtAdd: 1,
    storageBytes: width * height * 4,
    ...extras,
  };
}

function Harness({ onReady }: { onReady: (workflow: ProjectImportResults) => void }) {
  const workflow = useProjectImportResults();
  onReady(workflow);
  const Body = workflow.review?.Body ?? null;
  const activeReport = workflow.reports.find(report => report.id === workflow.review?.id);
  return (
    <div>
      <ProjectImportResultNotice workflow={workflow} />
      {Body && workflow.review && activeReport ? (
        <Body
          key={`${activeReport.id}-${workflow.review.mode ?? 'result'}`}
          result={activeReport}
          reports={workflow.reports}
          review={workflow.review}
          workflow={workflow}
        />
      ) : null}
    </div>
  );
}

const tickAll = (dialog: HTMLElement) => {
  for (const box of within(dialog).getAllByRole<HTMLInputElement>('checkbox')) if (!box.checked) fireEvent.click(box);
};

describe('ProjectImportUpgradeDialog and notice flow', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.mocked(loadProjectDocumentSnapshotHeader).mockImplementation(async () => ({
      document: { id: 'doc', width: 1200, height: 1200 },
    }) as unknown as Awaited<ReturnType<typeof loadProjectDocumentSnapshotHeader>>);
    vi.mocked(compareThumbnailsLookDifferent).mockImplementation(async pairs => (
      new Map(pairs.map(pair => [pair.existingId, false]))
    ));
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    useEditorStore.setState({ hubOpen: true });
    useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'p1', projects: [] });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('surfaces the 8-match upgrade line, unticks smaller or reshaped files with warnings, replaces ticked pairs, and undoes cleanly', async () => {
    const existing = Array.from({ length: 8 }, (_, index) =>
      makeDoc(`ex-${index}`, `SKU-${61360 + index}GY`, 320, 320, THUMB_A, index === 0 ? { rating: 4, flag: 'pick' } : {}));
    // Add two extra warning pairs when testing confirm dialog: one smaller, one different shape.
    const initialProject: LibraryProject = {
      id: 'p1',
      name: 'Catalogue',
      createdAt: 100,
      updatedAt: 100,
      documents: existing,
    };
    await saveProject(initialProject);
    const storedInitial = (await loadProjectStrict('p1'))!;
    useLibraryStore.setState({ projects: [storedInitial] });

    let latestWorkflow!: ProjectImportResults;
    render(<Harness onReady={workflow => { latestWorkflow = workflow; }} />);

    const ticket = latestWorkflow.capture('p1', 'detail-drop');
    expect(ticket).not.toBeNull();

    const incoming = Array.from({ length: 8 }, (_, index) =>
      makeDoc(`in-${index}`, `SKU-${61360 + index}GY`, 1200, 1200, THUMB_B));
    const afterImport: LibraryProject = {
      ...storedInitial,
      updatedAt: 200,
      documents: [...storedInitial.documents, ...incoming],
    };
    await saveProject(afterImport);
    const storedAfterImport = (await loadProjectStrict('p1'))!;
    useLibraryStore.setState({ projects: [storedAfterImport] });

    const sources = incoming.map(doc => ({ file: new File([new Uint8Array([1])], `${doc.title}.jpg`, { type: 'image/jpeg' }) }));
    latestWorkflow.publish(ticket, {
      kind: 'returned',
      summary: { added: 8, skipped: [], total: 8, stopped: false },
      sources,
      scanLimitReached: false,
      written: incoming.map(doc => ({ id: doc.id, fileName: `${doc.title}.jpg` })),
    });

    await screen.findByText('8 of these match photos already here (larger: 320 px → 1200 px)');
    const openBtn = screen.getByRole('button', { name: 'Replace 8 with the New Files…' });
    expect(screen.getByRole('button', { name: UPGRADE_COPY.keepSeparate })).toBeTruthy();

    fireEvent.click(openBtn);
    const dialog = await screen.findByRole('dialog', { name: UPGRADE_COPY.dialogTitle });
    expect(within(dialog).getByText(UPGRADE_COPY.dialogDescription)).toBeTruthy();
    expect(dialog.textContent).toContain('You can undo this.');
    expect(within(dialog).getAllByText(dimensionText(320, 320))).toHaveLength(8);
    expect(within(dialog).getAllByText(dimensionText(1200, 1200))).toHaveLength(8);

    const checkboxes = within(dialog).getAllByRole<HTMLInputElement>('checkbox');
    expect(checkboxes).toHaveLength(8);
    // Nothing is ticked for the person; one press ticks those that look alike.
    expect(checkboxes.every(box => !box.checked)).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: UPGRADE_COPY.selectLookAlikes(8) }));
    expect(checkboxes.every(box => box.checked)).toBe(true);
    // Untick the last pair so only 7 are replaced and 1 stays separate.
    const lastPairCheck = within(dialog).getByRole<HTMLInputElement>('checkbox', {
      name: UPGRADE_COPY.pairCheckboxLabel('SKU-61367GY', 320, 320, 1200, 1200),
    });
    expect(lastPairCheck).toBe(checkboxes[7]);
    fireEvent.click(lastPairCheck);
    expect(lastPairCheck.checked).toBe(false);

    const confirmBtn = within(dialog).getByRole('button', { name: UPGRADE_COPY.confirmReplace(7) });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: UPGRADE_COPY.dialogTitle })).toBeNull();
    });

    const upgradedProject = (await loadProjectStrict('p1'))!;
    // 8 originals + 1 unticked incoming duplicate remain = 9 tiles.
    expect(upgradedProject.documents).toHaveLength(9);
    expect(upgradedProject.documents[0]).toMatchObject({
      id: 'ex-0',
      width: 1200,
      height: 1200,
      rating: 4,
      flag: 'pick',
    });
    expect(upgradedProject.documents[0]!.versions).toHaveLength(1);
    expect(upgradedProject.documents[7]).toMatchObject({ id: 'ex-7', width: 320, height: 320 });
    expect(upgradedProject.documents[8]).toMatchObject({ id: 'in-7', width: 1200, height: 1200 });

    const undoBtn = await screen.findByRole('button', { name: UPGRADE_COPY.undoAction });
    expect(screen.getByText('Undo is available until you leave this page')).toBeTruthy();
    expect(screen.getByText(/Replaced 7 photos with larger originals\. Every replaced photo keeps its earlier file in Versions\./u)).toBeTruthy();
    const bannerAfterReplace = document.querySelector('[data-project-import-results]')?.textContent ?? '';
    expect(bannerAfterReplace).not.toContain('Added 8 photos');
    fireEvent.click(undoBtn);

    await waitFor(async () => {
      const restored = (await loadProjectStrict('p1'))!;
      expect(restored.documents).toHaveLength(16);
      expect(restored.documents[0]).toMatchObject({ id: 'ex-0', width: 320, height: 320, rating: 4, flag: 'pick' });
      expect(restored.documents[0]!.versions).toBeUndefined();
    });
    const undoneNode = await screen.findByText(UPGRADE_COPY.undoneSummary(7, [], true));
    expect(undoneNode.textContent).not.toMatch(/\btiles?\b/iu);
    expect(undoneNode.textContent).toContain('separate photos');
  });

  it('unticks smaller, reshaped, and copy-marker incoming files by default and shows plain-word notes', async () => {
    const existing = [
      makeDoc('ex-small', 'MAIL-101', 1000, 1000, THUMB_A),
      makeDoc('ex-shape', 'MAIL-102', 320, 320, THUMB_A),
      makeDoc('ex-copy', 'MAIL-103', 320, 320, THUMB_A),
      makeDoc('ex-exact', 'MAIL-104', 320, 320, THUMB_A),
    ];
    await saveProject({ id: 'p1', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: existing });
    const initial = (await loadProjectStrict('p1'))!;
    useLibraryStore.setState({ projects: [initial] });

    let latestWorkflow!: ProjectImportResults;
    render(<Harness onReady={workflow => { latestWorkflow = workflow; }} />);
    const ticket = latestWorkflow.capture('p1', 'files');

    const incoming = [
      makeDoc('in-small', 'MAIL-101', 320, 320, THUMB_B),
      makeDoc('in-shape', 'MAIL-102', 1200, 800, THUMB_B),
      makeDoc('in-copy', 'MAIL-103 (1)', 1200, 1200, THUMB_B),
      makeDoc('in-exact', 'MAIL-104', 1200, 1200, THUMB_B),
    ];
    await saveProject({ ...initial, updatedAt: 2, documents: [...initial.documents, ...incoming] });
    useLibraryStore.setState({ projects: [(await loadProjectStrict('p1'))!] });

    latestWorkflow.publish(ticket, {
      kind: 'returned',
      summary: { added: 4, skipped: [], total: 4, stopped: false },
      sources: incoming.map(doc => ({ file: new File([new Uint8Array([1])], `${doc.title}.jpg`, { type: 'image/jpeg' }) })),
      scanLimitReached: false,
      written: incoming.map(doc => ({ id: doc.id, fileName: `${doc.title}.jpg` })),
    });

    const openBtn = await screen.findByRole('button', { name: 'Replace 4 with the New Files…' });
    fireEvent.click(openBtn);

    const dialog = await screen.findByRole('dialog', { name: UPGRADE_COPY.dialogTitle });
    const checkboxes = within(dialog).getAllByRole<HTMLInputElement>('checkbox');
    expect(checkboxes).toHaveLength(4);
    expect(checkboxes.map(box => box.checked)).toEqual([false, false, false, false]);
    fireEvent.click(within(dialog).getByRole('button', { name: UPGRADE_COPY.selectLookAlikes(1) }));
    expect(checkboxes.map(box => box.checked)).toEqual([false, false, false, true]);
    expect(within(dialog).getByText(UPGRADE_COPY.pairWarning('smaller'))).toBeTruthy();
    expect(within(dialog).getByText(UPGRADE_COPY.pairWarning('different-shape'))).toBeTruthy();
    expect(within(dialog).getByText('Named as a copy: check it is the same photo')).toBeTruthy();
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: UPGRADE_COPY.confirmReplace(1) }).disabled).toBe(false);
  });

  it('stops cleanly after the current photo when the confirm dialog is closed mid-run and still shows the result with Undo', async () => {
    const existing = [
      makeDoc('ex-a', 'SKU-A10', 320, 320, THUMB_A),
      makeDoc('ex-b', 'SKU-B20', 320, 320, THUMB_A),
      makeDoc('ex-c', 'SKU-C30', 320, 320, THUMB_A),
    ];
    await saveProject({ id: 'p1', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: existing });
    const initial = (await loadProjectStrict('p1'))!;
    useLibraryStore.setState({ projects: [initial] });

    let latestWorkflow!: ProjectImportResults;
    render(<Harness onReady={workflow => { latestWorkflow = workflow; }} />);
    const ticket = latestWorkflow.capture('p1', 'detail-drop');

    const incoming = [
      makeDoc('in-a', 'SKU-A10', 1200, 1200, THUMB_B),
      makeDoc('in-b', 'SKU-B20', 1200, 1200, THUMB_B),
      makeDoc('in-c', 'SKU-C30', 1200, 1200, THUMB_B),
    ];
    await saveProject({ ...initial, updatedAt: 2, documents: [...initial.documents, ...incoming] });
    useLibraryStore.setState({ projects: [(await loadProjectStrict('p1'))!] });

    let releaseFirstPhoto!: () => void;
    const firstPhotoGate = new Promise<void>(resolve => { releaseFirstPhoto = resolve; });
    let notifyFirstPhotoStarted!: () => void;
    const firstPhotoStarted = new Promise<void>(resolve => { notifyFirstPhotoStarted = resolve; });

    vi.mocked(loadProjectDocumentSnapshotHeader).mockImplementation(async (tileId: string) => {
      if (tileId === 'tile-ex-a') {
        notifyFirstPhotoStarted();
        await firstPhotoGate;
      }
      return { document: { id: tileId, width: 1200, height: 1200 } } as unknown as Awaited<ReturnType<typeof loadProjectDocumentSnapshotHeader>>;
    });

    latestWorkflow.publish(ticket, {
      kind: 'returned',
      summary: { added: 3, skipped: [], total: 3, stopped: false },
      sources: incoming.map(doc => ({ file: new File([new Uint8Array([1])], `${doc.title}.jpg`, { type: 'image/jpeg' }) })),
      scanLimitReached: false,
      written: incoming.map(doc => ({ id: doc.id, fileName: `${doc.title}.jpg` })),
    });

    const openBtn = await screen.findByRole('button', { name: 'Replace 3 with the New Files…' });
    fireEvent.click(openBtn);
    const dialog = await screen.findByRole('dialog', { name: UPGRADE_COPY.dialogTitle });
    tickAll(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: UPGRADE_COPY.confirmReplace(3) }));

    await firstPhotoStarted;
    // While replacing, every kit Checkbox is disabled and marks its label disabled.
    const replacingBoxes = within(dialog).getAllByRole<HTMLInputElement>('checkbox');
    expect(replacingBoxes).toHaveLength(3);
    expect(replacingBoxes.every(box => box.disabled)).toBe(true);
    expect(replacingBoxes.every(box => box.closest('label')?.hasAttribute('data-disabled'))).toBe(true);
    // Close the confirm dialog mid-run via Escape while photo 1 is still finishing.
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: UPGRADE_COPY.dialogTitle })).toBeNull();
    });

    // Let photo 1 finish; photos 2 and 3 must not run, and the stopped result + Undo must appear.
    releaseFirstPhoto();
    const undoBtn = await screen.findByRole('button', { name: UPGRADE_COPY.undoAction });
    expect(screen.getByText('Undo is available until you leave this page')).toBeTruthy();
    expect(screen.getByText(
      'Stopped · Replaced 1 photo with a larger original. Every replaced photo keeps its earlier file in Versions.',
    )).toBeTruthy();

    const afterStopped = (await loadProjectStrict('p1'))!;
    expect(afterStopped.documents.map(doc => doc.id)).toEqual(['ex-a', 'ex-b', 'ex-c', 'in-b', 'in-c']);
    expect(afterStopped.documents[0]!.width).toBe(1200);
    expect(afterStopped.documents[1]!.width).toBe(320);

    fireEvent.click(undoBtn);
    await waitFor(async () => {
      const afterUndo = (await loadProjectStrict('p1'))!;
      expect(afterUndo.documents.map(doc => doc.id)).toEqual(['ex-a', 'ex-b', 'ex-c', 'in-a', 'in-b', 'in-c']);
      expect(afterUndo.documents[0]!.width).toBe(320);
    });
  });

  it('marks a visually different picture unticked with "Looks like a different picture" and still lets the person tick and replace it', async () => {
    const existing = [makeDoc('ex-diff', '64-18-23364BLU_f', 320, 320, THUMB_A)];
    const incoming = [makeDoc('in-diff', '64-18-23364BLU_f', 1000, 1000, THUMB_B)];
    await saveProject({ id: 'p1', name: 'Lockers', createdAt: 1, updatedAt: 1, documents: [...existing, ...incoming] });
    useLibraryStore.setState({ projects: [(await loadProjectStrict('p1'))!] });

    const { ProjectImportUpgradeDialog } = await import('./ProjectImportUpgradeDialog');
    const startUpgrade = vi.fn();
    const close = vi.fn();
    const review = {
      id: 1,
      mode: 'upgrade' as const,
      projectId: 'p1',
      opener: new WeakRef(document.createElement('button')),
      fallback: null,
      phase: 'ready' as const,
      Body: null,
    };
    render(
      <ProjectImportUpgradeDialog
        result={{
          id: 1,
          projectId: 'p1',
          projectCreatedAt: 1,
          projectName: { text: 'Lockers', truncated: false },
          route: 'detail-drop',
          kind: 'returned',
          stopped: false,
          resolvedTotal: 1,
          reportedAdded: 1,
          skipped: 0,
          unattempted: 0,
          rows: [],
          omittedSkipped: 0,
          omittedUnattempted: 0,
          truncatedFields: 0,
          scanLimitReached: false,
          failure: null,
          upgrade: {
            phase: 'available',
            noticeText: '1 of these matches a photo already here (larger: 320 px → 1000 px)',
            actionLabel: 'Replace 1 with the New File…',
            pairs: [{
              stem: '64-18-23364blu_f',
              existingId: 'ex-diff',
              incomingId: 'in-diff',
              title: '64-18-23364BLU_f',
              incomingFileName: '64-18-23364BLU_f.jpg',
              existingWidth: 320,
              existingHeight: 320,
              incomingWidth: 1000,
              incomingHeight: 1000,
              existingHead: { tileDocumentId: 'tile-ex-diff', revisionAtAdd: 1 },
              incomingHead: { tileDocumentId: 'tile-in-diff', revisionAtAdd: 1 },
              sizeChange: 'larger',
              matchedAsCopy: false,
              looksDifferent: true,
              comparisonUnavailable: false,
              hasEdits: false,
              warning: null,
              isLookAlike: false,
            }],
          },
        }}
        review={review}
        workflow={{ close, dismiss: vi.fn(), restoreFocus: vi.fn(), startUpgrade }}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: UPGRADE_COPY.dialogTitle });
    expect(within(dialog).getByText('Looks like a different picture')).toBeTruthy();
    const checkbox = within(dialog).getByRole<HTMLInputElement>('checkbox', {
      name: UPGRADE_COPY.pairCheckboxLabel('64-18-23364BLU_f', 320, 320, 1000, 1000),
    });
    expect(checkbox.checked).toBe(false);
    expect(checkbox.disabled).toBe(false);

    const confirmBtn = within(dialog).getByRole<HTMLButtonElement>('button', { name: UPGRADE_COPY.confirmReplace(0) });
    expect(confirmBtn.disabled).toBe(true);

    // Person may tick it (including by clicking the card row inside the kit Checkbox label) and proceed.
    fireEvent.click(within(dialog).getByText('64-18-23364BLU_f'));
    expect(checkbox.checked).toBe(true);
    const enabledConfirm = within(dialog).getByRole<HTMLButtonElement>('button', { name: UPGRADE_COPY.confirmReplace(1) });
    expect(enabledConfirm.disabled).toBe(false);
    fireEvent.click(enabledConfirm);
    expect(startUpgrade).toHaveBeenCalledTimes(1);
  });

  it('names kept edits on the row and shows the count of selected edited photos beside the Replace button', async () => {
    const existing = [
      makeDoc('ex-edited', '01-61362GY-A_f1', 320, 320, THUMB_A, {
        revisionAtAdd: 2,
        versions: [{ id: 'v0', tileDocumentId: 'tile-orig', savedAt: 1, estimatedBytes: 100, revisionAtSave: 1 }],
      }),
      makeDoc('ex-clean', '02-62362TN-A_f', 320, 320, THUMB_A),
    ];
    await saveProject({ id: 'p1', name: 'Lockers', createdAt: 1, updatedAt: 1, documents: existing });
    const initial = (await loadProjectStrict('p1'))!;
    useLibraryStore.setState({ projects: [initial] });

    let latestWorkflow!: ProjectImportResults;
    render(<Harness onReady={workflow => { latestWorkflow = workflow; }} />);
    const ticket = latestWorkflow.capture('p1', 'detail-drop');

    const incoming = [
      makeDoc('in-edited', '01-61362GY-A_f1', 1000, 1000, THUMB_B),
      makeDoc('in-clean', '02-62362TN-A_f', 1000, 1000, THUMB_B),
    ];
    await saveProject({ ...initial, updatedAt: 2, documents: [...initial.documents, ...incoming] });
    useLibraryStore.setState({ projects: [(await loadProjectStrict('p1'))!] });

    latestWorkflow.publish(ticket, {
      kind: 'returned',
      summary: { added: 2, skipped: [], total: 2, stopped: false },
      sources: incoming.map(doc => ({ file: new File([new Uint8Array([1])], `${doc.title}.jpg`, { type: 'image/jpeg' }) })),
      scanLimitReached: false,
      written: incoming.map(doc => ({ id: doc.id, fileName: `${doc.title}.jpg` })),
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Replace 2 with the New Files…' }));
    const dialog = await screen.findByRole('dialog', { name: UPGRADE_COPY.dialogTitle });

    const editedRow = dialog.querySelector('[data-import-upgrade-pair="ex-edited"]')!;
    const cleanRow = dialog.querySelector('[data-import-upgrade-pair="ex-clean"]')!;
    expect(within(editedRow as HTMLElement).getByText('Has edits. They stay in Versions; the new photo starts without them.')).toBeTruthy();
    expect(within(cleanRow as HTMLElement).queryByText('Has edits. They stay in Versions; the new photo starts without them.')).toBeNull();

    // Footer shows count beside the Replace button and updates when unticked.
    tickAll(dialog);
    expect(within(dialog).getByText('1 photo has edits')).toBeTruthy();
    const editedCheckbox = within(editedRow as HTMLElement).getByRole<HTMLInputElement>('checkbox');
    fireEvent.click(editedCheckbox);
    expect(within(dialog).queryByText('1 photo has edits')).toBeNull();
  });

  it('offers Try Again on an open-tab refusal once the photo tab is closed, even after leaving and returning to the Hub', async () => {
    const existing = [makeDoc('ex-open', '01-61362GY-A_f1', 320, 320, THUMB_A, { revisionAtAdd: 2 })];
    await saveProject({ id: 'p1', name: 'Lockers', createdAt: 1, updatedAt: 1, documents: existing });
    const initial = (await loadProjectStrict('p1'))!;
    useLibraryStore.setState({ projects: [initial] });

    // Simulate the photo open in an editor tab.
    const openDocId = 'editor-doc-open-1';
    useEditorStore.setState({ document: { id: openDocId } as never });
    rememberProjectDocumentLink(openDocId, {
      projectId: 'p1',
      projectCreatedAt: 1,
      projectName: 'Lockers',
      refId: 'ex-open',
      head: { tileDocumentId: 'tile-ex-open', revisionAtAdd: 2 },
    });
    useDocumentTabsStore.setState({
      tabs: [{ id: 'tab-1', title: '01-61362GY-A_f1', dirty: false, createdAt: 1, order: 0, kind: 'document', session: { document: { id: openDocId } } } as never],
      activeTabId: 'tab-1',
    });

    try {
      let latestWorkflow!: ProjectImportResults;
      const view = render(<Harness onReady={workflow => { latestWorkflow = workflow; }} />);
      const ticket = latestWorkflow.capture('p1', 'detail-drop');

      const incoming = [makeDoc('in-open', '01-61362GY-A_f1', 1000, 1000, THUMB_B)];
      await saveProject({ ...initial, updatedAt: 2, documents: [...initial.documents, ...incoming] });
      useLibraryStore.setState({ projects: [(await loadProjectStrict('p1'))!] });

      latestWorkflow.publish(ticket, {
        kind: 'returned',
        summary: { added: 1, skipped: [], total: 1, stopped: false },
        sources: [{ file: new File([new Uint8Array([1])], '01-61362GY-A_f1.jpg', { type: 'image/jpeg' }) }],
        scanLimitReached: false,
        written: [{ id: 'in-open', fileName: '01-61362GY-A_f1.jpg' }],
      });

      fireEvent.click(await screen.findByRole('button', { name: 'Replace 1 with the New File…' }));
      const dialog = await screen.findByRole('dialog', { name: UPGRADE_COPY.dialogTitle });
      tickAll(dialog);
      fireEvent.click(within(dialog).getByRole('button', { name: UPGRADE_COPY.confirmReplace(1) }));

      const tryAgainWhileOpen = await screen.findByRole<HTMLButtonElement>('button', { name: 'Try Again' });
      expect(tryAgainWhileOpen.disabled).toBe(true);
      const noticeText = document.querySelector('[data-project-import-results]')?.textContent ?? '';
      expect(noticeText).not.toContain('.).');

      // Leave the Hub to close the open tab, then return (remounting the Hub hook).
      view.unmount();
      useEditorStore.setState({ hubOpen: false, document: null });
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
      forgetProjectDocumentLink(openDocId);
      useEditorStore.setState({ hubOpen: true });

      render(<Harness onReady={workflow => { latestWorkflow = workflow; }} />);
      const tryAgainReady = await screen.findByRole<HTMLButtonElement>('button', { name: 'Try Again' });
      await waitFor(() => expect(tryAgainReady.disabled).toBe(false));
      fireEvent.click(tryAgainReady);

      expect(await screen.findByText(/Replaced 1 photo with a larger original\./u)).toBeTruthy();
      expect(await screen.findByRole('button', { name: UPGRADE_COPY.undoAction })).toBeTruthy();
      const updated = (await loadProjectStrict('p1'))!;
      expect(updated.documents).toHaveLength(1);
      expect(updated.documents[0]!.width).toBe(1000);
    } finally {
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
      useEditorStore.setState({ document: null });
      forgetProjectDocumentLink(openDocId);
    }
  });

  it('lists pairs unticked with Couldn’t compare these pictures and offers no press for all when picture comparison fails', async () => {
    const existing = [
      makeDoc('ex-uncompared', 'SKU-UNCOMP-1', 320, 320, THUMB_A),
      makeDoc('ex-no-thumb', 'SKU-UNCOMP-2', 320, 320, null as unknown as string),
    ];
    const incoming = [
      makeDoc('in-uncompared', 'SKU-UNCOMP-1', 1000, 1000, THUMB_B),
      makeDoc('in-no-thumb', 'SKU-UNCOMP-2', 1000, 1000, THUMB_B),
    ];
    await saveProject({ id: 'p1', name: 'Lockers', createdAt: 1, updatedAt: 1, documents: [...existing, ...incoming] });
    useLibraryStore.setState({ projects: [(await loadProjectStrict('p1'))!] });

    // Simulate a browser whose createImageBitmap rejects (corrupt/unreadable thumbnail decode)
    // using the real visual comparator.
    const realVisual = await vi.importActual<typeof import('@/lib/library/organization-lazy/projectImportUpgradeVisual')>(
      '@/lib/library/organization-lazy/projectImportUpgradeVisual',
    );
    vi.mocked(compareThumbnailsLookDifferent).mockImplementation(realVisual.compareThumbnailsLookDifferent);
    vi.stubGlobal('createImageBitmap', vi.fn(async () => {
      throw new DOMException('Decode failed', 'EncodingError');
    }));

    const { detectImportUpgradeState } = await import('./projectImportUpgradeFlow');
    const upgradeState = await detectImportUpgradeState({
      documents: (await loadProjectStrict('p1'))!.documents,
      priorDocumentIds: new Set(['ex-uncompared', 'ex-no-thumb']),
      written: incoming.map(doc => ({ id: doc.id, fileName: `${doc.title}.jpg` })),
      signal: new AbortController().signal,
    });
    expect(upgradeState?.phase).toBe('available');
    if (upgradeState?.phase !== 'available') return;
    expect(upgradeState.pairs.every(pair => !pair.isLookAlike && pair.comparisonUnavailable)).toBe(true);

    const { ProjectImportUpgradeDialog } = await import('./ProjectImportUpgradeDialog');
    const review = {
      id: 2,
      mode: 'upgrade' as const,
      projectId: 'p1',
      opener: new WeakRef(document.createElement('button')),
      fallback: null,
      phase: 'ready' as const,
      Body: null,
    };
    render(
      <ProjectImportUpgradeDialog
        result={{
          id: 2,
          projectId: 'p1',
          projectCreatedAt: 1,
          projectName: { text: 'Lockers', truncated: false },
          route: 'detail-drop',
          kind: 'returned',
          stopped: false,
          resolvedTotal: 2,
          reportedAdded: 2,
          skipped: 0,
          unattempted: 0,
          rows: [],
          omittedSkipped: 0,
          omittedUnattempted: 0,
          truncatedFields: 0,
          scanLimitReached: false,
          failure: null,
          upgrade: upgradeState,
        }}
        review={review}
        workflow={{ close: vi.fn(), dismiss: vi.fn(), restoreFocus: vi.fn(), startUpgrade: vi.fn() }}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: UPGRADE_COPY.dialogTitle });
    const checkboxes = within(dialog).getAllByRole<HTMLInputElement>('checkbox');
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes.every(box => !box.checked)).toBe(true);
    expect(within(dialog).getAllByText(UPGRADE_COPY.uncomparedPictureNote)).toHaveLength(2);
    expect(UPGRADE_COPY.uncomparedPictureNote).toBe('Couldn’t compare these pictures');

    expect(dialog.querySelector('[data-import-upgrade-select-alike]')).toBeNull();
  });

  it('derives retrying from a live operation so leaving the Hub mid-retry never leaves Try Again permanently disabled on return', async () => {
    const existing = [makeDoc('ex-mid', '01-61362GY-A_f1', 320, 320, THUMB_A, { revisionAtAdd: 2 })];
    await saveProject({ id: 'p1', name: 'Lockers', createdAt: 1, updatedAt: 1, documents: existing });
    const initial = (await loadProjectStrict('p1'))!;
    useLibraryStore.setState({ projects: [initial] });

    const openDocId = 'editor-doc-mid-retry';
    useEditorStore.setState({ document: { id: openDocId } as never });
    rememberProjectDocumentLink(openDocId, {
      projectId: 'p1',
      projectCreatedAt: 1,
      projectName: 'Lockers',
      refId: 'ex-mid',
      head: { tileDocumentId: 'tile-ex-mid', revisionAtAdd: 2 },
    });
    useDocumentTabsStore.setState({
      tabs: [{ id: 'tab-mid', title: '01-61362GY-A_f1', dirty: false, createdAt: 1, order: 0, kind: 'document', session: { document: { id: openDocId } } } as never],
      activeTabId: 'tab-mid',
    });

    try {
      let latestWorkflow!: ProjectImportResults;
      const view1 = render(<Harness onReady={workflow => { latestWorkflow = workflow; }} />);
      const ticket = latestWorkflow.capture('p1', 'detail-drop');

      const incoming = [makeDoc('in-mid', '01-61362GY-A_f1', 1000, 1000, THUMB_B)];
      await saveProject({ ...initial, updatedAt: 2, documents: [...initial.documents, ...incoming] });
      useLibraryStore.setState({ projects: [(await loadProjectStrict('p1'))!] });

      latestWorkflow.publish(ticket, {
        kind: 'returned',
        summary: { added: 1, skipped: [], total: 1, stopped: false },
        sources: [{ file: new File([new Uint8Array([1])], '01-61362GY-A_f1.jpg', { type: 'image/jpeg' }) }],
        scanLimitReached: false,
        written: [{ id: 'in-mid', fileName: '01-61362GY-A_f1.jpg' }],
      });

      fireEvent.click(await screen.findByRole('button', { name: 'Replace 1 with the New File…' }));
      const dialog = await screen.findByRole('dialog', { name: UPGRADE_COPY.dialogTitle });
      tickAll(dialog);
      fireEvent.click(within(dialog).getByRole('button', { name: UPGRADE_COPY.confirmReplace(1) }));

      await screen.findByRole('button', { name: UPGRADE_COPY.tryAgainAction });

      // Close the photo tab so Try Again becomes enabled.
      useEditorStore.setState({ document: null });
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
      forgetProjectDocumentLink(openDocId);

      // Pause the retry before its first snapshot read resolves, then leave the Hub mid-retry.
      // Because the signal aborts on unmount, nothing replaces and Try Again must return enabled.
      const tryAgainBtn = await screen.findByRole<HTMLButtonElement>('button', { name: UPGRADE_COPY.tryAgainAction });
      await waitFor(() => expect(tryAgainBtn.disabled).toBe(false));
      fireEvent.click(tryAgainBtn);
      // Immediately leave the Hub before the first project read resolves (exact reviewer repro).
      view1.unmount();
      useEditorStore.setState({ hubOpen: false });
      await new Promise(resolve => setTimeout(resolve, 40));

      // Both photos are still separate because the retry aborted before running.
      expect((await loadProjectStrict('p1'))!.documents).toHaveLength(2);

      // Return to the Hub: Try Again MUST be enabled (not stuck on disabled "Trying Again…") and work when clicked.
      useEditorStore.setState({ hubOpen: true });
      render(<Harness onReady={workflow => { latestWorkflow = workflow; }} />);
      const returnedBtn = await screen.findByRole<HTMLButtonElement>('button', { name: UPGRADE_COPY.tryAgainAction });
      expect(returnedBtn.disabled).toBe(false);
      fireEvent.click(returnedBtn);
      expect(await screen.findByText(/Replaced 1 photo with a larger original\./u)).toBeTruthy();
      expect((await loadProjectStrict('p1'))!.documents).toHaveLength(1);
    } finally {
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
      useEditorStore.setState({ document: null });
      forgetProjectDocumentLink(openDocId);
    }
  });

  it('explains an open photo truthfully on partial Undo and keeps Undo Replace available for what remains', async () => {
    const existing = [
      makeDoc('ex-u1', 'SKU-U1', 320, 320, THUMB_A),
      makeDoc('ex-u2', 'SKU-U2', 320, 320, THUMB_A),
    ];
    await saveProject({ id: 'p1', name: 'Lockers', createdAt: 1, updatedAt: 1, documents: existing });
    const initial = (await loadProjectStrict('p1'))!;
    useLibraryStore.setState({ projects: [initial] });

    const openDocId = 'editor-doc-partial-undo';
    try {
      let latestWorkflow!: ProjectImportResults;
      render(<Harness onReady={workflow => { latestWorkflow = workflow; }} />);
      const ticket = latestWorkflow.capture('p1', 'detail-drop');

      const incoming = [
        makeDoc('in-u1', 'SKU-U1', 1000, 1000, THUMB_B),
        makeDoc('in-u2', 'SKU-U2', 1000, 1000, THUMB_B),
      ];
      await saveProject({ ...initial, updatedAt: 2, documents: [...initial.documents, ...incoming] });
      useLibraryStore.setState({ projects: [(await loadProjectStrict('p1'))!] });

      latestWorkflow.publish(ticket, {
        kind: 'returned',
        summary: { added: 2, skipped: [], total: 2, stopped: false },
        sources: incoming.map(doc => ({ file: new File([new Uint8Array([1])], `${doc.title}.jpg`, { type: 'image/jpeg' }) })),
        scanLimitReached: false,
        written: incoming.map(doc => ({ id: doc.id, fileName: `${doc.title}.jpg` })),
      });

      fireEvent.click(await screen.findByRole('button', { name: 'Replace 2 with the New Files…' }));
      const dialog = await screen.findByRole('dialog', { name: UPGRADE_COPY.dialogTitle });
      tickAll(dialog);
      fireEvent.click(within(dialog).getByRole('button', { name: UPGRADE_COPY.confirmReplace(2) }));

      const undoBtn = await screen.findByRole('button', { name: UPGRADE_COPY.undoAction });

      // Open SKU-U2 unchanged in an editor tab before clicking Undo Replace.
      useEditorStore.setState({ document: { id: openDocId } as never });
      rememberProjectDocumentLink(openDocId, {
        projectId: 'p1',
        projectCreatedAt: 1,
        projectName: 'Lockers',
        refId: 'ex-u2',
        head: { tileDocumentId: 'tile-in-u2', revisionAtAdd: 1 },
      });
      useDocumentTabsStore.setState({
        tabs: [{ id: 'tab-u2', title: 'SKU-U2', dirty: false, createdAt: 1, order: 0, kind: 'document', session: { document: { id: openDocId } } } as never],
        activeTabId: 'tab-u2',
      });

      fireEvent.click(undoBtn);

      await waitFor(() => {
        const text = document.querySelector('[data-project-import-upgrade]')?.textContent ?? '';
        expect(text).toContain('the earlier photo is back');
        expect(text).toContain('open in the editor');
        expect(text).toContain('SKU-U2');
        expect(text).not.toContain('changed after the replace');
      });

      // Undo Replace MUST remain available for SKU-U2.
      const remainingUndoBtn = screen.getByRole<HTMLButtonElement>('button', { name: UPGRADE_COPY.undoAction });
      expect(remainingUndoBtn.disabled).toBe(false);

      // Close SKU-U2's tab and click Undo Replace again to finish restoring both photos.
      useEditorStore.setState({ document: null });
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
      forgetProjectDocumentLink(openDocId);

      fireEvent.click(remainingUndoBtn);
      await waitFor(async () => {
        const restored = (await loadProjectStrict('p1'))!;
        expect(restored.documents).toHaveLength(4);
        expect(restored.documents.find(doc => doc.id === 'ex-u1')?.width).toBe(320);
        expect(restored.documents.find(doc => doc.id === 'ex-u2')?.width).toBe(320);
      });
      expect(screen.queryByRole('button', { name: UPGRADE_COPY.undoAction })).toBeNull();
    } finally {
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
      useEditorStore.setState({ document: null });
      forgetProjectDocumentLink(openDocId);
    }
  });

  it('retains a settled retry result and its Undo Replace across Hub leave/return until undone or dismissed', async () => {
    const existing = [makeDoc('ex-retry-settle', '01-61362GY-A_f1', 320, 320, THUMB_A, { revisionAtAdd: 2 })];
    await saveProject({ id: 'p-settle', name: 'Lockers', createdAt: 10, updatedAt: 10, documents: existing });
    const initial = (await loadProjectStrict('p-settle'))!;
    useLibraryStore.setState({ hubProjectId: 'p-settle', projects: [initial] });

    const openDocId = 'editor-doc-retry-settle';
    useEditorStore.setState({ document: { id: openDocId } as never });
    rememberProjectDocumentLink(openDocId, {
      projectId: 'p-settle',
      projectCreatedAt: 10,
      projectName: 'Lockers',
      refId: 'ex-retry-settle',
      head: { tileDocumentId: 'tile-ex-retry-settle', revisionAtAdd: 2 },
    });
    useDocumentTabsStore.setState({
      tabs: [{ id: 'tab-settle', title: '01-61362GY-A_f1', dirty: false, createdAt: 1, order: 0, kind: 'document', session: { document: { id: openDocId } } } as never],
      activeTabId: 'tab-settle',
    });

    try {
      let latestWorkflow!: ProjectImportResults;
      const view1 = render(<Harness onReady={workflow => { latestWorkflow = workflow; }} />);
      const ticket = latestWorkflow.capture('p-settle', 'detail-drop');

      const incoming = [makeDoc('in-retry-settle', '01-61362GY-A_f1', 1000, 1000, THUMB_B)];
      await saveProject({ ...initial, updatedAt: 20, documents: [...initial.documents, ...incoming] });
      useLibraryStore.setState({ projects: [(await loadProjectStrict('p-settle'))!] });

      latestWorkflow.publish(ticket, {
        kind: 'returned',
        summary: { added: 1, skipped: [], total: 1, stopped: false },
        sources: [{ file: new File([new Uint8Array([1])], '01-61362GY-A_f1.jpg', { type: 'image/jpeg' }) }],
        scanLimitReached: false,
        written: [{ id: 'in-retry-settle', fileName: '01-61362GY-A_f1.jpg' }],
      });

      fireEvent.click(await screen.findByRole('button', { name: 'Replace 1 with the New File…' }));
      const dialog = await screen.findByRole('dialog', { name: UPGRADE_COPY.dialogTitle });
      tickAll(dialog);
      fireEvent.click(within(dialog).getByRole('button', { name: UPGRADE_COPY.confirmReplace(1) }));
      await screen.findByRole('button', { name: UPGRADE_COPY.tryAgainAction });

      // Close the open photo tab so Try Again becomes enabled.
      useEditorStore.setState({ document: null });
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
      forgetProjectDocumentLink(openDocId);

      // Pause the retry's first snapshot read, leave the Hub while mid-read, then release the read.
      let releaseRead!: () => void;
      const readGate = new Promise<void>(resolve => { releaseRead = resolve; });
      let notifyReadStarted!: () => void;
      const readStarted = new Promise<void>(resolve => { notifyReadStarted = resolve; });
      vi.mocked(loadProjectDocumentSnapshotHeader).mockImplementation(async (tileId: string) => {
        if (tileId === 'tile-ex-retry-settle') {
          notifyReadStarted();
          await readGate;
        }
        return { document: { id: tileId, width: 1000, height: 1000 } } as unknown as Awaited<ReturnType<typeof loadProjectDocumentSnapshotHeader>>;
      });

      const tryAgainBtn = await screen.findByRole<HTMLButtonElement>('button', { name: UPGRADE_COPY.tryAgainAction });
      await waitFor(() => expect(tryAgainBtn.disabled).toBe(false));
      fireEvent.click(tryAgainBtn);
      await readStarted;

      // Leave the Hub while the snapshot read is in flight, then let it finish after unmount.
      view1.unmount();
      useEditorStore.setState({ hubOpen: false });
      releaseRead();

      await waitFor(async () => {
        const committed = (await loadProjectStrict('p-settle'))!;
        expect(committed.documents).toHaveLength(1);
        expect(committed.documents[0]!.width).toBe(1000);
      });
      await new Promise(resolve => setTimeout(resolve, 20));

      // Return to the Hub: settled result AND Undo Replace must be shown.
      useEditorStore.setState({ hubOpen: true });
      const view2 = render(<Harness onReady={workflow => { latestWorkflow = workflow; }} />);
      expect(await screen.findByText(/Replaced 1 photo with a larger original\./u)).toBeTruthy();
      const returnedUndoBtn = await screen.findByRole<HTMLButtonElement>('button', { name: UPGRADE_COPY.undoAction });
      expect(returnedUndoBtn.disabled).toBe(false);

      // Leave and return again before undoing: still retained.
      view2.unmount();
      useEditorStore.setState({ hubOpen: false });
      useEditorStore.setState({ hubOpen: true });
      const view3 = render(<Harness onReady={workflow => { latestWorkflow = workflow; }} />);
      const stillUndoBtn = await screen.findByRole<HTMLButtonElement>('button', { name: UPGRADE_COPY.undoAction });
      fireEvent.click(stillUndoBtn);

      await waitFor(async () => {
        const restored = (await loadProjectStrict('p-settle'))!;
        expect(restored.documents).toHaveLength(2);
        expect(restored.documents.find(doc => doc.id === 'ex-retry-settle')?.width).toBe(320);
      });
      expect(screen.queryByRole('button', { name: UPGRADE_COPY.undoAction })).toBeNull();

      // After full undo, leaving and returning does not resurrect the banner.
      view3.unmount();
      useEditorStore.setState({ hubOpen: false });
      useEditorStore.setState({ hubOpen: true });
      render(<Harness onReady={workflow => { latestWorkflow = workflow; }} />);
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(latestWorkflow.reports).toHaveLength(0);
      expect(screen.queryByRole('button', { name: UPGRADE_COPY.undoAction })).toBeNull();
    } finally {
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
      useEditorStore.setState({ document: null });
      forgetProjectDocumentLink(openDocId);
    }
  });

  it('clears a retained undo-bearing result once the person dismisses the banner', async () => {
    const existing = [makeDoc('ex-dismiss', 'SKU-DISMISS-1', 320, 320, THUMB_A)];
    await saveProject({ id: 'p-dismiss', name: 'Lockers', createdAt: 11, updatedAt: 11, documents: existing });
    const initial = (await loadProjectStrict('p-dismiss'))!;
    useLibraryStore.setState({ hubProjectId: 'p-dismiss', projects: [initial] });

    let latestWorkflow!: ProjectImportResults;
    const view1 = render(<Harness onReady={workflow => { latestWorkflow = workflow; }} />);
    const ticket = latestWorkflow.capture('p-dismiss', 'detail-drop');

    const incoming = [makeDoc('in-dismiss', 'SKU-DISMISS-1', 1000, 1000, THUMB_B)];
    await saveProject({ ...initial, updatedAt: 22, documents: [...initial.documents, ...incoming] });
    useLibraryStore.setState({ projects: [(await loadProjectStrict('p-dismiss'))!] });

    latestWorkflow.publish(ticket, {
      kind: 'returned',
      summary: { added: 1, skipped: [], total: 1, stopped: false },
      sources: [{ file: new File([new Uint8Array([1])], 'SKU-DISMISS-1.jpg', { type: 'image/jpeg' }) }],
      scanLimitReached: false,
      written: [{ id: 'in-dismiss', fileName: 'SKU-DISMISS-1.jpg' }],
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Replace 1 with the New File…' }));
    const dialog = await screen.findByRole('dialog', { name: UPGRADE_COPY.dialogTitle });
    tickAll(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: UPGRADE_COPY.confirmReplace(1) }));
    await screen.findByRole('button', { name: UPGRADE_COPY.undoAction });

    // Dismiss the banner, then leave and return: must stay dismissed.
    fireEvent.click(screen.getByRole('button', { name: PROJECT_IMPORT_RESULT_COPY.dismiss }));
    expect(latestWorkflow.reports).toHaveLength(0);

    view1.unmount();
    useEditorStore.setState({ hubOpen: false });
    useEditorStore.setState({ hubOpen: true });
    render(<Harness onReady={workflow => { latestWorkflow = workflow; }} />);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(latestWorkflow.reports).toHaveLength(0);
    expect(screen.queryByRole('button', { name: UPGRADE_COPY.undoAction })).toBeNull();
  });
});
