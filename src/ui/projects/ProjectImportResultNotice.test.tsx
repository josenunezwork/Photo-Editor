// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { LibraryProject } from '@/lib/library/types';
import { STORAGE_FULL_OPERATION, storageFullMessage } from '@/lib/platform/storageFullCopy';
import { ProjectImportResultNotice } from './ProjectImportResultNotice';
import { PROJECT_IMPORT_RESULT_COPY as COPY, importResultHasDiagnostics, isCleanImportResult } from './projectImportResultCopy';
import { PROJECT_IMPORT_RESULT_LIMITS, type ProjectImportResult, type ProjectImportSettlement } from './projectImportResultModel';
import { projectImportResult } from './projectImportResult';
import { useProjectImportResults, type ProjectImportResults } from './useProjectImportResults';

const makeProject = (id: string, name: string): LibraryProject => ({
  id, name, createdAt: 1, updatedAt: 1, documents: [],
});

const makeResult = (
  settlement: ProjectImportSettlement,
  { id = 1, projectId = 'catalogue', projectName = 'Catalogue' }: { id?: number; projectId?: string; projectName?: string } = {},
): ProjectImportResult => projectImportResult(
  id,
  {
    visit: {},
    projectId,
    projectCreatedAt: 1,
    projectName: { text: projectName, truncated: false },
    route: 'detail-drop',
    consumed: false,
  },
  settlement,
);

const mockWorkflow = (reports: readonly ProjectImportResult[]): ProjectImportResults => ({
  reports,
  review: null,
  capture: vi.fn(),
  publish: vi.fn(),
  open: vi.fn(),
  close: vi.fn(),
  dismiss: vi.fn(),
  restoreFocus: vi.fn(),
});

beforeEach(() => {
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({
    hubSection: 'projects',
    hubProjectId: 'catalogue',
    projects: [makeProject('catalogue', 'Catalogue'), makeProject('mailbox', 'Mailbox Hardware')],
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('renders a concise banner without View Import Results for clean zero-issue imports', () => {
  const clean = makeResult({
    kind: 'returned',
    summary: { added: 42, total: 42, stopped: false, skipped: [] },
    sources: [],
    scanLimitReached: false,
  });
  expect(importResultHasDiagnostics(clean)).toBe(false);
  expect(isCleanImportResult(clean)).toBe(true);
  expect(COPY.banner(clean)).toBe('Added 42 photos to “Catalogue”');

  const { container } = render(<ProjectImportResultNotice workflow={mockWorkflow([clean])} />);
  const row = container.querySelector('[data-project-import-result]')!;
  expect(row.textContent).toContain('Added 42 photos to “Catalogue”');
  expect(row.textContent).not.toContain('Import Results');
  expect(row.textContent).not.toContain('Dropped photos');
  expect(row.textContent).not.toContain('Photos added');
  expect(screen.queryByRole('button', { name: COPY.review })).toBeNull();
  expect(screen.getByRole('button', { name: COPY.dismiss })).toBeTruthy();
});

it('surfaces the storage refusal even when file diagnostics reach the report limit', () => {
  const reason = storageFullMessage(STORAGE_FULL_OPERATION.importPhoto, 3 * 1024 ** 2);
  const earlierSkips = Array.from({ length: PROJECT_IMPORT_RESULT_LIMITS.rows }, (_, index) => ({ name: `file-${index}.jpg`, reason: 'Unreadable' }));
  const refused = makeResult({
    kind: 'returned',
    summary: { added: 0, total: earlierSkips.length + 1, stopped: true, storageFull: `Stopped. ${reason}`,
      skipped: [...earlierSkips, { name: 'photo.jpg', reason }] },
    sources: [],
    scanLimitReached: false,
  });
  expect(refused.omittedSkipped).toBe(1);
  render(<ProjectImportResultNotice workflow={mockWorkflow([refused])} />);
  expect(screen.getByRole('status').textContent).toBe(reason);
});

it('appends diagnostics and shows View Import Results when files are skipped, unattempted, already present, or interrupted', () => {
  const skipped = makeResult({
    kind: 'returned',
    summary: { added: 40, total: 42, stopped: false, skipped: [{ name: 'a.jpg', reason: 'bad' }, { name: 'b.jpg', reason: 'bad' }] },
    sources: [],
    scanLimitReached: false,
  });
  expect(importResultHasDiagnostics(skipped)).toBe(true);
  expect(COPY.banner(skipped)).toBe('Added 40 photos to “Catalogue” · 2 skipped');
  const first = render(<ProjectImportResultNotice workflow={mockWorkflow([skipped])} />);
  expect(screen.getByText('Added 40 photos to “Catalogue” · 2 skipped')).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.review })).toBeTruthy();
  first.unmount();

  const already = makeResult({
    kind: 'returned',
    summary: { added: 0, alreadyInProject: 3, total: 3, stopped: false, skipped: [] },
    sources: [],
    scanLimitReached: false,
  });
  expect(importResultHasDiagnostics(already)).toBe(true);
  expect(COPY.banner(already)).toBe('3 photos are already in “Catalogue”');
  const second = render(<ProjectImportResultNotice workflow={mockWorkflow([already])} />);
  expect(screen.getByRole('button', { name: COPY.review })).toBeTruthy();
  second.unmount();

  const stopped = makeResult({
    kind: 'returned',
    summary: { added: 10, total: 15, stopped: true, skipped: [] },
    sources: Array.from({ length: 15 }, (_, index) => ({ file: new File([new Uint8Array([1])], `p${index}.jpg`) })),
    scanLimitReached: false,
  });
  expect(importResultHasDiagnostics(stopped)).toBe(true);
  expect(COPY.banner(stopped)).toBe('Added 10 photos to “Catalogue” · Import stopped · 5 not added');

  const incomplete = makeResult({
    kind: 'incomplete',
    resolvedTotal: 5,
    stopped: false,
    reason: COPY.importFailed,
    scanLimitReached: false,
  });
  expect(importResultHasDiagnostics(incomplete)).toBe(true);
  expect(COPY.banner(incomplete)).toBe('Import interrupted · “Catalogue”');
});

it('says why files were skipped, by reason, beside what the folder scan left out', () => {
  const raw = 'camera RAW';
  const result = makeResult({
    kind: 'returned',
    summary: { added: 196, total: 206, stopped: false, skipped: [
      { name: 'one.jpg', reason: 'empty or damaged' },
      ...Array.from({ length: 5 }, (_, index) => ({ name: `r${index}.cr2`, reason: raw })),
      ...Array.from({ length: 2 }, (_, index) => ({ name: `big${index}.tif`, reason: 'too large' })),
      { name: 'x.jpg', reason: 'gone' }, { name: 'y.jpg', reason: 'denied' },
    ] },
    sources: [],
    scanLimitReached: false,
    written: [{ id: 'a' }, { id: 'b' }],
    folderNotes: ['Skipped 1 unreadable subfolder.'],
  });
  const onShowPhotos = vi.fn();
  render(<ProjectImportResultNotice workflow={mockWorkflow([result])} onShowPhotos={onShowPhotos} />);
  expect([...document.querySelectorAll('[data-project-import-why] li')].map(line => line.textContent)).toEqual([
    '5 files: camera RAW', '2 files: too large', 'one.jpg: empty or damaged', '2 more files skipped for other reasons', 'Skipped 1 unreadable subfolder.',
  ]);
  screen.getByRole('button', { name: COPY.showNewPhotos }).click();
  expect(onShowPhotos).toHaveBeenCalledWith('catalogue', ['a', 'b']);
});

it('treats a folder scan that left something out as worth a look, and names why nothing was added', () => {
  const partial = makeResult({ kind: 'returned', summary: { added: 2, total: 2, stopped: false, skipped: [] }, sources: [], scanLimitReached: false,
    folderNotes: ['Skipped 1 unreadable subfolder.'] });
  expect(isCleanImportResult(partial)).toBe(false);
  const none = makeResult({ kind: 'incomplete', resolvedTotal: 0, stopped: false, reason: COPY.noSources, scanLimitReached: false });
  expect(COPY.banner(none)).toBe('No photos added to “Catalogue”');
  expect(COPY.why(none)).toEqual([COPY.noSources]);
  const stopped = makeResult({ kind: 'incomplete', resolvedTotal: null, stopped: true, reason: COPY.beforeAdding, scanLimitReached: false });
  expect(COPY.banner(stopped)).toBe('Import stopped for “Catalogue”');
});

it('auto-dismisses clean zero-issue notices when navigating to another project while keeping notices with diagnostics', () => {
  let latestWorkflow!: ProjectImportResults;
  function Harness() {
    const workflow = useProjectImportResults();
    latestWorkflow = workflow;
    return <ProjectImportResultNotice workflow={workflow} />;
  }

  render(<Harness />);
  act(() => {
    const cleanTicket = latestWorkflow.capture('catalogue', 'detail-drop');
    latestWorkflow.publish(cleanTicket, {
      kind: 'returned',
      summary: { added: 8, total: 8, stopped: false, skipped: [] },
      sources: [],
      scanLimitReached: false,
    });
  });
  expect(screen.getByText('Added 8 photos to “Catalogue”')).toBeTruthy();

  // Navigating to Mailbox Hardware auto-dismisses Catalogue's clean notice.
  act(() => {
    useLibraryStore.setState({ hubProjectId: 'mailbox' });
  });
  expect(latestWorkflow.reports).toHaveLength(0);
  expect(document.querySelector('[data-project-import-results]')).toBeNull();

  // A notice with skipped files is retained across navigation so the person does not lose the diagnostic report.
  act(() => {
    const diagnosticTicket = latestWorkflow.capture('mailbox', 'detail-drop');
    latestWorkflow.publish(diagnosticTicket, {
      kind: 'returned',
      summary: { added: 4, total: 5, stopped: false, skipped: [{ name: 'corrupt.jpg', reason: 'Unreadable' }] },
      sources: [],
      scanLimitReached: false,
    });
  });
  expect(screen.getByText('Added 4 photos to “Mailbox Hardware” · 1 skipped')).toBeTruthy();

  act(() => {
    useLibraryStore.setState({ hubProjectId: 'catalogue' });
  });
  expect(latestWorkflow.reports).toHaveLength(1);
  expect(latestWorkflow.reports[0]?.projectId).toBe('mailbox');

  // Leaving a project back to All projects also clears a clean notice from that project.
  act(() => {
    const catalogueClean = latestWorkflow.capture('catalogue', 'detail-drop');
    latestWorkflow.publish(catalogueClean, {
      kind: 'returned',
      summary: { added: 5, total: 5, stopped: false, skipped: [] },
      sources: [],
      scanLimitReached: false,
    });
  });
  expect(latestWorkflow.reports).toHaveLength(2);
  act(() => {
    useLibraryStore.setState({ hubProjectId: null });
  });
  expect(latestWorkflow.reports.map(entry => entry.projectId)).toEqual(['mailbox']);
});

it('treats an import result with higher-resolution upgrade matches as needing attention (!isCleanImportResult)', () => {
  const clean = makeResult({
    kind: 'returned',
    summary: { added: 3, total: 3, stopped: false, skipped: [] },
    sources: [],
    scanLimitReached: false,
  });
  const withUpgrade: ProjectImportResult = {
    ...clean,
    upgrade: {
      phase: 'available',
      pairs: [],
      noticeText: 'Replace 1 matching photo with a higher-resolution copy?',
      actionLabel: 'Replace 1 Matching Photo',
    },
  };
  expect(importResultHasDiagnostics(withUpgrade)).toBe(false);
  expect(isCleanImportResult(withUpgrade)).toBe(false);
});
