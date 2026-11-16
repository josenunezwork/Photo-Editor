// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectImportResultDialog } from './ProjectImportResultDialog';
import { PROJECT_IMPORT_RESULT_COPY as COPY } from '@/ui/projects/projectImportResultCopy';
import { projectImportResult } from '@/ui/projects/projectImportResultModel';
afterEach(cleanup);
it('leads with the added-photo outcome and keeps persistence diagnostics closed', () => {
  const result = projectImportResult(1, { visit: {}, projectId: 'p', projectCreatedAt: 1, projectName: { text: 'Project', truncated: false }, route: 'files', consumed: false },
    { kind: 'returned', summary: { added: 20, total: 20, stopped: false, skipped: [] }, sources: [], scanLimitReached: false });
  render(<ProjectImportResultDialog result={result} review={{ id: 1, projectId: 'p', phase: 'ready', opener: new WeakRef(document.createElement('button')), fallback: null, Body: null }}
    workflow={{ close: vi.fn(), dismiss: vi.fn(), restoreFocus: vi.fn() }} />);
  expect(COPY.summary(result)).toMatch(/^Added 20 photos/u);
  expect(screen.getByText(COPY.summary(result))).toBeTruthy();
  const details = screen.getByText(COPY.evidence).closest('details');
  expect(details).not.toBeNull();
  expect(details?.hasAttribute('open')).toBe(false);
});
