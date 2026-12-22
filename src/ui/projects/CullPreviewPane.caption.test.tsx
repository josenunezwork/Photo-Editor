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
  CULL_PREVIEW_KEYS,
  CULL_PREVIEW_RASTER,
  CULL_PREVIEW_STORED_THUMBNAIL,
  CULL_PREVIEW_UNAVAILABLE,
  CULL_PREVIEW_ZOOMED,
  CULL_PREVIEW_ZOOMED_KEYS,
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
  it('shows the marking keys under a photo in single view, layered file or not', () => {
    expect(CULL_PREVIEW_KEYS).toBe('P pick · X reject · 1–5 rate · ← → move · Z 100% · ? all keys');
    for (const kind of [undefined, 'saved-composite'] as const) {
      const { container, unmount } = render(pane(snapshot('a'), preview({ pixels: pixels(kind) })));
      expect(caption(container).textContent).toBe(CULL_PREVIEW_KEYS);
      unmount();
    }
  });

  it('says how to pan and fit at 100%', () => {
    expect(CULL_PREVIEW_ZOOMED_KEYS).toBe('Drag to pan · Z fits the photo');
    const { container } = render(pane(snapshot('a'), preview({ pixels: pixels() }), { zoomed: true }));
    expect(caption(container).textContent).toBe(CULL_PREVIEW_ZOOMED_KEYS);
  });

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

  it('keeps one row of one height in every state, with one loading line', () => {
    const linked = { ...snapshot('a'), source: { kind: 'handle', handle: {} } } as unknown as LibraryDocumentRef;
    const thumbnailed = { ...snapshot('a'), thumbnail: 'data:image/png;base64,AA==' } as LibraryDocumentRef;
    for (const [current, state, line] of [
      [linked, preview(), CULL_PREVIEW_LOADING],
      [linked, preview({ loading: true }), CULL_PREVIEW_LOADING],
      [thumbnailed, preview({ loading: true, pixels: pixels() }), CULL_PREVIEW_LOADING],
      [thumbnailed, preview({ error: CULL_PREVIEW_UNAVAILABLE }), CULL_PREVIEW_STORED_THUMBNAIL],
      [snapshot('a'), preview({ pixels: pixels() }), CULL_PREVIEW_KEYS],
    ] as const) {
      const { container, unmount } = render(pane(current, state));
      expect(caption(container).className).toContain('h-5');
      expect(caption(container).textContent).toBe(line);
      unmount();
    }
  });

  it('keeps the photo caption out of live regions so moving between photos announces nothing', () => {
    const seen: string[] = [];
    const { container, rerender } = render(pane(snapshot('a'), preview({ pixels: pixels() })));
    for (const id of ['b', 'c']) {
      const line = container.querySelector('[data-cull-preview-kind="true"]')?.textContent ?? '';
      seen.push(line);
      expect(liveText(container)).not.toContain(line);
      rerender(pane(snapshot(id), preview({ pixels: pixels() })));
    }
    seen.push(container.querySelector('[data-cull-preview-kind="true"]')?.textContent ?? '');
    // The caption branch ran for each of the three photos and produced the same text each time.
    expect(seen).toEqual([CULL_PREVIEW_KEYS, CULL_PREVIEW_KEYS, CULL_PREVIEW_KEYS]);
  });

  it('still announces loading and failure lines', () => {
    const { container, rerender } = render(pane(snapshot('a'), preview({ loading: true })));
    expect(liveText(container)).toContain(CULL_PREVIEW_LOADING);
    rerender(pane(snapshot('a'), preview()));
    expect(liveText(container)).toContain(CULL_PREVIEW_UNAVAILABLE);
  });
});
