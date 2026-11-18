// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectImportResultDialog } from './ProjectImportResultDialog';
import { PROJECT_FOLDER_SCAN_MAX_FILES, folderScanLimitNotice } from '@/ui/projects/folderScanCopy';
import { PROJECT_IMPORT_RESULT_COPY as COPY } from '@/ui/projects/projectImportResultCopy';
import { projectImportResult } from '@/ui/projects/projectImportResultModel';
import { ProjectImportResultNotice } from '@/ui/projects/ProjectImportResultNotice';
afterEach(cleanup);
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

it('shows only the latest report above the grid and opens older reports inside View Import Results', () => {
  const makeReport = (id: number, added: number) => projectImportResult(id, {
    visit: {}, projectId: 'p', projectCreatedAt: 1, projectName: { text: 'Project', truncated: false }, route: 'files', consumed: false,
  }, { kind: 'returned', summary: { added, total: added, stopped: false, skipped: [] }, sources: [], scanLimitReached: false });
  const older = makeReport(1, 3), latest = makeReport(2, 5);
  const open = vi.fn();
  const notices = render(<ProjectImportResultNotice workflow={{ reports: [older, latest], review: null,
    capture: vi.fn(), publish: vi.fn(), open, close: vi.fn(), dismiss: vi.fn(), restoreFocus: vi.fn() }} />);
  expect(notices.container.querySelectorAll('[data-project-import-result]')).toHaveLength(1);
  expect(notices.container.querySelector('[data-project-import-result]')?.textContent).toContain(COPY.summary(latest));
  const opener = screen.getByRole<HTMLButtonElement>('button', { name: COPY.review });
  fireEvent.click(opener);
  expect(open).toHaveBeenCalledWith(latest.id, opener);
  notices.unmount();

  render(<ProjectImportResultDialog result={latest} reports={[older, latest]}
    review={{ id: latest.id, projectId: 'p', phase: 'ready', opener: new WeakRef(opener), fallback: null, Body: null }}
    workflow={{ close: vi.fn(), dismiss: vi.fn(), restoreFocus: vi.fn() }} />);
  expect(screen.getByText(COPY.summary(latest))).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox', { name: COPY.chooseResult }), { target: { value: older.id } });
  expect(screen.getByText(COPY.summary(older))).toBeTruthy();
});
