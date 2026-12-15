// @vitest-environment jsdom
// The product-list dialog and its saved notice keep their own buttons focusable while they write.
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { saveProject } from '@/lib/library/libraryDb';
import {
  saveProjectProductListMatches,
  undoProjectProductListMatches,
  type ProductListSaveReceipt,
} from '@/lib/library/organization-lazy/productListMatch';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';

import { PROJECT_PRODUCT_LIST_COPY as COPY } from './projectProductListCopy';
import { ProjectProductListDialog, ProjectProductListSavedNotice } from './ProjectProductListDialog';

const hold = vi.hoisted(() => ({ failSave: null as (() => void) | null, failUndo: null as (() => void) | null }));
vi.mock('@/lib/library/organization-lazy/productListMatch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/organization-lazy/productListMatch')>()),
  saveProjectProductListMatches: vi.fn(() => new Promise((_resolve, reject) => { hold.failSave = () => reject(new Error('interrupted')); })),
  undoProjectProductListMatches: vi.fn(() => new Promise((_resolve, reject) => { hold.failUndo = () => reject(new Error('interrupted')); })),
}));

function doc(id: string, title: string) {
  return { id, title, width: 320, height: 320, layerCount: 1, thumbnail: null, addedAt: 1_000, source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}` } };
}
const project: LibraryProject = {
  id: 'busy-list', name: 'Catalogue', createdAt: 1_000, updatedAt: 1_000,
  documents: [doc('doc-stem', '63362BL-A'), doc('doc-1', '01-61362GY-A_f1')],
};

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await saveProject(project);
  useLibraryStore.setState({ hydrated: true, projects: [project] });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); hold.failSave = null; hold.failUndo = null; });

function expectRefusing(button: HTMLElement) {
  expect((button as HTMLButtonElement).disabled).toBe(false);
  expect(button.getAttribute('aria-disabled')).toBe('true');
}

describe('product list busy controls', () => {
  it('keeps Cancel, Choose Another CSV and both Select All buttons focusable while saving, and none of them act', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <TooltipPrimitive.Provider>
        <ProjectProductListDialog busy={false} onClose={onClose} onSaved={vi.fn()} open={true} project={project}
          reserveWork={() => ({ current: () => true, finish: () => undefined })} />
      </TooltipPrimitive.Provider>,
    );
    const input = document.querySelector<HTMLInputElement>('[data-product-list-file-input="true"]')!;
    const csv = ['Handle,Title,Variant SKU', 'blue,Locker Blue,63362BL-A', 'gray,Locker Gray,61362GY-A'].join('\n');
    fireEvent.change(input, { target: { files: [new File([csv], 'products.csv', { type: 'text/csv' })] } });
    await screen.findByText(COPY.matchedHeading(1));
    const stemCheck = screen.getByRole<HTMLInputElement>('checkbox', {
      name: COPY.includeMatchLabel('63362BL-A', '63362BL-A'),
    });
    const containedCheck = screen.getByRole<HTMLInputElement>('checkbox', {
      name: COPY.includeMatchLabel('01-61362GY-A_f1', '61362GY-A'),
    });
    expect(stemCheck.getAttribute('data-product-list-check')).toBe('doc-stem');
    expect(containedCheck.getAttribute('data-product-list-check')).toBe('doc-1');
    expect(stemCheck.checked).toBe(true);
    expect(containedCheck.checked).toBe(false);

    const confirm = document.querySelector<HTMLButtonElement>('[data-product-list-confirm="true"]')!;
    await user.click(confirm);
    await screen.findByText(COPY.saving);
    expect(saveProjectProductListMatches).toHaveBeenCalledTimes(1);

    const pick = vi.spyOn(input, 'click');
    const cancel = screen.getByRole('button', { name: COPY.cancel });
    const choose = screen.getByRole('button', { name: COPY.chooseAnotherFile });
    const toggleMatched = document.querySelector<HTMLButtonElement>('[data-product-list-toggle-group="matched"]')!;
    const toggleContained = document.querySelector<HTMLButtonElement>('[data-product-list-toggle-group="sku-in-name"]')!;
    for (const button of [cancel, choose, toggleMatched, toggleContained]) {
      button.focus();
      expectRefusing(button);
      await user.click(button);
      await user.keyboard('{Enter}');
      expect(document.activeElement).toBe(button);
    }
    expect(onClose).not.toHaveBeenCalled();
    expect(pick).not.toHaveBeenCalled();
    expect(stemCheck.disabled).toBe(true);
    expect(containedCheck.disabled).toBe(true);
    expect(stemCheck.closest('label')?.hasAttribute('data-disabled')).toBe(true);
    expect(stemCheck.checked).toBe(true);
    expect(containedCheck.checked).toBe(false);
    expect(saveProjectProductListMatches).toHaveBeenCalledTimes(1);

    await act(async () => { hold.failSave!(); });
    await screen.findByText(COPY.saveFailed);
    expect(stemCheck.disabled).toBe(false);
    expect(containedCheck.disabled).toBe(false);
    expect(stemCheck.closest('label')?.hasAttribute('data-disabled')).toBe(false);
    for (const button of [cancel, choose, toggleMatched, toggleContained]) expect(button.getAttribute('aria-disabled')).toBeNull();
    await user.click(toggleContained);
    expect(containedCheck.checked).toBe(true);
    await user.click(cancel);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps Undo and Dismiss focusable while undoing, and neither undoes twice nor dismisses', async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    const receipt = { projectId: project.id, createdAt: project.createdAt, changes: [] } as unknown as ProductListSaveReceipt;
    const props = { count: 1, onDismiss, receipt, reserveWork: () => ({ current: () => true, finish: () => undefined }) };
    const view = render(<ProjectProductListSavedNotice {...props} busy={false} />);
    const undo = screen.getByRole('button', { name: COPY.undo });
    await user.click(undo);
    expect(undoProjectProductListMatches).toHaveBeenCalledTimes(1);
    // The parent's project-wide busy flag also turns on for this undo's reservation.
    view.rerender(<ProjectProductListSavedNotice {...props} busy={true} />);
    expect(document.activeElement).toBe(undo);
    expectRefusing(undo);
    await user.click(undo);
    await user.keyboard('{Enter}');
    expect(undoProjectProductListMatches).toHaveBeenCalledTimes(1);

    const dismiss = screen.getByRole('button', { name: COPY.dismiss });
    expectRefusing(dismiss);
    await user.click(dismiss);
    expect(document.activeElement).toBe(dismiss);
    expect(onDismiss).not.toHaveBeenCalled();

    view.rerender(<ProjectProductListSavedNotice {...props} busy={false} />);
    await act(async () => { hold.failUndo!(); });
    await screen.findByText(COPY.undoFailed);
    await waitFor(() => expect(undo.getAttribute('aria-disabled')).toBeNull());
    expect(dismiss.getAttribute('aria-disabled')).toBeNull();
    await user.click(dismiss);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
