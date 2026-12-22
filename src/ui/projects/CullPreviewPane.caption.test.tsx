// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef } from '@/lib/library/types';

vi.mock('./CullPreviewCanvas', () => ({ CullPreviewCanvas: () => <canvas data-test-canvas="true" /> }));
vi.mock('./useLibraryThumbnailSource', () => ({ useLibraryThumbnail: () => ({ source: null, pending: false }) }));

import { CullPreviewPane } from './CullPreviewPane';
import type { useCullPaneZoom } from './useCullPaneZoom';
import type { useCullPreviewWorkflow } from './useCullPreviewWorkflow';
import {
  CULL_PREVIEW_FITTED,
  CULL_PREVIEW_LOADING,
  CULL_PREVIEW_RASTER,
  CULL_PREVIEW_UNAVAILABLE,
  CULL_PREVIEW_ZOOMED,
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

function pane(current: LibraryDocumentRef, state: Preview, { focused = true, side, zoomed = false }: {
  readonly focused?: boolean; readonly side?: 'reference' | 'challenger'; readonly zoomed?: boolean;
} = {}) {
  return (
    <CullPreviewPane
      arrivalHighlighted={false}
      current={current}
      focused={focused}
      onFocusedControlRemoved={() => undefined}
      onZoom={() => undefined}
      preview={state}
      side={side}
      zoom={{ ...zoom, zoomed }}
    />
  );
}

/** The fixed row under the photo. */
function caption(container: HTMLElement): HTMLElement {
  return container.querySelector<HTMLElement>('[data-cull-preview-status]')!.parentElement!;
}

function liveText(container: HTMLElement) {
  return [...container.querySelectorAll('[aria-live], [role="status"]')].map(node => node.textContent ?? '').join('|');
}

describe('CullPreviewPane caption', () => {

  it('keeps the Compare panes on their own lines', () => {
    for (const [options, line] of [
      [{ side: 'reference' }, CULL_PREVIEW_RASTER],
      [{ side: 'reference', zoomed: true }, CULL_PREVIEW_ZOOMED],
      [{ side: 'challenger', focused: false }, CULL_PREVIEW_FITTED],
    ] as const) {
      const { container, unmount } = render(pane(snapshot('a'), preview({ pixels: pixels() }), options));
      expect(caption(container).textContent).toBe(line);
      unmount();
    }
  });

  it('still announces loading and failure lines', () => {
    const { container, rerender } = render(pane(snapshot('a'), preview({ loading: true })));
    expect(liveText(container)).toContain(CULL_PREVIEW_LOADING);
    rerender(pane(snapshot('a'), preview()));
    expect(liveText(container)).toContain(CULL_PREVIEW_UNAVAILABLE);
  });
});
