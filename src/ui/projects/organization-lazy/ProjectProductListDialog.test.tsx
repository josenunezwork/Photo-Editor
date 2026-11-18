// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadProject, saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';

import { productListParseErrorMessage, PROJECT_PRODUCT_LIST_COPY as COPY } from './projectProductListCopy';
import { ProjectProductListDialog } from './ProjectProductListDialog';

function seedProject(): LibraryProject {
  return {
    id: 'cat-dialog',
    name: 'Shop Catalogue',
    createdAt: 1_000,
    updatedAt: 1_000,
    documents: [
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
  it('shows Matched, More than one possible product, and No product found groups, writes nothing until confirmed, and saves chosen products', async () => {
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
      'std-locker-gray,Standard Metal Locker Gray,61362GY-A,,',
      'sloping-locker-gray,Sloping Hood Locker Gray,S-61362GY-A,,',
      'absent-locker-tan,Standard Metal Locker Tan,62362TN-A,,',
    ].join('\n');

    const input = document.querySelector<HTMLInputElement>('[data-product-list-file-input="true"]')!;
    const file = new File([csv], 'shopify-products.csv', { type: 'text/csv' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText(COPY.matchedHeading(1))).toBeTruthy();
    });
    expect(screen.getByText(COPY.ambiguousHeading(1))).toBeTruthy();
    expect(screen.getByText(COPY.unmatchedHeading(1))).toBeTruthy();
    expect(screen.getByText(COPY.absentHeading(1))).toBeTruthy();

    // Nothing is persisted while reviewing.
    const beforeConfirm = await loadProject('cat-dialog');
    expect(beforeConfirm?.documents.every((doc) => doc.product === undefined)).toBe(true);

    // Pick the sloping-hood SKU for the ambiguous photo.
    const select = screen.getByLabelText(COPY.pickLabel('20-S-61362GY-A_f3')) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 's-61362gy-a::sloping-locker-gray' } });

    const confirmButton = screen.getByRole('button', { name: COPY.confirmSave(2) });
    fireEvent.click(confirmButton);

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);

    const afterConfirm = await loadProject('cat-dialog');
    expect(afterConfirm?.documents[0]?.product).toEqual({
      sku: '61362GY-A',
      handle: 'std-locker-gray',
      title: 'Standard Metal Locker Gray',
    });
    expect(afterConfirm?.documents[1]?.product).toEqual({
      sku: 'S-61362GY-A',
      handle: 'sloping-locker-gray',
      title: 'Sloping Hood Locker Gray',
    });
    expect(afterConfirm?.documents[2]?.product).toBeUndefined();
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
});
