// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef } from '@/lib/library/types';

vi.mock('./CullPreviewCanvas', () => ({ CullPreviewCanvas: () => <canvas data-test-canvas="true" /> }));
vi.mock('./useLibraryThumbnailSource', () => ({ useLibraryThumbnailSource: () => null }));

import { CullPreviewPane } from './CullPreviewPane';
import type { useCullPaneZoom } from './useCullPaneZoom';
import type { useCullPreviewWorkflow } from './useCullPreviewWorkflow';
import {
  CULL_PREVIEW_FITTED,
  CULL_PREVIEW_LOADING,
  CULL_PREVIEW_RASTER,
  CULL_PREVIEW_SAVED_COMPOSITE,
  CULL_PREVIEW_UNAVAILABLE,
} from './cullPreviewCopy';

afterEach(cleanup);

type Preview = ReturnType<typeof useCullPreviewWorkflow>;
type Zoom = ReturnType<typeof useCullPaneZoom>;

function snapshot(id: string): LibraryDocumentRef {
  return {
    id, title: id, width: 1, height: 1, layerCount: 1, thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` }, addedAt: 1,
  };
}

function preview(overrides: Partial<Preview> = {}): Preview {
  return {
    pixels: null, loading: false, error: null, retryOffered: false,
    loadFullPreview: vi.fn(), retrySnapshot: vi.fn(),
    ...overrides,
  } as unknown as Preview;
}

const pixels = (previewKind?: 'raster' | 'saved-composite') =>
  ({ width: 1, height: 1, data: new Uint8Array(4), ...(previewKind ? { previewKind } : {}) }) as unknown as NonNullable<Preview['pixels']>;

const zoom = {
  pointerRef: { current: { hover: null } },
  position: null,
  viewportRef: { current: null },
  zoomed: false,
} as unknown as Zoom;

function pane(current: LibraryDocumentRef, state: Preview, focused = true) {
  return (
    <CullPreviewPane
      arrivalHighlighted={false}
      current={current}
      focused={focused}
      onFocusedControlRemoved={() => undefined}
      onZoom={() => undefined}
      preview={state}
      zoom={zoom}
    />
  );
}

function liveText(container: HTMLElement) {
  return [...container.querySelectorAll('[aria-live], [role="status"]')].map(node => node.textContent ?? '').join('|');
}

describe('CullPreviewPane caption', () => {
  it('shows the zoom hint, not the saved-composite note, under an imported photo', () => {
    const { container } = render(pane(snapshot('a'), preview({ pixels: pixels() })));
    expect(container.textContent).toContain(CULL_PREVIEW_RASTER);
    expect(container.textContent).not.toContain(CULL_PREVIEW_SAVED_COMPOSITE);
    expect(container.textContent).not.toContain('composite');
  });

  it('shows the fitted caption on an unfocused pane', () => {
    const { container } = render(pane(snapshot('a'), preview({ pixels: pixels() }), false));
    expect(container.textContent).toContain(CULL_PREVIEW_FITTED);
  });

  it('keeps a seller-worded note for a layered file preview', () => {
    const { container } = render(pane(snapshot('a'), preview({ pixels: pixels('saved-composite') })));
    expect(container.textContent).toContain(CULL_PREVIEW_SAVED_COMPOSITE);
    expect(CULL_PREVIEW_SAVED_COMPOSITE).toBe('Preview of the saved photo. Open it to see its layers.');
  });

  it('keeps the photo caption out of live regions so moving between photos announces nothing', () => {
    const seen: string[] = [];
    const { container, rerender } = render(pane(snapshot('a'), preview({ pixels: pixels() })));
    for (const id of ['b', 'c']) {
      const caption = container.querySelector('[data-cull-preview-kind="true"]')?.textContent ?? '';
      seen.push(caption);
      expect(liveText(container)).not.toContain(caption);
      rerender(pane(snapshot(id), preview({ pixels: pixels() })));
    }
    seen.push(container.querySelector('[data-cull-preview-kind="true"]')?.textContent ?? '');
    // The caption branch ran for each of the three photos and produced the same text each time.
    expect(seen).toEqual([CULL_PREVIEW_RASTER, CULL_PREVIEW_RASTER, CULL_PREVIEW_RASTER]);
  });

  it('still announces loading and failure lines', () => {
    const { container, rerender } = render(pane(snapshot('a'), preview({ loading: true })));
    expect(liveText(container)).toContain(CULL_PREVIEW_LOADING);
    rerender(pane(snapshot('a'), preview()));
    expect(liveText(container)).toContain(CULL_PREVIEW_UNAVAILABLE);
  });
});
