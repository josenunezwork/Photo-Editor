// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { STORAGE_FULL_OPERATION, storageFullMessage } from '@/lib/platform/storageFullCopy';
import { ProjectImportResultDialog } from './ProjectImportResultDialog';
import { PROJECT_FOLDER_SCAN_MAX_FILES, folderScanLimitNotice } from '@/ui/projects/folderScanCopy';
import { PROJECT_IMPORT_RESULT_COPY as COPY } from '@/ui/projects/projectImportResultCopy';
import { projectImportResult } from '@/ui/projects/projectImportResultModel';
import { ProjectImportResultNotice } from '@/ui/projects/ProjectImportResultNotice';
afterEach(cleanup);
it('shows the import stop reason in the banner and above the collapsed details', () => {
  const reason = storageFullMessage(STORAGE_FULL_OPERATION.importPhoto);
  const storageFull = `Stopped. ${reason}`;
  const result = projectImportResult(1, {
    visit: {}, projectId: 'p', projectCreatedAt: 1, projectName: { text: 'Project', truncated: false }, route: 'files', consumed: false,
  }, {
    kind: 'returned', summary: { added: 0, total: 1, stopped: true, skipped: [{ name: 'shop.jpg', reason: storageFull }], storageFull },
    sources: [{ file: new File(['photo'], 'shop.jpg') }], scanLimitReached: false,
  });
  const workflow = { reports: [result], review: null, capture: vi.fn(), publish: vi.fn(), open: vi.fn(), close: vi.fn(), dismiss: vi.fn(), restoreFocus: vi.fn() };
  const notice = render(<ProjectImportResultNotice workflow={workflow} />);
  expect(screen.getByRole('status').textContent).toBe(reason);
  notice.unmount();

  render(<ProjectImportResultDialog result={result}
    review={{ id: 1, projectId: 'p', phase: 'ready', opener: new WeakRef(document.createElement('button')), fallback: null, Body: null }} workflow={workflow} />);
  const statuses = screen.getAllByText(reason).filter(element => !element.closest('details'));
  expect(statuses).toEqual([screen.getByRole('status')]);
  expect(screen.getByText(COPY.details).closest('details')?.hasAttribute('open')).toBe(false);
});

it('leads with the added-photo outcome and keeps the folder limit in details', () => {
  const result = projectImportResult(1, { visit: {}, projectId: 'p', projectCreatedAt: 1, projectName: { text: 'Project', truncated: false }, route: 'folder', consumed: false },
    { kind: 'returned', summary: { added: 20, total: PROJECT_FOLDER_SCAN_MAX_FILES, stopped: false, skipped: [] }, sources: [], scanLimitReached: true });
  render(<ProjectImportResultDialog result={result} review={{ id: 1, projectId: 'p', phase: 'ready', opener: new WeakRef(document.createElement('button')), fallback: null, Body: null }}
    workflow={{ close: vi.fn(), dismiss: vi.fn(), restoreFocus: vi.fn() }} />);
  expect(COPY.summary(result)).toMatch(/^Added 20 photos/u);
  expect(screen.getByText(COPY.summary(result))).toBeTruthy();
  const details = screen.getByText(COPY.evidence).closest('details');
  expect(details).not.toBeNull();
  expect(details?.hasAttribute('open')).toBe(false);
  expect(details?.textContent).toContain(folderScanLimitNotice('ingest', PROJECT_FOLDER_SCAN_MAX_FILES));
});

it('shows only the latest report above the grid, hides View Import Results for clean imports, and opens older reports when diagnostics exist', async () => {
  const makeReport = (id: number, added: number, skipped: readonly { name: string; reason: string }[] = []) => projectImportResult(id, {
    visit: {}, projectId: 'p', projectCreatedAt: 1, projectName: { text: 'Project', truncated: false }, route: 'files', consumed: false,
  }, { kind: 'returned', summary: { added, total: added + skipped.length, stopped: false, skipped: [...skipped] }, sources: [], scanLimitReached: false });
  const older = makeReport(1, 3);
  const cleanLatest = makeReport(2, 5);
  const open = vi.fn();
  const cleanNotice = render(<ProjectImportResultNotice workflow={{ reports: [older, cleanLatest], review: null,
    capture: vi.fn(), publish: vi.fn(), open, close: vi.fn(), dismiss: vi.fn(), restoreFocus: vi.fn() }} />);
  expect(cleanNotice.container.querySelectorAll('[data-project-import-result]')).toHaveLength(1);
  expect(cleanNotice.container.querySelector('[data-project-import-result]')?.textContent).toContain(COPY.banner(cleanLatest));
  expect(screen.queryByRole('button', { name: COPY.review })).toBeNull();
  cleanNotice.unmount();

  const diagnosticLatest = makeReport(3, 5, [{ name: 'bad.jpg', reason: 'Could not decode image.' }]);
  const notices = render(<ProjectImportResultNotice workflow={{ reports: [older, diagnosticLatest], review: null,
    capture: vi.fn(), publish: vi.fn(), open, close: vi.fn(), dismiss: vi.fn(), restoreFocus: vi.fn() }} />);
  expect(notices.container.querySelectorAll('[data-project-import-result]')).toHaveLength(1);
  expect(notices.container.querySelector('[data-project-import-result]')?.textContent).toContain(COPY.banner(diagnosticLatest));
  const opener = screen.getByRole<HTMLButtonElement>('button', { name: COPY.review });
  fireEvent.click(opener);
  expect(open).toHaveBeenCalledWith(diagnosticLatest.id, opener);
  notices.unmount();

  render(<ProjectImportResultDialog result={diagnosticLatest} reports={[older, diagnosticLatest]}
    review={{ id: diagnosticLatest.id, projectId: 'p', phase: 'ready', opener: new WeakRef(opener), fallback: null, Body: null }}
    workflow={{ close: vi.fn(), dismiss: vi.fn(), restoreFocus: vi.fn() }} />);
  expect(screen.getByText(COPY.summary(diagnosticLatest))).toBeTruthy();
  // The shared Select is a Radix listbox: open the trigger and choose the older report's option.
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => undefined;
  await userEvent.click(screen.getByRole('combobox', { name: COPY.chooseResult }));
  const options = await screen.findAllByRole('option');
  await userEvent.click(options[options.length - 1]!);
  expect(screen.getByText(COPY.summary(older))).toBeTruthy();
});

it('reports files already in the project in one sentence without counting them as unattempted', () => {
  const allAlready = projectImportResult(1, {
    visit: {}, projectId: 'p', projectCreatedAt: 1, projectName: { text: 'Lockers', truncated: false }, route: 'detail-drop', consumed: false,
  }, {
    kind: 'returned',
    summary: { added: 0, alreadyInProject: 27, total: 27, stopped: false, skipped: [] },
    sources: Array.from({ length: 27 }, (_, i) => ({ file: new File([new Uint8Array([1])], `p${i}.jpg`) })),
    scanLimitReached: false,
  });
  expect(allAlready.unattempted).toBe(0);
  expect(allAlready.alreadyInProject).toBe(27);
  expect(COPY.summary(allAlready)).toBe('27 photos are already in this project.');

  const oneAlready = projectImportResult(2, {
    visit: {}, projectId: 'p', projectCreatedAt: 1, projectName: { text: 'Lockers', truncated: false }, route: 'detail-drop', consumed: false,
  }, {
    kind: 'returned',
    summary: { added: 0, alreadyInProject: 1, total: 1, stopped: false, skipped: [] },
    sources: [{ file: new File([new Uint8Array([1])], 'p0.jpg') }],
    scanLimitReached: false,
  });
  expect(COPY.summary(oneAlready)).toBe('1 photo is already in this project.');
});

it('uses plain desktop wording for details, omitted rows, truncated fields, and unreached files', () => {
  const result = projectImportResult(1, {
    visit: {}, projectId: 'p', projectCreatedAt: 1, projectName: { text: 'Shoot', truncated: true }, route: 'folder', consumed: false,
  }, {
    kind: 'returned',
    summary: { added: 1, total: 3, stopped: true, skipped: [{ name: 'raw.cr2', reason: 'camera RAW — convert to JPEG, PNG or TIFF to import' }] },
    sources: [
      { file: new File(['a'], 'ok.jpg') },
      { file: new File(['b'], 'raw.cr2') },
      { file: new File(['c'], 'later.jpg') },
    ],
    scanLimitReached: false,
  });

  render(<ProjectImportResultDialog
    result={result}
    review={{ id: 1, projectId: 'p', phase: 'ready', opener: new WeakRef(document.createElement('button')), fallback: null, Body: null }}
    workflow={{ close: vi.fn(), dismiss: vi.fn(), restoreFocus: vi.fn() }}
  />);

  expect(screen.getByText(COPY.noReason)).toBeTruthy();
  const details = screen.getByText(COPY.details).closest('details')!;
  expect(details.textContent).toContain(COPY.evidence);
  expect(details.textContent).toContain(COPY.scope);
  expect(details.textContent).toContain(COPY.truncated(1));
  expect(details.textContent).not.toMatch(/durable writes|bounded result|skip diagnostic|retained text field|did not attempt/iu);
  expect(COPY.omitted(3, 12)).toBe('Showing the first files only. Not listed: 3 more skipped and 12 more not reached.');
  expect(COPY.omitted(1, 0)).toBe('Showing the first files only. Not listed: 1 more skipped.');
  expect(COPY.truncated(2)).toBe('2 long names or reasons shortened with “…” to fit.');
});

it('calls files the importer never reached "Not reached" in the summary and on their rows, and keeps the safety meaning in plain words', () => {
  expect(COPY.tail).toBe('Not reached');
  expect(COPY.tailRow).toBe('Not reached');
  expect(COPY.recovery).toBe('Before adding the same files again, check the project. Adding them twice makes duplicates.');
  expect(COPY.evidence).toBe('Check the project to see which photos were added. A skipped file can leave part of a photo behind.');
});
