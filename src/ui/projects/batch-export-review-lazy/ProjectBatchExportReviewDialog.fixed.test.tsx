// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BATCH_EXPORT_SETTINGS_STORAGE_KEY } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROJECT_BATCH_EXPORT_COPY as PROJECT_COPY } from '@/ui/projects/projectBatchExportCopy';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { EXPORT_RECORD_COPY as GAP } from './export-record/exportRecordCopy';
import { ProjectBatchExportReviewDialog, type ProjectBatchExportReviewDialogProps } from './ProjectBatchExportReviewDialog';

const photo = (id: string): LibraryDocumentRef => ({
  id, title: `${id}.png`, width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
  // Kept and fixed photos both carry the saved version their result or fix wrote.
  ...(id.startsWith('k') || id.startsWith('f')
    ? { versions: [{ id: `${id}-v`, tileDocumentId: `old-${id}`, savedAt: 2, estimatedBytes: 8, revisionAtSave: 1 }] } : {}),
});
const universe = ['k1', 'k2', 'n1', 'r1', 'f1', 'f2'].map(photo);
// A hand-fixed photo has a new head, so the saved look ledgers read it as untouched.
const states = new Map<string, 'kept' | 'needs-check' | 'ready'>([['k1', 'kept'], ['k2', 'kept'], ['n1', 'needs-check'], ['r1', 'ready']]);
const fixed = new Set(['f1', 'f2']);
const shell = { scope: PROJECT_COPY.lookScope('White Catalogue'), onCancel: vi.fn(), open: true, projectName: 'Catalogue' } as const;

function renderLookExport(props: Partial<ProjectBatchExportReviewDialogProps> = {}) {
  const onConfirm = vi.fn();
  const view = render(<ProjectBatchExportReviewDialog {...shell} documents={universe.slice(0, 2)} namingUniverse={universe}
    lookName="White Catalogue" lookStates={states} lookStatus="ready" onConfirm={onConfirm} {...props} />,
  { wrapper: TooltipPrimitive.Provider });
  return { onConfirm, view };
}

const fixedCheckbox = (count: number) => screen.queryByRole<HTMLInputElement>('checkbox', { name: COPY.includeFixedLabel(count) });

beforeEach(() => {
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  cleanup();
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
});

describe('fixed photos in the kept-look export', () => {
  it('exports exactly as before when nothing is fixed', async () => {
    const without = renderLookExport();
    const before = screen.getByRole('dialog').textContent;
    await userEvent.setup().click(screen.getByRole('button', { name: COPY.confirm(2) }));
    cleanup();
    const empty = renderLookExport({ fixedPhotoIds: new Set() });
    expect(screen.getByRole('dialog').textContent).toBe(before);
    expect(fixedCheckbox(0)).toBeNull();
    expect(document.body.textContent).toContain('4 left out: 1 still needs you, 1 ready but not kept, 2 not chosen');
    await userEvent.setup().click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(empty.onConfirm.mock.calls).toEqual(without.onConfirm.mock.calls);
    expect(empty.onConfirm.mock.calls[0]?.[0].documents).toEqual(universe.slice(0, 2));
  });

  it('includes fixed photos by default after the kept photos', async () => {
    const { onConfirm } = renderLookExport({ fixedPhotoIds: fixed });
    expect(fixedCheckbox(2)?.checked).toBe(true);
    expect(document.body.textContent).toContain('2 left out: 1 still needs you, 1 ready but not kept');
    expect(document.body.textContent).not.toContain('you fixed are turned off');
    await userEvent.setup().click(screen.getByRole('button', { name: COPY.zip(4) }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      documents: [universe[0], universe[1], universe[4], universe[5]],
    }));
  });

  it('names the fixed photos as left out when the person turns them off', async () => {
    const { onConfirm } = renderLookExport({ fixedPhotoIds: fixed });
    const user = userEvent.setup();
    await user.click(fixedCheckbox(2)!);
    expect(document.body.textContent).toContain('4 left out: 1 still needs you, 1 ready but not kept, 2 not chosen');
    await user.click(screen.getByRole('button', { name: GAP.show }));
    expect(within(document.querySelector<HTMLElement>('[data-batch-export-gap-line="not-in-export"]')!).getAllByRole('group').map(group => group.textContent))
      .toEqual(['Need you · 1n1.png', 'Ready, not kept · 1r1.png', 'Not chosen · 2f1.pngf2.png']);
    await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ documents: universe.slice(0, 2) }));
  });

  it('never offers a fixed photo that is already kept or already included, nor outside the kept-look export', () => {
    renderLookExport({ fixedPhotoIds: new Set(['k1', 'f1']) });
    expect(fixedCheckbox(1)).toBeTruthy();
    cleanup();
    render(<ProjectBatchExportReviewDialog {...shell} scope={PROJECT_COPY.photoScopes.all} documents={universe}
      lookStates={states} lookStatus="ready" fixedPhotoIds={fixed} onConfirm={vi.fn()}
      scopeOptions={[{ id: 'all', documents: universe }]} />, { wrapper: TooltipPrimitive.Provider });
    expect(screen.queryByRole('checkbox', { name: /you fixed/ })).toBeNull();
  });
});
