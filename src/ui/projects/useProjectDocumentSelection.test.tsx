// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi, onTestFinished } from 'vitest';
import { BATCH_EXPORT_FAILURE_COPY } from '@/lib/library/batchExportCopy';
import { DEFAULT_BATCH_EXPORT_SETTINGS } from '@/lib/library/batchExportSettings';
import { projectPhotoSelection, selectProjectReviewPhotos } from '@/lib/library/projectPhotoSelection';
import { undoneProject, type ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { recordProjectCollectionSave } from './projectCollectionSaveState';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import { peelProjectDetailEscape } from './projectDetailEscape';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { defaultProjectSampleCount, sampleProjectPhotoIds, useProjectDocumentSelection } from './useProjectDocumentSelection';

const photo = (id: string): LibraryDocumentRef => ({ id, title: id, addedAt: 1, width: 4000, height: 3000, layerCount: 1, thumbnail: null, source: { kind: 'placeholder', reason: 'remote-pending' } });
afterEach(() => { cleanup(); localStorage.clear(); clearProjectDocumentLinks(); useEditorStore.setState({ document: null, dirty: false }); });

function showProject(id: string, documents: LibraryDocumentRef[]) {
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [{ id, name: 'Catalogue', createdAt: 1, updatedAt: 1, documents }], hubSection: 'projects',
    hubProjectId: id, cullRequest: null, projectAutomationProjectId: null });
}

it('clears the selection, then leaves Select mode, then yields Escape to the Hub', () => {
  const documents = [photo('first'), photo('second')];
  const projectId = 'selection-escape';
  showProject(projectId, documents);
  writeProjectGridView(projectId, { selected: ['first', 'second'], selectionMode: true });
  const { result } = renderHook(() => useProjectDocumentSelection(projectId, documents,
    { claim: () => true, release: () => {}, busy: () => false }));
  expect([...result.current.ids]).toEqual(['first', 'second']);

  act(() => { expect(peelProjectDetailEscape()).toBe(true); });
  expect([...result.current.ids]).toEqual([]);
  expect(result.current.enabled).toBe(true);
  expect(readProjectGridView(projectId).selected).toEqual([]);
  expect(projectPhotoSelection(projectId)).toEqual([]);

  act(() => { expect(peelProjectDetailEscape()).toBe(true); });
  expect(result.current.enabled).toBe(false);
  expect(readProjectGridView(projectId).selectionMode).toBe(false);
  expect(peelProjectDetailEscape()).toBe(false);
});

it('returns focus to the photo when Escape removes selection controls', () => {
  const documents = [photo('first')];
  const projectId = 'selection-escape-focus';
  showProject(projectId, documents);
  writeProjectGridView(projectId, { selected: ['first'], selectionMode: true });
  function Detail() {
    const selection = useProjectDocumentSelection(projectId, documents, { claim: () => true, release: () => {}, busy: () => false });
    return <div data-project-detail={projectId}>
      {selection.ids.size > 0 ? <div data-project-selection-bar="true">
        <button type="button">{COPY.clearSelection}</button>
      </div> : null}
      <div data-project-doc-tile="first">
        <button data-project-photo-target="first" tabIndex={0} type="button">first</button>
        {selection.enabled ? <input aria-label={COPY.checkbox('first')} type="checkbox" /> : null}
      </div>
    </div>;
  }
  render(<Detail />);
  const tile = screen.getByRole('button', { name: 'first' });
  screen.getByRole('button', { name: COPY.clearSelection }).focus();
  act(() => { expect(peelProjectDetailEscape()).toBe(true); });
  expect(document.activeElement).toBe(tile);

  screen.getByRole('checkbox', { name: COPY.checkbox('first') }).focus();
  act(() => { expect(peelProjectDetailEscape()).toBe(true); });
  expect(document.activeElement).toBe(tile);
});

it('reviews only remaining export photos after a stop, in the original order', async () => {
  const documents = ['saved', 'failed', 'skipped', 'removed'].map(id => ({
    ...photo(id), source: { kind: 'snapshot' as const, tileDocumentId: id },
  }));
  const project = { id: 'export', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents };
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id,
    cullRequest: null, projectAutomationProjectId: null });
  const { result } = renderHook(() => useProjectDocumentSelection(project.id, documents,
    { claim: () => true, release: () => {}, busy: () => false }));
  await act(async () => result.current.run({ kind: 'export', scope: 'All' }, documents, async () => ({
    summary: { total: 4, succeeded: 1, failed: [{ id: 'failed', title: 'failed', reason: 'Read denied' }] },
    delivery: { kind: 'folder', written: ['saved'], skipped: [
      { id: 'skipped', title: 'skipped', reason: 'Stopped' },
      { id: 'removed', title: 'removed', reason: 'Stopped' },
    ] },
    processed: 2, unrequested: 2, termination: 'stopped',
  })));
  act(() => useLibraryStore.setState({ projects: [{ ...project, documents: documents.slice(0, 3) }] }));
  const review = vi.fn();
  act(() => result.current.retry(review));
  expect(review).toHaveBeenCalledExactlyOnceWith(documents.slice(1, 3));
});

it('reviews only failed and not-attempted photos after a stopped Downloads export, skipping placeholders', async () => {
  const documents = ['sent', 'failed', 'unreached', 'placeholder'].map(id => ({
    ...photo(id),
    source: id === 'placeholder'
      ? { kind: 'placeholder' as const, reason: 'remote-pending' as const }
      : { kind: 'snapshot' as const, tileDocumentId: id },
  }));
  showProject('export-downloads', documents);
  const { result } = renderHook(() => useProjectDocumentSelection('export-downloads', documents,
    { claim: () => true, release: () => {}, busy: () => false }));
  await act(async () => result.current.run({ kind: 'export', scope: 'All' }, documents, async () => ({
    summary: { total: 4, succeeded: 1, failed: [{ id: 'failed', title: 'failed', reason: 'Could not read' }] },
    processed: 2, unrequested: 2, termination: 'stopped',
  })));
  expect(result.current.result?.outcomes.map(o => o.status)).toEqual([
    'download-requested', 'unconfirmed', 'not-attempted', 'not-attempted',
  ]);
  const review = vi.fn();
  act(() => result.current.retry(review));
  expect(review).toHaveBeenCalledExactlyOnceWith([documents[1], documents[2]]);
});

it('reviews every remaining photo after a stopped ZIP export or a thrown folder export, with destination-honest failure copy', async () => {
  const documents = ['a', 'b', 'c'].map(id => ({
    ...photo(id), source: { kind: 'snapshot' as const, tileDocumentId: id },
  }));
  showProject('export-zip-and-throw', documents);
  const { result } = renderHook(() => useProjectDocumentSelection('export-zip-and-throw', documents,
    { claim: () => true, release: () => {}, busy: () => false }));

  // Stopped ZIP wrote nothing, so all 3 photos (1 failed + 2 skipped) are retryable.
  await act(async () => result.current.run({ kind: 'export', scope: 'All' }, documents, async () => ({
    summary: { total: 3, succeeded: 0, failed: [{ id: 'b', title: 'b', reason: 'Could not encode' }] },
    delivery: { kind: 'zip', written: [], skipped: [
      { id: 'a', title: 'a', reason: 'Stopped before archive saved' },
      { id: 'c', title: 'c', reason: 'Stopped before archive saved' },
    ] },
    processed: 2, unrequested: 2, termination: 'stopped',
  })));
  const zipRetry = vi.fn();
  act(() => result.current.retry(zipRetry));
  expect(zipRetry).toHaveBeenCalledExactlyOnceWith(documents);

  // An unexpected exception during a folder export marks all targets unconfirmed with folder copy (never Downloads) and retries all.
  await act(async () => result.current.run({
    kind: 'export',
    scope: 'All',
    resume: { settings: DEFAULT_BATCH_EXPORT_SETTINGS, names: [], destination: 'folder' },
  }, documents, async () => { throw new Error('boom'); }));
  expect(result.current.result?.outcomes.map(o => [o.status, o.reason])).toEqual(
    documents.map(() => ['unconfirmed', BATCH_EXPORT_FAILURE_COPY.unconfirmedFolder]),
  );
  const thrownRetry = vi.fn();
  act(() => result.current.retry(thrownRetry));
  expect(thrownRetry).toHaveBeenCalledExactlyOnceWith(documents);
});

it('reviews only the photo that failed in an earlier preset of a multi-preset export', async () => {
  const documents = ['p0', 'p1', 'p2'].map(id => ({
    ...photo(id), source: { kind: 'snapshot' as const, tileDocumentId: id },
  }));
  showProject('export-multi-retry', documents);
  const { result } = renderHook(() => useProjectDocumentSelection('export-multi-retry', documents,
    { claim: () => true, release: () => {}, busy: () => false }));
  // Merged result from Preset 1 failing p1 and Preset 2 succeeding on all 3: written=['p0','p2'], failed=[p1].
  await act(async () => result.current.run({ kind: 'export', scope: 'All' }, documents, async () => ({
    summary: { total: 3, succeeded: 2, failed: [{ id: 'p1', title: 'p1', reason: 'Could not decode' }] },
    delivery: { kind: 'folder', written: ['p0', 'p2'], skipped: [] },
    processed: 3, unrequested: 0, termination: 'completed',
  })));
  expect(result.current.result?.outcomes.map(o => o.status)).toEqual(['written', 'unconfirmed', 'written']);
  const review = vi.fn();
  act(() => result.current.retry(review));
  expect(review).toHaveBeenCalledExactlyOnceWith([documents[1]]);
});

it('clears a leftover 1-photo click selection when returning from a clean saved single-photo edit', () => {
  const doc = createBlankDocument(1000, 1000, 'Mailbox');
  const ref: LibraryDocumentRef = {
    ...photo('ref-1'),
    source: { kind: 'snapshot', tileDocumentId: 'tile-saved', fidelity: 'editable' },
  };
  const project = { id: 'cat', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [ref, photo('ref-2')] };
  useLibraryStore.setState({ projects: [project] });
  useEditorStore.setState({ document: doc, dirty: false, hubOpen: true });
  rememberProjectDocumentLink(doc.id, { projectId: project.id, refId: 'ref-1', projectCreatedAt: 1 });
  recordProjectCollectionSave(doc, {
    projectId: project.id, projectName: project.name, refId: 'ref-1',
    tileDocumentId: 'tile-saved', fidelity: 'editable', savedAt: 1,
  });
  writeProjectGridView(project.id, { selected: ['ref-1'], selectionMode: false });

  const { result } = renderHook(() => useProjectDocumentSelection(project.id, project.documents,
    { claim: () => true, release: () => {}, busy: () => false }));
  expect([...result.current.ids]).toEqual([]);
  expect(result.current.enabled).toBe(false);
});

it('keeps explicit selectionMode or multi-photo selections on return', () => {
  const doc = createBlankDocument(1000, 1000, 'Mailbox');
  const project = { id: 'cat', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [photo('ref-1'), photo('ref-2')] };
  useLibraryStore.setState({ projects: [project] });
  useEditorStore.setState({ document: doc, dirty: false, hubOpen: true });
  rememberProjectDocumentLink(doc.id, { projectId: project.id, refId: 'ref-1', projectCreatedAt: 1 });
  writeProjectGridView(project.id, { selected: ['ref-1'], selectionMode: true });

  const { result } = renderHook(() => useProjectDocumentSelection(project.id, project.documents,
    { claim: () => true, release: () => {}, busy: () => false }));
  expect([...result.current.ids]).toEqual(['ref-1']);
  expect(result.current.enabled).toBe(true);
});

it('selects reviewed photos in the mounted grid, ignores other projects and excludes removed photos', () => {
  const documents = [photo('first'), photo('second')];
  const { result, unmount } = renderHook(() => useProjectDocumentSelection('project', documents,
    { claim: vi.fn(() => true), release: vi.fn(), busy: () => false }));
  act(() => selectProjectReviewPhotos('other', ['first']));
  expect([...result.current.ids]).toEqual([]);
  act(() => selectProjectReviewPhotos('project', ['first', 'second', 'removed']));
  expect([...result.current.ids]).toEqual(['first', 'second']);
  expect(result.current.enabled).toBe(true);
  // Ask's "All N photos" clears the selection: the grid goes back to browsing, not to selecting nothing.
  act(() => selectProjectReviewPhotos('project', []));
  expect(result.current.enabled).toBe(false);
  act(() => selectProjectReviewPhotos('project', ['first', 'second']));
  unmount();
  const reopened = renderHook(() => useProjectDocumentSelection('project', documents,
    { claim: vi.fn(() => true), release: vi.fn(), busy: () => false }));
  expect([...reopened.result.current.ids]).toEqual(['first', 'second']);
});

it('rates a 1,000-photo selection in one store write and undoes it in one more', async () => {
  const { useLibraryStore } = await import('@/state/libraryStore');
  const { useEditorStore } = await import('@/state/editorStore');
  const { markedProject } = await import('@/lib/library/projectReviewMarks');
  const { recordedWrite } = await import('@/state/projectUndoStack');
  const documents = Array.from({ length: 1000 }, (_, index) => ({ ...photo(`p${index}`), ...(index < 10 ? { rating: 2 } : {}) }));
  const project = { id: 'project', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents };
  const { setDocumentRating: rate, setDocumentsMark: mark, undoProjectChange: undo } = useLibraryStore.getState();
  onTestFinished(() => useLibraryStore.setState({ setDocumentRating: rate, setDocumentsMark: mark, undoProjectChange: undo }));
  const setDocumentRating = vi.fn();
  const setDocumentsMark = vi.fn(async (_projectId: string, ids: readonly string[], mark: Parameters<typeof markedProject>[2]) => {
    const current = useLibraryStore.getState().projects[0]!;
    const marked = markedProject(current, ids, mark)!;
    useLibraryStore.setState({ projects: [marked.project] });
    await recordedWrite('project', async () => null, () => marked.receipt);
    return { result: { status: 'changed' as const, project: marked.project }, receipt: marked.receipt };
  });
  const undoProjectChange = vi.fn(async (change: ProjectChange) => {
    const { project: restored, outcome } = undoneProject(useLibraryStore.getState().projects[0]!, change);
    useLibraryStore.setState({ projects: [restored!] });
    return outcome;
  });
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: 'project', cullRequest: null,
    projectAutomationProjectId: null, setDocumentRating, setDocumentsMark, undoProjectChange });
  const { result } = renderHook(() => useProjectDocumentSelection('project', documents,
    { claim: () => true, release: () => {}, busy: () => false }));

  act(() => result.current.run({ kind: 'rating', value: 5 }, documents));
  await vi.waitFor(() => expect(result.current.result).not.toBeNull());
  expect(setDocumentsMark).toHaveBeenCalledTimes(1);
  expect(setDocumentRating).not.toHaveBeenCalled();
  expect(result.current.result!.outcomes.every(outcome => outcome.status === 'changed')).toBe(true);
  expect(useLibraryStore.getState().projects[0]!.documents.every(ref => ref.rating === 5)).toBe(true);

  await act(async () => { await result.current.undoMarks(); });
  expect(undoProjectChange).toHaveBeenCalledTimes(1);
  const after = useLibraryStore.getState().projects[0]!.documents;
  expect(after.slice(0, 10).every(ref => ref.rating === 2)).toBe(true);
  expect(after.slice(10).every(ref => ref.rating === undefined)).toBe(true);
  expect(result.current.result).toBeNull();
  expect(result.current.undoable).toBeNull();
  expect(result.current.markNotice).toBeTruthy();
});

it('clears product details on selected photos through Selection Actions and restores them on Undo', async () => {
  const { IDBFactory } = await import('fake-indexeddb');
  vi.stubGlobal('indexedDB', new IDBFactory());
  const { loadProject, saveProject } = await import('@/lib/library/libraryDb');
  const { useLibraryStore } = await import('@/state/libraryStore');
  const { useEditorStore } = await import('@/state/editorStore');
  const { render, screen } = await import('@testing-library/react');
  const userEvent = (await import('@testing-library/user-event')).default;
  const { ProjectDocumentSelectionToolbar } = await import('./ProjectDocumentSelectionToolbar');
  const { PROJECT_DOCUMENT_SELECTION_COPY } = await import('./projectDetailCopy');

  const documents: LibraryDocumentRef[] = [
    { ...photo('first'), product: { sku: '61362GY-A', title: 'Gray Locker' } },
    { ...photo('second') },
    { ...photo('third'), product: { sku: '62362TN-A', title: 'Tan Locker' } },
  ];
  const project = { id: 'project-prod', name: 'Lockers', createdAt: 10, updatedAt: 10, documents };
  await saveProject(project);
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({
    hydrated: true,
    projects: [project],
    hubSection: 'projects',
    hubProjectId: 'project-prod',
    cullRequest: null,
    projectAutomationProjectId: null,
  });

  const { result } = renderHook(() =>
    useProjectDocumentSelection('project-prod', documents, {
      claim: () => true,
      release: () => {},
      busy: () => false,
    }),
  );

  const triggerRef = { current: null };
  const inspectionTriggerRef = { current: null };
  render(
    <ProjectDocumentSelectionToolbar
      busy={false}
      canExport={true}
      enabled={true}
      hidden={0}
      inspecting={false}
      inspectionId="insp"
      inspectionTriggerRef={inspectionTriggerRef}
      isCurrentView={() => true}
      onAddToProject={() => {}}
      onClear={() => {}}
      onClearProductDetails={() => result.current.run({ kind: 'clear-product' }, [documents[0]!, documents[1]!])}
      onCreateProject={() => {}}
      onCull={() => {}}
      onExport={() => {}}
      onFlag={() => {}}
      onInspect={() => {}}
      onOpenSelected={() => {}}
      onRating={() => {}}
      onRemove={() => {}}
      onBackToOriginal={() => {}} onRename={() => {}}
      onReveal={() => {}}
      onSelectShown={() => {}}
      shown={3}
      total={2}
      triggerRef={triggerRef}
    />,
  );

  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.moreLabel }));
  await user.click(await screen.findByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.clearProductDetails }));

  await vi.waitFor(() => expect(result.current.result).not.toBeNull());
  expect(result.current.result!.outcomes.map(o => o.status)).toEqual(['changed', 'no-op']);
  expect((await loadProject('project-prod'))?.documents[0]?.product).toBeUndefined();
  expect((await loadProject('project-prod'))?.documents[2]?.product).toEqual({
    sku: '62362TN-A',
    title: 'Tan Locker',
  });

  await act(async () => {
    await result.current.undoMarks();
  });
  expect((await loadProject('project-prod'))?.documents[0]?.product).toEqual({
    sku: '61362GY-A',
    title: 'Gray Locker',
  });
  expect(result.current.result).toBeNull();
  expect(result.current.markNotice).toBe(PROJECT_DOCUMENT_SELECTION_COPY.productDetailsUndone);
  vi.unstubAllGlobals();
});

it('inverts shown selection without losing hidden selected photos, selects evenly spaced samples, and replaces selection by ids', () => {
  const documents = Array.from({ length: 10 }, (_, index) => photo(`p${index + 1}`));
  showProject('selection-tools', documents);
  const { result } = renderHook(() => useProjectDocumentSelection('selection-tools', documents,
    { claim: () => true, release: () => {}, busy: () => false }));

  // Select p1, p2 (shown) plus p10 (hidden outside the shown slice p1..p4).
  act(() => result.current.selectIds(['p1', 'p2', 'p10', 'missing-id']));
  expect([...result.current.ids]).toEqual(['p1', 'p2', 'p10']);
  expect(result.current.enabled).toBe(true);

  const shown = documents.slice(0, 4);
  act(() => result.current.invertShown(shown));
  expect([...result.current.ids].sort()).toEqual(['p10', 'p3', 'p4']);

  // Inverting twice restores the exact original selection.
  act(() => result.current.invertShown(shown));
  expect([...result.current.ids].sort()).toEqual(['p1', 'p10', 'p2']);

  // Sampling 10 photos picks 3 evenly spaced from first to last; 5,000 photos caps at 25.
  act(() => result.current.selectSample(documents));
  expect([...result.current.ids]).toEqual(['p1', 'p5', 'p10']);
  expect(defaultProjectSampleCount(0)).toBe(0);
  expect(defaultProjectSampleCount(10)).toBe(3);
  expect(defaultProjectSampleCount(100)).toBe(10);
  expect(defaultProjectSampleCount(5000)).toBe(25);
  const big = Array.from({ length: 5000 }, (_, index) => photo(`b${index}`));
  const sampled = sampleProjectPhotoIds(big);
  expect(sampled).toHaveLength(25);
  expect(new Set(sampled).size).toBe(25);
  expect(sampled[0]).toBe('b0');
  expect(sampled[sampled.length - 1]).toBe('b4999');
});

it('offers Invert Selection, Select Sample, and Select from List with unmatched count in the More menu', async () => {
  const { TooltipProvider } = await import('@/ui/primitives/Tooltip');
  const { default: userEvent } = await import('@testing-library/user-event');
  const { ProjectDocumentSelectionToolbar } = await import('./ProjectDocumentSelectionToolbar');

  const documents: LibraryDocumentRef[] = [
    { ...photo('p1'), title: 'front-1.jpg', product: { sku: 'SKU-100', handle: 'locker-100' } },
    { ...photo('p2'), title: 'side-1.jpg', product: { sku: 'SKU-100', handle: 'locker-100' } },
    { ...photo('p3'), title: 'front-2.jpg', product: { sku: 'SKU-200', handle: 'locker-200' } },
    { ...photo('p4'), title: 'loose-shot.jpg' },
  ];
  showProject('selection-list-ui', documents);

  function Harness() {
    const selection = useProjectDocumentSelection('selection-list-ui', documents, {
      claim: () => true,
      release: () => {},
      busy: () => false,
    });
    const triggerRef = { current: null };
    return (
      <TooltipProvider>
        <div data-selected={[...selection.ids].join(',')} />
        <ProjectDocumentSelectionToolbar
          busy={false}
          canExport={true}
          documents={documents}
          enabled={true}
          hidden={0}
          inspecting={false}
          inspectionId="insp-tools"
          inspectionTriggerRef={selection.inspectionTriggerRef}
          isCurrentView={selection.isCurrentView}
          onAddToProject={() => {}}
          onClear={selection.clear}
          onCreateProject={() => {}}
          onCull={() => {}}
          onExport={() => {}}
          onFlag={() => {}}
          onInspect={selection.toggleInspection}
          onInvertSelection={() => selection.invertShown(documents)}
          onOpenSelected={() => {}}
          onRating={() => {}}
          onRemove={() => {}}
          onBackToOriginal={() => {}} onRename={() => {}}
          onReveal={() => {}}
          onSelectIds={selection.selectIds}
          onSelectSample={() => selection.selectSample(documents)}
          onSelectShown={() => selection.selectShown(documents)}
          shown={documents.length}
          total={selection.ids.size}
          triggerRef={triggerRef}
        />
      </TooltipProvider>
    );
  }

  const user = userEvent.setup();
  const { container } = render(<Harness />);
  const selectedIds = () => container.querySelector('[data-selected]')?.getAttribute('data-selected') ?? '';

  // Invert from empty selects all 4 shown photos.
  await user.click(screen.getByRole('button', { name: COPY.moreLabel }));
  await user.click(await screen.findByRole('menuitem', { name: 'Invert Selection' }));
  expect(selectedIds()).toBe('p1,p2,p3,p4');

  // Select Sample replaces selection with a 3-photo evenly spaced sample.
  await user.click(screen.getByRole('button', { name: COPY.moreLabel }));
  await user.click(await screen.findByRole('menuitem', { name: 'Select Sample' }));
  expect(selectedIds()).toBe('p1,p2,p4');

  // Select from List shows matched & unmatched counts and selects the matched photos.
  await user.click(screen.getByRole('button', { name: COPY.moreLabel }));
  await user.click(await screen.findByRole('menuitem', { name: 'Select from List…' }));
  const input = await screen.findByRole('textbox', { name: 'Photo names, SKUs, or handles' });
  const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Select Photos' });
  expect(confirm.disabled).toBe(true);

  await user.type(input, 'SKU-100, MISSING-999');
  expect(screen.getByRole('status').textContent).toBe('Matches 2 photos. 1 item not found.');
  expect(document.querySelector('[data-project-selection-list-unmatched="true"]')?.textContent).toContain('Not found (1)');
  expect(document.querySelector('[data-project-selection-list-unmatched="true"]')?.textContent).toContain('MISSING-999');

  await user.click(screen.getByRole('button', { name: 'Select 2 Photos' }));
  expect(selectedIds()).toBe('p1,p2');
});

it('selects one product group with Select All, turning Select on, and Deselect All removes only that group', () => {
  const documents = Array.from({ length: 6 }, (_, index) => photo(`p${index + 1}`));
  showProject('group-select', documents);
  const { result } = renderHook(() => useProjectDocumentSelection('group-select', documents,
    { claim: () => true, release: () => {}, busy: () => false }));
  const productA = documents.slice(0, 3);
  const productB = documents.slice(3, 5);

  expect(result.current.enabled).toBe(false);
  act(() => result.current.setGroupSelected(productA, true));
  expect([...result.current.ids]).toEqual(['p1', 'p2', 'p3']);
  expect(result.current.enabled).toBe(true);

  act(() => result.current.setGroupSelected(productB, true));
  act(() => result.current.toggle('p6'));
  expect([...result.current.ids].sort()).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);

  act(() => result.current.setGroupSelected(productA, false));
  expect([...result.current.ids].sort()).toEqual(['p4', 'p5', 'p6']);
  expect(result.current.enabled).toBe(true);
});
