// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { STORAGE_FULL_OPERATION, storageFullMessage } from '@/lib/platform/storageFullCopy';

import { ProjectBatchExportStatus } from './ProjectBatchExportStatus';
import { ProjectDocumentSelectionResults } from './ProjectDocumentSelectionResults';
import { ProjectDocumentSelectionToolbar } from './ProjectDocumentSelectionToolbar';
import { PROJECT_BATCH_EXPORT_COPY as COPY } from './projectBatchExportCopy';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY as SELECTION_COPY } from './projectDetailCopy';
import { PROJECT_SELECTION_INSPECTOR_COPY } from './projectDocumentSelectionInspectorCopy';
import { PROJECT_METHODS_LAUNCH } from './projectMethodsRequest';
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
  removal: null, projectName: view.projectName, progress: null, busy: false, retryAvailable: false, returnFocusFallback: () => null, onUndoFocusLost: () => undefined,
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

it('repeats on the receipt what the export left out', () => {
  const leftOut = '4 left out: still need you';
  render(<ProjectDocumentSelectionResults {...props} result={{ ...result,
    operation: { kind: 'export', scope: COPY.photoScopes['edited-kept'], leftOut } }} />);
  expect(screen.getByText(`${COPY.photoScopeCount(COPY.photoScopes['edited-kept'], 3)} · ${leftOut}`)).toBeTruthy();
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

  // Export Selected… is directly reachable on the selection bar without opening More.
  const exportAction = screen.getByRole('button', { name: SELECTION_COPY.export });
  expect(exportAction.textContent).toBe(SELECTION_COPY.exportShort);
  expect(exportAction.getAttribute('data-project-selection-export')).toBe('true');
  await user.click(exportAction);
  expect(onExport).toHaveBeenCalledOnce();

  // Secondary actions live in the More dropdown menu with Flag & Rating submenus.
  const actionsButton = screen.getByRole('button', { name: SELECTION_COPY.moreLabel });
  expect(actionsButton.textContent).toBe(SELECTION_COPY.more);
  await user.click(actionsButton);
  expect(screen.queryByRole('menuitem', { name: SELECTION_COPY.export })).toBeNull();
  // Flag is three plain rows, not a submenu.
  expect(screen.queryByRole('menuitem', { name: 'Flag' })).toBeNull();
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(expect.arrayContaining([PROJECT_GRID_COPY.menu.pick, PROJECT_GRID_COPY.menu.reject, PROJECT_GRID_COPY.menu.clearFlag]));
  await user.click(await screen.findByRole('menuitem', { name: SELECTION_COPY.pick }));
  expect(onFlag).toHaveBeenCalledExactlyOnceWith('pick');

  await user.click(actionsButton);
  const ratingSub = await screen.findByRole('menuitem', { name: SELECTION_COPY.ratingSubmenu });
  ratingSub.focus();
  await user.keyboard('{ArrowRight}');
  await user.click(await screen.findByRole('menuitem', { name: PROJECT_GRID_COPY.menu.stars(4) }));
  expect(onRating).toHaveBeenCalledExactlyOnceWith(4);

  await user.click(actionsButton);
  await user.click(await screen.findByRole('menuitem', { name: SELECTION_COPY.remove }));
  expect(onRemove).toHaveBeenCalledOnce();
});

it('lays the selection bar out as one floating tool: close, count button, hairline, Select, Ask, Export…, More', async () => {
  const user = userEvent.setup();
  const onSelectShown = vi.fn();
  const onMakeConsistent = vi.fn();
  const onReveal = vi.fn();
  const props = {
    busy: false, canExport: true, enabled: true, inspecting: false, inspectionId: 'inspect',
    inspectionTriggerRef: createRef<HTMLButtonElement>(), isCurrentView: () => true,
    onAddToProject: vi.fn(), onAskSet: vi.fn(), onClear: vi.fn(), onCreateProject: vi.fn(), onCull: vi.fn(),
    onExport: vi.fn(), onFlag: vi.fn(), onInspect: vi.fn(), onMakeConsistent, onOpenSelected: vi.fn(),
    onRating: vi.fn(), onRemove: vi.fn(), onRename: vi.fn(), onReveal, onSelectShown,
    shown: 5, triggerRef: createRef<HTMLButtonElement>(),
  };
  const { rerender } = render(<ProjectDocumentSelectionToolbar {...props} hidden={1} total={2} />);
  const floating = document.querySelector('[data-project-selection-floating]')!;
  expect(floating.classList).toContain('animate-slide-up-fade');
  const bar = floating.querySelector('[data-project-selection-bar]')!;
  expect(bar.classList).toContain('min-h-10');
  expect(bar.classList).toContain('rounded-floating');
  // One row, in reading order, with no nested groups.
  const order = [...bar.children].map(child => child.getAttribute('aria-label') ?? child.getAttribute('data-project-selection-hairline') ?? child.textContent);
  expect(order).toEqual([
    SELECTION_COPY.clearSelection, PROJECT_SELECTION_INSPECTOR_COPY.title, 'true',
    SELECTION_COPY.selectAll, SELECTION_COPY.ask, SELECTION_COPY.export, SELECTION_COPY.moreLabel,
  ]);
  expect(screen.getByRole('button', { name: PROJECT_SELECTION_INSPECTOR_COPY.title }).textContent).toBe(SELECTION_COPY.selected(2, 1));
  // Ask is the bar's one solid button; nothing else on the bar sits on the dark field inset.
  expect([...bar.querySelectorAll('.bg-ask-action, .bg-action')].map(button => button.textContent)).toEqual([SELECTION_COPY.ask]);
  expect(bar.querySelectorAll('.bg-input, .border-control')).toHaveLength(0);
  expect(screen.queryByRole('button', { name: PROJECT_METHODS_LAUNCH })).toBeNull();

  const more = screen.getByRole('button', { name: SELECTION_COPY.moreLabel });
  await user.click(more);
  const menu = await screen.findByRole('menu', { name: SELECTION_COPY.moreLabel });
  const items = within(menu).getAllByRole('menuitem').map(item => item.textContent);
  expect(items.slice(0, 2)).toEqual([SELECTION_COPY.reveal, PROJECT_METHODS_LAUNCH + SELECTION_COPY.consistencySelectionMinimum]);
  // Three group labels, in order, and the separator sits between the selecting rows and the first photo action.
  const labels = ['Selection', 'Photos', 'Project'].map(word => within(menu).getByText(word));
  const kids = [...menu.children];
  expect(labels.map(label => kids.indexOf(label))).toEqual([...labels.map(label => kids.indexOf(label))].sort((a, b) => a - b));
  expect(kids.indexOf(labels[0]!)).toBeLessThan(kids.indexOf(menu.querySelector('[role="menuitem"]')!));
  const photosLabel = kids.indexOf(labels[1]!);
  expect(kids[photosLabel - 1]!.getAttribute('role')).toBe('separator');
  expect(kids[photosLabel - 2]!.textContent).toBe(SELECTION_COPY.reveal);
  // Below three photos the reason stays visible and is announced with the item.
  const methods = within(menu).getByRole('menuitem', { name: PROJECT_METHODS_LAUNCH });
  expect(methods.getAttribute('aria-disabled')).toBe('true');
  expect(document.getElementById(methods.getAttribute('aria-describedby')!)?.textContent).toBe(SELECTION_COPY.consistencySelectionMinimum);
  await user.click(methods);
  expect(onMakeConsistent).not.toHaveBeenCalled();
  await user.click(within(menu).getByRole('menuitem', { name: SELECTION_COPY.reveal }));
  expect(onReveal).toHaveBeenCalledOnce();
  await user.click(screen.getByRole('button', { name: SELECTION_COPY.selectAll }));
  expect(onSelectShown).toHaveBeenCalledOnce();

  rerender(<ProjectDocumentSelectionToolbar {...props} hidden={0} total={3} />);
  await user.click(more);
  const ready = await screen.findByRole('menuitem', { name: PROJECT_METHODS_LAUNCH });
  expect(ready.getAttribute('aria-disabled')).toBeNull();
  expect(screen.queryByRole('menuitem', { name: SELECTION_COPY.reveal })).toBeNull();
  await user.click(ready);
  expect(onMakeConsistent).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(more);
});

it('offers Select All on the bar while selecting with nothing selected yet', async () => {
  const user = userEvent.setup();
  const onSelectShown = vi.fn();
  render(<ProjectDocumentSelectionToolbar
    busy={false} canExport enabled hidden={0} inspecting={false} inspectionId="inspect"
    inspectionTriggerRef={createRef<HTMLButtonElement>()} isCurrentView={() => true}
    onAddToProject={vi.fn()} onClear={vi.fn()} onCreateProject={vi.fn()} onCull={vi.fn()}
    onExport={vi.fn()} onFlag={vi.fn()} onInspect={vi.fn()} onOpenSelected={vi.fn()}
    onRating={vi.fn()} onRemove={vi.fn()} onRename={vi.fn()} onReveal={vi.fn()}
    onSelectShown={onSelectShown} shown={5} total={0} triggerRef={createRef<HTMLButtonElement>()} />);
  await user.click(screen.getByRole('button', { name: SELECTION_COPY.selectAll }));
  expect(onSelectShown).toHaveBeenCalledOnce();
});

it('keeps export failures visible and exposes their per-photo reasons without a disclosure', () => {
  render(<><ProjectBatchExportStatus view={{ ...view, failed: 1, requested: 2, firstFailure: 'File cannot be read' }} onStop={vi.fn()} />
    <ProjectDocumentSelectionResults {...props} result={{ ...result, outcomes: [{ ...result.outcomes[0], status: 'unconfirmed', reason: 'Read denied' }] }} /></>);
  expect(screen.getByRole('alert').textContent).toBe('File cannot be read');
  expect(screen.getByText('Read denied')).toBeTruthy();
  expect(document.querySelector('details')).toBeNull();
});


it('shows a compact bar for a clean rating batch with Undo, Dismiss, and collapsed Details', () => {
  const onUndo = vi.fn();
  const onDismiss = vi.fn();
  const rating: ProjectDocumentBatchResult = {
    projectId: 'p', operation: { kind: 'rating', value: 5 },
    outcomes: Array.from({ length: 24 }, (_, index) => ({
      target: { id: String(index), title: `Photo ${index}`, sourceKind: 'handle' as const }, status: 'changed' as const,
    })),
  };
  render(<ProjectDocumentSelectionResults {...props} onDismiss={onDismiss} onUndo={onUndo} result={rating} />);
  const region = screen.getByRole('region', { name: SELECTION_COPY.results });
  expect(screen.getByRole('status').textContent).toContain(`${SELECTION_COPY.resultKinds.rating} · ${SELECTION_COPY.ratingValue(5)}`);
  expect(screen.getAllByText('24 changes saved')).toHaveLength(1);
  expect(screen.queryByText(SELECTION_COPY.retryNotice)).toBeNull();
  const details = region.querySelector('details');
  expect(details?.open).toBe(false);
  expect(details?.querySelector('summary')?.textContent).toBe('Details');
  expect(details?.contains(region.querySelector(`ul[aria-label="${SELECTION_COPY.targets}"]`))).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: SELECTION_COPY.undoMarks }));
  expect(onUndo).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: SELECTION_COPY.dismiss }));
  expect(onDismiss).toHaveBeenCalledOnce();
});

it('says only the non-zero counts after a rating, in plain words, with a short retry', () => {
  const rating: ProjectDocumentBatchResult = {
    projectId: 'p', operation: { kind: 'rating', value: 3 },
    outcomes: [
      ...Array.from({ length: 3 }, (_, index) => ({ target: { id: String(index), title: `Photo ${index}`, sourceKind: 'handle' as const }, status: 'changed' as const })),
      { target: { id: 'u', title: 'Photo u', sourceKind: 'handle' }, status: 'unconfirmed' },
    ],
  };
  render(<ProjectDocumentSelectionResults {...props} retryAvailable result={rating} />);
  expect(screen.getByText('3 changes saved · 1 photo to check', { selector: '[role="status"]' })).toBeTruthy();
  expect(screen.queryByText(/\b0 /)).toBeNull();
  expect(screen.getByRole('region', { name: 'Results' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Try Failed Again' })).toBeTruthy();
  expect(screen.getByText('Retries only the photos that failed here and are still in this project.')).toBeTruthy();
  expect(screen.getByText(/Not confirmed; check the project before retrying/)).toBeTruthy();
});

it('joins only non-zero selection counts in their fixed order, and says "0 changes saved" when all are zero', () => {
  expect(SELECTION_COPY.summary(3, 0, 0, 0, 0, 0)).toBe('3 changes saved');
  expect(SELECTION_COPY.summary(0, 2, 0, 1, 0, 0)).toBe('2 photos unchanged · 1 missing project');
  expect(SELECTION_COPY.summary(1, 1, 1, 1, 1, 1)).toBe('1 change saved · 1 photo unchanged · 1 photo to check · 1 missing project · 1 photo not processed · 1 photo sent to your browser downloads');
  expect(SELECTION_COPY.summary(0, 0, 0, 0, 0, 0)).toBe('0 changes saved');
  expect(SELECTION_COPY.missing).toBe('Project no longer exists; the rest were skipped');
});

it('keeps Ask progress in one line with a real Stop action', () => {
  const stop = vi.fn();
  render(<ProjectBatchExportStatus compact view={{ ...view, phase: 'running', processed: 1, requested: 1, current: { id: 'next', title: 'Next photo' } }} onStop={stop} />);
  expect(screen.getByText(COPY.runningLine(1, 3, undefined))).toBeTruthy();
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
  expect(screen.getByText(SELECTION_COPY.deliverySummary(1, 1, 1), { selector: '[role="status"]' })).toBeTruthy();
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
  expect(screen.getByText(SELECTION_COPY.deliverySummary(3, 0, 0), { selector: '[role="status"]' })).toBeTruthy();
});

it('names the folder on a clean folder export, and says the chosen folder when it has no name', () => {
  const written: ProjectDocumentBatchResult = { ...result, exportDelivery: 'folder',
    outcomes: result.outcomes.map(outcome => ({ ...outcome, status: 'written' })) };
  const { rerender } = render(<ProjectDocumentSelectionResults {...props} result={{ ...written, exportFolderName: 'Catalogue-2026' }} />);
  expect(screen.getByText('3 photos saved to “Catalogue-2026”')).toBeTruthy();
  rerender(<ProjectDocumentSelectionResults {...props} result={written} />);
  expect(screen.getByText('3 photos saved to the chosen folder')).toBeTruthy();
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
  expect(screen.getByText(SELECTION_COPY.deliverySummary(200, 0, 1), { selector: '[role="status"]' })).toBeTruthy();
});

it.each([[1, PROJECT_GRID_COPY.renameMenuOne], [3, PROJECT_GRID_COPY.renameMenu]])('labels the rename action for %i selected photos', async (total, label) => {
  const user = userEvent.setup();
  render(<ProjectDocumentSelectionToolbar
    busy={false} canExport enabled hidden={0} inspecting={false} inspectionId="inspect"
    inspectionTriggerRef={createRef<HTMLButtonElement>()} isCurrentView={() => true}
    onAddToProject={vi.fn()} onAskSet={vi.fn()} onClear={vi.fn()} onCreateProject={vi.fn()} onCull={vi.fn()}
    onExport={vi.fn()} onFlag={vi.fn()} onInspect={vi.fn()} onOpenSelected={vi.fn()}
    onRating={vi.fn()} onRemove={vi.fn()} onRename={vi.fn()} onReveal={vi.fn()}
    onSelectShown={vi.fn()} shown={5} total={total} triggerRef={createRef<HTMLButtonElement>()} />);
  await user.click(screen.getByRole('button', { name: SELECTION_COPY.moreLabel }));
  expect(await screen.findByRole('menuitem', { name: label })).toBeTruthy();
  expect(label).toBe(total === 1 ? 'Rename Photo…' : 'Rename Photos…');
});
