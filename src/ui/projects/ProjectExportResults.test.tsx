// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { STORAGE_FULL_OPERATION, storageFullMessage } from '@/lib/platform/storageFullCopy';

import { ProjectBatchExportStatus } from './ProjectBatchExportStatus';
import { ProjectDocumentSelectionResults } from './ProjectDocumentSelectionResults';
import { ProjectDocumentSelectionToolbar } from './ProjectDocumentSelectionToolbar';
import { PROJECT_BATCH_EXPORT_COPY as COPY } from './projectBatchExportCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY as SELECTION_COPY } from './projectDetailCopy';
import type { ProjectBatchExportView } from './useProjectBatchExportWorkflow';
import type { ProjectDocumentBatchResult } from './projectDocumentBatch';

const view: ProjectBatchExportView = {
  projectId: 'p', projectName: 'Catalogue', scope: COPY.selected, total: 3,
  phase: 'completed', processed: 3, requested: 3, failed: 0, unrequested: 0, current: null,
};
const result: ProjectDocumentBatchResult = {
  projectId: 'p', operation: { kind: 'export', scope: COPY.photoScopes['edited-kept'] },
  outcomes: Array.from({ length: 3 }, (_, index) => ({
    target: { id: String(index), title: `Photo ${index}`, sourceKind: 'handle' }, status: 'download-requested',
  })),
};
const props = {
  removal: null, projectName: view.projectName, progress: null, busy: false, retryAvailable: false, triggerRef: createRef<HTMLButtonElement>(),
  isCurrentView: () => true, onRetry: vi.fn(), onDismiss: vi.fn(), onConfirm: async () => true, onClose: vi.fn(),
};
afterEach(cleanup);

it('shows a compact successful export notice with the per-photo receipt behind one disclosure', () => {
  const dismiss = vi.fn();
  render(<><ProjectBatchExportStatus view={view} onStop={vi.fn()} detailsElsewhere />
    <ProjectDocumentSelectionResults {...props} onDismiss={dismiss} result={result} /></>);
  expect(screen.getAllByRole('region')).toHaveLength(1);
  expect(screen.getByText(COPY.requestedPhotos(3))).toBeTruthy();
  expect(screen.getByText(COPY.photoScopeCount(COPY.photoScopes['edited-kept'], 3))).toBeTruthy();
  const details = document.querySelector('details');
  expect(document.querySelectorAll('details')).toHaveLength(1);
  expect(details?.open).toBe(false);
  expect(screen.queryByText(SELECTION_COPY.summary(0, 0, 0, 0, 0, 3))).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: SELECTION_COPY.dismiss }));
  expect(dismiss).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText(COPY.details));
  expect(details?.open).toBe(true);
  expect(screen.getByText('“Photo 0”')).toBeTruthy();
});

it('promotes Export Selected onto the selection bar and groups secondary actions into a Radix dropdown menu', async () => {
  const user = userEvent.setup();
  const onExport = vi.fn();
  const onFlag = vi.fn();
  const onRating = vi.fn();
  const onRemove = vi.fn();
  render(<ProjectDocumentSelectionToolbar
    busy={false} canExport enabled hidden={0} inspecting={false} inspectionId="inspect"
    inspectionTriggerRef={createRef<HTMLButtonElement>()} isCurrentView={() => true}
    onAddToProject={vi.fn()} onAskSet={vi.fn()} onClear={vi.fn()} onCreateProject={vi.fn()} onCull={vi.fn()}
    onExport={onExport} onFlag={onFlag} onInspect={vi.fn()} onOpenSelected={vi.fn()}
    onRating={onRating} onRemove={onRemove} onRename={vi.fn()} onReveal={vi.fn()}
    onSelectShown={vi.fn()} shown={5} total={3} triggerRef={createRef<HTMLButtonElement>()} />);
  const floating = document.querySelector('[data-project-selection-floating]');
  expect(floating?.classList).toContain('sticky');
  expect(floating?.classList).toContain('bottom-4');
  expect(floating?.querySelector('[data-project-selection-bar]')?.classList).toContain('floating-material');
  expect(screen.getByRole('button', { name: SELECTION_COPY.clearSelection }).textContent).toBe('');
  expect(document.querySelector('[data-project-selection-count="true"]')?.textContent).toBe(SELECTION_COPY.selected(3, 0));
  expect(screen.getByRole('button', { name: SELECTION_COPY.ask })).toBeTruthy();

  // Export Selected… is directly reachable on the selection bar without opening Selection Actions.
  const exportAction = screen.getByRole('button', { name: SELECTION_COPY.export });
  expect(exportAction.getAttribute('data-project-selection-export')).toBe('true');
  await user.click(exportAction);
  expect(onExport).toHaveBeenCalledOnce();

  // Secondary actions live in the grouped Selection Actions dropdown menu with Flag & Rating submenus.
  const actionsButton = screen.getByRole('button', { name: SELECTION_COPY.actions });
  await user.click(actionsButton);
  expect(screen.queryByRole('menuitem', { name: SELECTION_COPY.export })).toBeNull();
  const flagSub = await screen.findByRole('menuitem', { name: SELECTION_COPY.flagSubmenu });
  flagSub.focus();
  await user.keyboard('{ArrowRight}');
  await user.click(await screen.findByRole('menuitem', { name: SELECTION_COPY.pick }));
  expect(onFlag).toHaveBeenCalledExactlyOnceWith('pick');

  await user.click(actionsButton);
  const ratingSub = await screen.findByRole('menuitem', { name: SELECTION_COPY.ratingSubmenu });
  ratingSub.focus();
  await user.keyboard('{ArrowRight}');
  await user.click(await screen.findByRole('menuitem', { name: SELECTION_COPY.ratingValue(4) }));
  expect(onRating).toHaveBeenCalledExactlyOnceWith(4);

  await user.click(actionsButton);
  await user.click(await screen.findByRole('menuitem', { name: SELECTION_COPY.remove }));
  expect(onRemove).toHaveBeenCalledOnce();
});

it('keeps export failures visible and exposes their per-photo reasons without a disclosure', () => {
  render(<><ProjectBatchExportStatus view={{ ...view, failed: 1, requested: 2, firstFailure: 'File cannot be read' }} onStop={vi.fn()} />
    <ProjectDocumentSelectionResults {...props} result={{ ...result, outcomes: [{ ...result.outcomes[0], status: 'unconfirmed', reason: 'Read denied' }] }} /></>);
  expect(screen.getByRole('alert').textContent).toBe('File cannot be read');
  expect(screen.getByText('Read denied')).toBeTruthy();
  expect(document.querySelector('details')).toBeNull();
});


it('keeps Ask progress in one line with a real Stop action', () => {
  const stop = vi.fn();
  render(<ProjectBatchExportStatus compact view={{ ...view, phase: 'running', processed: 1, requested: 1, current: { id: 'next', title: 'Next photo' } }} onStop={stop} />);
  expect(screen.getByText(COPY.progress(1, 3, 1, 'Next photo'))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.running }));
  expect(stop).toHaveBeenCalledOnce();
  expect(screen.queryByText(COPY.notice)).toBeNull();
});

it('shows written, skipped and failed ZIP totals with reasons for incomplete photos', () => {
  const [written, skipped, failed] = result.outcomes;
  const partial: ProjectDocumentBatchResult = {
    ...result,
    exportDelivery: 'zip',
    outcomes: [
      { ...written!, status: 'written' },
      { ...skipped!, status: 'skipped', reason: 'Source missing' },
      { ...failed!, status: 'unconfirmed', reason: 'Read denied' },
    ],
  };
  render(<ProjectDocumentSelectionResults {...props} result={partial} />);
  expect(screen.getByText(SELECTION_COPY.deliverySummary(1, 1, 1))).toBeTruthy();
  expect(screen.getByText('Source missing')).toBeTruthy();
  expect(screen.getByText('Read denied')).toBeTruthy();
  expect(screen.getByText(SELECTION_COPY.zipNotice)).toBeTruthy();
  expect(screen.getByText(COPY.photoScopeCount(COPY.photoScopes['edited-kept'], 3))).toBeTruthy();
});

it('shows the CSV storage refusal alongside the completed folder writes', () => {
  const storageFull = storageFullMessage(STORAGE_FULL_OPERATION.exportFile, 160, undefined, 'drive');
  render(<ProjectDocumentSelectionResults {...props} result={{
    ...result,
    exportDelivery: 'folder',
    exportManifestIssue: { storageFull },
    outcomes: result.outcomes.map(outcome => ({ ...outcome, status: 'written' })),
  }} />);
  expect(screen.getByRole('alert').textContent).toBe(`${COPY.manifestFailed} ${storageFull}`);
  expect(screen.getByText(SELECTION_COPY.deliverySummary(3, 0, 0))).toBeTruthy();
});

it('names incomplete photos on the first page even when they come after 200 successful photos', () => {
  const written = Array.from({ length: 200 }, (_, index) => ({
    target: { id: String(index), title: `Photo ${index}`, sourceKind: 'handle' as const },
    status: 'written' as const,
  }));
  const unreadable = {
    target: { id: 'unreadable', title: 'Broken photo.png', sourceKind: 'handle' as const },
    status: 'unconfirmed' as const,
    reason: 'Incomplete PNG image.',
  };
  render(<ProjectDocumentSelectionResults {...props} result={{
    ...result, exportDelivery: 'zip', outcomes: [...written, unreadable],
  }} />);

  const first = screen.getByRole('list', { name: SELECTION_COPY.targets }).firstElementChild;
  expect(first?.textContent).toContain(unreadable.target.title);
  expect(first?.textContent).toContain(unreadable.reason);
  expect(screen.getByText(SELECTION_COPY.deliverySummary(200, 0, 1))).toBeTruthy();
});
