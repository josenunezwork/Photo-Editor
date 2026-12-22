// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { ProjectProductFamiliesGrid } from './ProjectProductFamiliesGrid';
import { PRODUCT_FAMILY_COPY } from './productFamilyCopy';

vi.mock('@/ui/projects/ProjectGridThumbnail', () => ({
  ProjectGridThumbnail: ({ photo }: { photo: LibraryDocumentRef }) => createElement('span', { 'data-testid': `thumb-${photo.id}` }),
}));

vi.mock('./projectFamilyScan', () => ({
  cachedProductShape: vi.fn(() => null),
  scanProjectFamilyShapes: vi.fn(async () => new Map()),
}));

function makePhoto(id: string, title: string): LibraryDocumentRef {
  return {
    id,
    title,
    width: 1000,
    height: 1000,
    layerCount: 1,
    thumbnail: `library-thumb://proj/${id}?rev=r1`,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
  };
}

function renderGrid(photos: readonly LibraryDocumentRef[]) {
  return render(createElement(ProjectProductFamiliesGrid, {
    methodsRefusal: null, onUndo: () => undefined, onUndoFocusLost: () => undefined,
    onActivatePhoto: vi.fn(),
    onMakeFamilyConsistent: vi.fn(),
    onOpenPhoto: vi.fn(),
    onQuickLookPhoto: vi.fn(),
    onRenamePhoto: vi.fn(),
    onToggleCheckPhoto: vi.fn(),
    photos,
    projectId: 'proj',
    selectedIds: new Set<string>(),
    selectionMode: false,
    square: false,
    tileSize: { width: 168, height: 140 },
    working: false,
  }));
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PRODUCT_FAMILY_COPY', () => {
  it('says product, never product family, and keeps the group chip and the Make These Consistent buttons quiet', () => {
    expect(PRODUCT_FAMILY_COPY.summary(3, 12, 4)).toBe('3 products (12 photos) · 4 photos not grouped');
    expect(PRODUCT_FAMILY_COPY.summary(0, 0, 4)).toBe('4 photos not grouped · No shared products found yet');
    expect(PRODUCT_FAMILY_COPY.findingSummary(3)).toBe('3 products with different size or position');
    expect(PRODUCT_FAMILY_COPY.findingSummary(1)).toBe('1 product with different size or position');
    const source = readFileSync('src/ui/projects/families-lazy/ProjectProductFamiliesGrid.tsx', 'utf8');
    expect(source).not.toContain('btn-solid');
    expect(source).not.toContain('{COPY.findingTitle} ·');
  });

  it('provides an empty-state hint for starting the first product when there are no families', () => {
    expect(PRODUCT_FAMILY_COPY.looseEmptyHint).toBe('Drag a photo onto another to start a product, or use its menu.');
    expect(PRODUCT_FAMILY_COPY.looseEmptyHint.length).toBeLessThanOrEqual(75);
    expect(PRODUCT_FAMILY_COPY.looseEmptyHint).not.toMatch(/above/i);
    expect(PRODUCT_FAMILY_COPY.looseHint).toBe('Drag a photo onto a product above, or a variant here to set it apart.');
  });

  it('uses the Unicode ellipsis consistently: kept on dialogs and progress, omitted on the Move to submenu', () => {
    expect(PRODUCT_FAMILY_COPY.moveTo).toBe('Move to');
    expect(PRODUCT_FAMILY_COPY.makeConsistent).toBe('Make These Consistent…');
    expect(PRODUCT_FAMILY_COPY.scanning(1, 4)).toBe('Checking product shapes (1 of 4)…');
    expect(PRODUCT_FAMILY_COPY.notThisProduct).toBe('Not This Product');
    expect(PRODUCT_FAMILY_COPY.groupAutomatically).toBe('Group Automatically');
    for (const value of Object.values(PRODUCT_FAMILY_COPY)) {
      if (typeof value === 'string') {
        expect(value).not.toContain('...');
      }
    }
  });

  it('renders the empty-state hint when By Product has no families and looseHint once a family exists', () => {
    const looseOnly = [
      makePhoto('a', 'honey-jar.jpg'),
      makePhoto('b', 'water-bottle.jpg'),
    ];
    const view = renderGrid(looseOnly);
    expect(screen.getByText(PRODUCT_FAMILY_COPY.looseEmptyHint)).toBeTruthy();
    expect(screen.queryByText(PRODUCT_FAMILY_COPY.looseHint)).toBeNull();
    expect(document.body.textContent ?? '').not.toContain('product above');

    const withFamily = [
      makePhoto('d1', '01-custom-door-engraving-silver.jpg'),
      makePhoto('d2', '28-custom-door-engraving-green.jpg'),
      makePhoto('s1', 'honey-jar.jpg'),
    ];
    view.rerender(createElement(ProjectProductFamiliesGrid, {
      methodsRefusal: null, onUndo: () => undefined, onUndoFocusLost: () => undefined,
      onActivatePhoto: vi.fn(),
      onMakeFamilyConsistent: vi.fn(),
      onOpenPhoto: vi.fn(),
      onQuickLookPhoto: vi.fn(),
      onRenamePhoto: vi.fn(),
      onToggleCheckPhoto: vi.fn(),
      photos: withFamily,
      projectId: 'proj',
      selectedIds: new Set<string>(),
      selectionMode: false,
      square: false,
      tileSize: { width: 168, height: 140 },
      working: false,
    }));
    expect(screen.getByText(PRODUCT_FAMILY_COPY.looseHint)).toBeTruthy();
    expect(screen.queryByText(PRODUCT_FAMILY_COPY.looseEmptyHint)).toBeNull();
  });
});
