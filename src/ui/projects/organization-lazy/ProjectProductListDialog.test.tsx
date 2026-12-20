// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import userEvent from '@testing-library/user-event';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as encode from '@/lib/export/encode';
import { loadProject, saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';

import { productListParseErrorMessage, PROJECT_PRODUCT_LIST_COPY as COPY } from './projectProductListCopy';
import {
  absentProductsCsvFileName,
  formatAbsentProductsCsv,
  formatAbsentProductsText,
  ProjectProductListDialog,
} from './ProjectProductListDialog';

function seedProject(): LibraryProject {
  return {
    id: 'cat-dialog',
    name: 'Shop Catalogue',
    createdAt: 1_000,
    updatedAt: 1_000,
    documents: [
      {
        id: 'doc-img',
        title: '09-deluxe-post-custom-shot.jpg',
        width: 320,
        height: 320,
        layerCount: 1,
        thumbnail: null,
        addedAt: 998,
        source: { kind: 'snapshot', tileDocumentId: 'tile-img' },
      },
      {
        id: 'doc-stem',
        title: '63362BL-A',
        width: 320,
        height: 320,
        layerCount: 1,
        thumbnail: null,
        addedAt: 999,
        source: { kind: 'snapshot', tileDocumentId: 'tile-stem' },
      },
      {
        id: 'doc-1',
        title: '01-61362GY-A_f1',
        width: 320,
        height: 320,
        layerCount: 1,
        thumbnail: null,
        addedAt: 1_000,
        source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
      },
      {
        id: 'doc-prefixed',
        title: '12-3700.jpg',
        width: 320,
        height: 320,
        layerCount: 1,
        thumbnail: null,
        addedAt: 1_000,
        source: { kind: 'snapshot', tileDocumentId: 'tile-prefixed' },
      },
      {
        id: 'doc-2',
        title: '20-S-61362GY-A_f3',
        width: 320,
        height: 320,
        layerCount: 1,
        thumbnail: null,
        addedAt: 1_001,
        source: { kind: 'snapshot', tileDocumentId: 'tile-2' },
      },
      {
        id: 'doc-3',
        title: '67-band-room-1',
        width: 1600,
        height: 1200,
        layerCount: 1,
        thumbnail: null,
        addedAt: 1_002,
        source: { kind: 'snapshot', tileDocumentId: 'tile-3' },
      },
    ],
  };
}

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const project = seedProject();
  await saveProject(project);
  useLibraryStore.setState({ hydrated: true, projects: [project] });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ProjectProductListDialog', () => {
  it('ticks exact filename and stem matches by default, separates SKU-contained-in-name rows for scanning, and saves only ticked or chosen rows', async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const project = useLibraryStore.getState().projects[0]!;

    render(
      <TooltipPrimitive.Provider>
        <ProjectProductListDialog
          busy={false}
          onClose={onClose}
          onSaved={onSaved}
          open={true}
          project={project}
          reserveWork={() => ({ current: () => true, finish: () => undefined })}
        />
      </TooltipPrimitive.Provider>,
    );

    const csv = [
      'Handle,Title,Variant SKU,Image Src,Image Position',
      'custom-pedestal,Deluxe Mailbox Post,MB-POST-09,https://shop.example/files/09-deluxe-post-custom-shot.jpg?v=2,2',
      'std-locker-blue,Standard Metal Locker Blue,63362BL-A,,',
      'std-locker-gray,Standard Metal Locker Gray,61362GY-A,,',
      'locker-3700,Single Tier Locker 3700,3700,,',
      'sloping-locker-gray,Sloping Hood Locker Gray,S-61362GY-A,,',
      'absent-locker-tan,Standard Metal Locker Tan,62362TN-A,,',
    ].join('\n');

    const input = document.querySelector<HTMLInputElement>('[data-product-list-file-input="true"]')!;
    const file = new File([csv], 'shopify-products.csv', { type: 'text/csv' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText(COPY.matchedHeading(2))).toBeTruthy();
    });
    expect(screen.getByText(COPY.localStorageNote)).toBeTruthy();
    expect(screen.getByText(COPY.containedSkuHeading(2))).toBeTruthy();
    expect(screen.getByText(COPY.ambiguousHeading(1))).toBeTruthy();
    expect(screen.getByText(COPY.unmatchedHeading(1))).toBeTruthy();
    expect(screen.getByText(COPY.absentHeading(1))).toBeTruthy();
    expect(document.querySelector('[data-product-list-absent="true"]')).not.toBeNull();

    // Exact filename and stem-equals rows are ticked by default; contained-SKU and index-prefixed rows start unticked in their own group.
    const imgCheck = screen.getByRole<HTMLInputElement>('checkbox', {
      name: COPY.includeMatchLabel('09-deluxe-post-custom-shot.jpg', 'MB-POST-09'),
    });
    const stemCheck = screen.getByRole<HTMLInputElement>('checkbox', {
      name: COPY.includeMatchLabel('63362BL-A', '63362BL-A'),
    });
    const containedCheck = screen.getByRole<HTMLInputElement>('checkbox', {
      name: COPY.includeMatchLabel('01-61362GY-A_f1', '61362GY-A'),
    });
    const prefixedCheck = screen.getByRole<HTMLInputElement>('checkbox', {
      name: COPY.includeMatchLabel('12-3700.jpg', '3700'),
    });
    expect(imgCheck.getAttribute('data-product-list-check')).toBe('doc-img');
    expect(stemCheck.getAttribute('data-product-list-check')).toBe('doc-stem');
    expect(containedCheck.getAttribute('data-product-list-check')).toBe('doc-1');
    expect(prefixedCheck.getAttribute('data-product-list-check')).toBe('doc-prefixed');
    expect(imgCheck.checked).toBe(true);
    expect(stemCheck.checked).toBe(true);
    expect(containedCheck.checked).toBe(false);
    expect(prefixedCheck.checked).toBe(false);
    expect(screen.getByRole('button', { name: COPY.confirmSave(2) })).toBeTruthy();

    // Untick the stem match so it will not be saved, and tick the contained-SKU match after scanning.
    fireEvent.click(stemCheck);
    expect(stemCheck.checked).toBe(false);
    expect(screen.getByRole('button', { name: COPY.confirmSave(1) })).toBeTruthy();

    // Clicking the card content inside the kit Checkbox label toggles the match too.
    fireEvent.click(screen.getByText('Standard Metal Locker Gray'));
    expect(containedCheck.checked).toBe(true);

    // Nothing is persisted while reviewing.
    const beforeConfirm = await loadProject('cat-dialog');
    expect(beforeConfirm?.documents.every((doc) => doc.product === undefined)).toBe(true);

    // Pick the sloping-hood SKU for the ambiguous photo.
    // The shared Select is a Radix listbox: open it and choose the sloping-hood option.
    Element.prototype.scrollIntoView = () => undefined;
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.releasePointerCapture = () => undefined;
    const pickCombobox = screen.getByRole('combobox', { name: COPY.pickLabel('20-S-61362GY-A_f3') });
    // A 44px touch target on coarse pointers, and the product-list pick hook, both survive the Select swap.
    expect(pickCombobox.className).toContain('[@media(pointer:coarse)]:min-h-11');
    expect(pickCombobox.closest('[data-product-list-pick]')).not.toBeNull();
    // Unselected ambiguous rows display the "Choose a product…" placeholder on the Select trigger.
    expect(pickCombobox.textContent?.trim()).toBe(COPY.pickPlaceholder);
    await userEvent.click(pickCombobox);
    await userEvent.click(await screen.findByRole('option', { name: /sloping/i }));
    expect(screen.getByRole('button', { name: COPY.confirmSave(3) })).toBeTruthy();

    // Re-selecting the placeholder clears the choice back to unassigned without inflating the save count.
    await userEvent.click(pickCombobox);
    await userEvent.click(await screen.findByRole('option', { name: COPY.pickPlaceholder }));
    expect(pickCombobox.textContent?.trim()).toBe(COPY.pickPlaceholder);
    expect(screen.getByRole('button', { name: COPY.confirmSave(2) })).toBeTruthy();

    // Pick the sloping-hood SKU again before saving.
    await userEvent.click(pickCombobox);
    await userEvent.click(await screen.findByRole('option', { name: /sloping/i }));

    const confirmButton = screen.getByRole('button', { name: COPY.confirmSave(3) });
    fireEvent.click(confirmButton);

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);

    const afterConfirm = await loadProject('cat-dialog');
    const byId = new Map(afterConfirm?.documents.map((doc) => [doc.id, doc.product]));
    expect(byId.get('doc-img')).toEqual({
      sku: 'MB-POST-09',
      handle: 'custom-pedestal',
      title: 'Deluxe Mailbox Post',
      imagePosition: 2,
    });
    expect(byId.get('doc-stem')).toBeUndefined();
    expect(byId.get('doc-1')).toEqual({
      sku: '61362GY-A',
      handle: 'std-locker-gray',
      title: 'Standard Metal Locker Gray',
    });
    expect(byId.get('doc-prefixed')).toBeUndefined();
    expect(byId.get('doc-2')).toEqual({
      sku: 'S-61362GY-A',
      handle: 'sloping-locker-gray',
      title: 'Sloping Hood Locker Gray',
    });
    expect(byId.get('doc-3')).toBeUndefined();
  });

  it('hides sections whose match count is 0', async () => {
    const base = useLibraryStore.getState().projects[0]!;
    const fourPhotoProject: LibraryProject = {
      ...base,
      documents: base.documents.filter((doc) => doc.id !== 'doc-3' && doc.id !== 'doc-prefixed'),
    };
    await saveProject(fourPhotoProject);
    useLibraryStore.setState({ hydrated: true, projects: [fourPhotoProject] });

    render(
      <TooltipPrimitive.Provider>
        <ProjectProductListDialog
          busy={false}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          open={true}
          project={fourPhotoProject}
          reserveWork={() => ({ current: () => true, finish: () => undefined })}
        />
      </TooltipPrimitive.Provider>,
    );

    const input = document.querySelector<HTMLInputElement>('[data-product-list-file-input="true"]')!;
    const allMatchedCsv = [
      'Handle,Title,Variant SKU,Image Src,Image Position',
      'custom-pedestal,Deluxe Mailbox Post,MB-POST-09,https://shop.example/files/09-deluxe-post-custom-shot.jpg?v=2,2',
      'std-locker-blue,Standard Metal Locker Blue,63362BL-A,,',
      'std-locker-gray,Standard Metal Locker Gray,61362GY-A,,',
      'sloping-locker-gray,Sloping Hood Locker Gray,S-61362GY-A,,',
    ].join('\n');
    fireEvent.change(input, { target: { files: [new File([allMatchedCsv], 'products.csv', { type: 'text/csv' })] } });

    await waitFor(() => expect(screen.getByText(COPY.matchedHeading(2))).toBeTruthy());
    expect(screen.getByText(COPY.containedSkuHeading(1))).toBeTruthy();
    expect(screen.getByText(COPY.ambiguousHeading(1))).toBeTruthy();
    expect(screen.queryByText(COPY.unmatchedHeading(0))).toBeNull();
    expect(document.querySelector('[data-product-list-group="unmatched"]')).toBeNull();

    // Now upload a CSV that matches nothing: only the unmatched section should show.
    const noMatchCsv = ['Handle,Title,Variant SKU', 'unmatched-sku,Other Item,OTHER-999'].join('\n');
    fireEvent.change(input, { target: { files: [new File([noMatchCsv], 'other.csv', { type: 'text/csv' })] } });

    await waitFor(() => expect(screen.getByText(COPY.unmatchedHeading(4))).toBeTruthy());
    expect(screen.queryByText(COPY.matchedHeading(0))).toBeNull();
    expect(document.querySelector('[data-product-list-group="matched"]')).toBeNull();
    expect(screen.queryByText(COPY.ambiguousHeading(0))).toBeNull();
    expect(document.querySelector('[data-product-list-group="ambiguous"]')).toBeNull();
    expect(document.querySelector('[data-product-list-group="sku-in-name"]')).toBeNull();
  });

  it('says plainly when a chosen file is not a product list', async () => {
    const project = useLibraryStore.getState().projects[0]!;
    render(
      <TooltipPrimitive.Provider>
        <ProjectProductListDialog
          busy={false}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          open={true}
          project={project}
          reserveWork={() => ({ current: () => true, finish: () => undefined })}
        />
      </TooltipPrimitive.Provider>,
    );

    const input = document.querySelector<HTMLInputElement>('[data-product-list-file-input="true"]')!;
    const badFile = new File(['Order ID,Total\n1001,59.99\n'], 'orders.csv', { type: 'text/csv' });
    fireEvent.change(input, { target: { files: [badFile] } });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(productListParseErrorMessage('not-product-list'));
  });
  describe('when saving changes nothing', () => {
    const CSV = [
      'Handle,Title,Variant SKU,Image Src,Image Position',
      'custom-pedestal,Deluxe Mailbox Post,MB-POST-09,https://shop.example/files/09-deluxe-post-custom-shot.jpg?v=2,2',
    ].join('\n');

    async function openWithMatch() {
      const onSaved = vi.fn();
      const onClose = vi.fn();
      const project = useLibraryStore.getState().projects[0]!;
      render(
        <TooltipPrimitive.Provider>
          <ProjectProductListDialog
            busy={false}
            onClose={onClose}
            onSaved={onSaved}
            open={true}
            project={project}
            reserveWork={() => ({ current: () => true, finish: () => undefined })}
          />
        </TooltipPrimitive.Provider>,
      );
      const input = document.querySelector<HTMLInputElement>('[data-product-list-file-input="true"]')!;
      fireEvent.change(input, { target: { files: [new File([CSV], 'products.csv', { type: 'text/csv' })] } });
      await waitFor(() => expect(screen.getByText(COPY.matchedHeading(1))).toBeTruthy());
      return { onSaved, onClose };
    }

    it('keeps the dialog open and says the photos already have these details', async () => {
      const project = useLibraryStore.getState().projects[0]!;
      await saveProject({
        ...project,
        documents: project.documents.map((doc) =>
          doc.id === 'doc-img'
            ? { ...doc, product: { sku: 'MB-POST-09', handle: 'custom-pedestal', title: 'Deluxe Mailbox Post', imagePosition: 2 } }
            : doc,
        ),
      });
      const { onSaved, onClose } = await openWithMatch();
      fireEvent.click(screen.getByRole('button', { name: COPY.confirmSave(1) }));
      await waitFor(() => expect(screen.getByText(COPY.alreadySaved)).toBeTruthy());
      expect(screen.queryByText(COPY.saveConflict)).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
      expect(onSaved).not.toHaveBeenCalled();
    });

    it('keeps the dialog open and shows the conflict when the project was replaced', async () => {
      const { onSaved, onClose } = await openWithMatch();
      const project = useLibraryStore.getState().projects[0]!;
      await saveProject({ ...project, createdAt: 2_000 });
      fireEvent.click(screen.getByRole('button', { name: COPY.confirmSave(1) }));
      await waitFor(() => expect(screen.getByText(COPY.saveConflict)).toBeTruthy());
      expect(screen.queryByText(COPY.alreadySaved)).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
      expect(onSaved).not.toHaveBeenCalled();
    });
  });

  it('copies and downloads all missing SKUs beyond 50, expands the list, and selects unmatched photos', async () => {
    const onSelectUnmatched = vi.fn();
    const onClose = vi.fn();
    const saveSpy = vi.spyOn(encode, 'saveTextFile').mockImplementation(() => undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const project = useLibraryStore.getState().projects[0]!;
    render(
      <TooltipPrimitive.Provider>
        <ProjectProductListDialog
          busy={false}
          onClose={onClose}
          onSaved={vi.fn()}
          onSelectUnmatched={onSelectUnmatched}
          open={true}
          project={project}
          reserveWork={() => ({ current: () => true, finish: () => undefined })}
        />
      </TooltipPrimitive.Provider>,
    );

    const absentRows = Array.from({ length: 55 }, (_, index) => {
      const n = String(index + 1).padStart(2, '0');
      return `missing-handle-${n},"Locker, Model ${n}",MISS-${n},,`;
    });
    const csv = [
      'Handle,Title,Variant SKU,Image Src,Image Position',
      'std-locker-blue,Standard Metal Locker Blue,63362BL-A,,',
      ...absentRows,
    ].join('\n');

    const input = document.querySelector<HTMLInputElement>('[data-product-list-file-input="true"]')!;
    fireEvent.change(input, { target: { files: [new File([csv], 'products.csv', { type: 'text/csv' })] } });

    await waitFor(() => expect(screen.getByText(COPY.absentHeading(55))).toBeTruthy());

    // Initially capped at 50 rows with Show All button.
    const absentContainer = document.querySelector('[data-product-list-absent="true"]')!;
    expect(absentContainer.querySelectorAll('li')).toHaveLength(50);
    fireEvent.click(screen.getByRole('button', { name: COPY.showMore(50, 55) }));
    expect(absentContainer.querySelectorAll('li')).toHaveLength(55);

    // Copy SKUs copies all 55 SKUs, not just the first 50.
    fireEvent.click(document.querySelector('[data-product-list-copy-absent="true"]')!);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copiedLines = (writeText.mock.calls[0]?.[0] as string).split('\n');
    expect(copiedLines).toHaveLength(55);
    expect(copiedLines[0]).toBe('MISS-01');
    expect(copiedLines[54]).toBe('MISS-55');
    expect(document.querySelector('[data-product-list-absent-status="true"]')?.textContent).toBe('Copied 55 missing SKUs.');

    // Clipboard failure shows fallback copy instead of throwing.
    writeText.mockRejectedValueOnce(new Error('denied'));
    fireEvent.click(document.querySelector('[data-product-list-copy-absent="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-product-list-absent-status="true"]')?.textContent)
        .toBe('Couldn’t copy to the clipboard. Use Download CSV instead.');
    });

    // Download CSV exports all 55 rows locally via saveTextFile.
    fireEvent.click(document.querySelector('[data-product-list-download-absent="true"]')!);
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy.mock.calls[0]?.[0]).toBe('shop-catalogue-missing-skus.csv');
    expect(saveSpy.mock.calls[0]?.[2]).toBe('text/csv;charset=utf-8');
    const csvLines = (saveSpy.mock.calls[0]?.[1] as string).trim().split('\n');
    expect(csvLines).toHaveLength(56);
    expect(csvLines[0]).toBe('sku,handle,title');
    expect(csvLines[1]).toBe('MISS-01,missing-handle-01,"Locker, Model 01"');
    expect(csvLines[55]).toBe('MISS-55,missing-handle-55,"Locker, Model 55"');

    // Select Unmatched selects every unmatched photo and closes the dialog.
    fireEvent.click(document.querySelector('[data-product-list-select-unmatched="true"]')!);
    expect(onSelectUnmatched).toHaveBeenCalledExactlyOnceWith(['doc-img', 'doc-1', 'doc-prefixed', 'doc-2', 'doc-3']);
    expect(onClose).toHaveBeenCalledTimes(1);
    saveSpy.mockRestore();
  });

  it('formats missing-SKU text and formula-safe CSV cleanly', () => {
    const candidates = [
      { key: '1', sku: '62362TN-A', handle: 'locker-tan', title: 'Tan "Deluxe", 12"', images: [] },
      { key: '2', sku: '=HYPERLINK("x")', handle: 'bad-formula', title: '+Sum', images: [] },
      { key: '3', handle: 'handle-only', images: [] },
    ];
    expect(formatAbsentProductsText(candidates)).toBe('62362TN-A\n=HYPERLINK("x")\nhandle-only');
    expect(formatAbsentProductsCsv(candidates)).toBe(
      [
        'sku,handle,title',
        '62362TN-A,locker-tan,"Tan ""Deluxe"", 12"""',
        '"\'=HYPERLINK(""x"")",bad-formula,"\'+Sum"',
        ',handle-only,',
        '',
      ].join('\n'),
    );
    expect(absentProductsCsvFileName('Spring / Fall 2026')).toBe('spring-fall-2026-missing-skus.csv');
    expect(absentProductsCsvFileName('   ')).toBe('project-missing-skus.csv');
  });
});
