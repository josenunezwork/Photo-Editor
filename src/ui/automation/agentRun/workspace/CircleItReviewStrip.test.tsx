// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useEffect, type ReactNode } from 'react';

import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import type { TransientDocumentPreviewActionResult } from '@/lib/shell/transientDocumentPreview';
import type { TransientResourcePlaneResultV1 } from '@/lib/shell/transientResourcePlane';
import { makeRasterLayer, makeSingleLayerDocument } from '@/test/factories';

import { CircleItReviewStrip, type CircleItReviewStripPreviewV1 } from './CircleItReviewStrip';
import {
  CIRCLE_IT_APPLY_COPY,
  CIRCLE_IT_BACK_TO_REVIEW_COPY,
  CIRCLE_IT_CANCEL_COPY,
  CIRCLE_IT_PREVIEW_UNAVAILABLE_COPY,
  circleItPlanChipCopy,
  circleItPreviewAnnouncement,
  circleItPreviewBodyCopy,
} from './circleItReviewCopy';

afterEach(cleanup);

const source = makeSingleLayerDocument({ id: 'original' });
const preview: CircleItReviewStripPreviewV1 = Object.freeze({
  sourceDocument: source,
  previewDocument: {
    ...source,
    layers: [...source.layers, makeRasterLayer({ id: 'duplicate', hasMask: true })],
  },
  resources: Object.freeze([
    Object.freeze({ kind: 'duplicate-raster' as const, layerId: 'duplicate', sourceLayerId: 'original' }),
    Object.freeze({ kind: 'mask' as const, layerId: 'duplicate', width: 10, height: 10, data: new Float32Array(100) }),
  ]),
  affectedEffectNodeIds: Object.freeze(['node-1']),
});

/** Records the canvas calls the strip makes, in order. */
function canvasStub(options: {
  show?: TransientDocumentPreviewActionResult;
  install?: TransientResourcePlaneResultV1;
} = {}) {
  const calls: string[] = [];
  const previewTransientDocument = vi.fn((request: { kind: string }) => {
    calls.push(`document:${request.kind}`);
    return request.kind === 'show'
      ? (options.show ?? { code: 'shown' as const, leaseToken: 'lease-1' })
      : { code: 'cleared' as const };
  });
  const previewTransientResources = vi.fn((request: { kind?: string }) => {
    calls.push(`resources:${request.kind ?? 'install'}`);
    return request.kind === 'release'
      ? { code: 'released' as const }
      : (options.install ?? { code: 'installed' as const, installedLayerIds: ['duplicate'] });
  });
  const actions = { previewTransientDocument, previewTransientResources } as unknown as CanvasActions;
  return { actions, calls, previewTransientDocument, previewTransientResources };
}

function Harness({ actions, children }: { actions: CanvasActions; children: ReactNode }) {
  const registry = useCanvasActionsRegistry();
  const setActions = registry.setActions;
  useEffect(() => { setActions(actions); }, [actions, setActions]);
  return registry.actions ? <>{children}</> : null;
}

function renderStrip(
  actions: CanvasActions,
  overrides: Partial<Parameters<typeof CircleItReviewStrip>[0]> = {},
) {
  const props = {
    ownerToken: 'circle-it:run:1',
    adjustmentLabel: 'Exposure',
    preview,
    onApply: vi.fn(),
    onCancel: vi.fn(),
    onBackToReview: vi.fn(),
    onAnnounce: vi.fn(),
    ...overrides,
  };
  const result = render(
    <CanvasActionsProvider>
      <Harness actions={actions}><CircleItReviewStrip {...props} /></Harness>
    </CanvasActionsProvider>,
  );
  return { ...result, props };
}

describe('CircleItReviewStrip', () => {
  it('admits the exact preview in two ordered steps against one lease', () => {
    const canvas = canvasStub();
    renderStrip(canvas.actions);

    // Document first, then its resources — a lease cannot carry bytes it does
    // not yet exist to hold.
    expect(canvas.calls).toEqual(['document:show', 'resources:install']);
    expect(canvas.previewTransientResources).toHaveBeenCalledWith(expect.objectContaining({
      ownerToken: 'circle-it:run:1',
      leaseToken: 'lease-1',
      resources: preview.resources,
    }));
    expect(screen.getByTestId('circle-it-review-strip').dataset.circleItPreview).toBe('exact');
  });

  it('states the three-step price and the region up front', () => {
    renderStrip(canvasStub().actions);
    expect(screen.getByText(circleItPlanChipCopy('Exposure'))).toBeTruthy();
    expect(screen.getByText(circleItPreviewBodyCopy('Exposure'))).toBeTruthy();
  });

  it('announces the transition once, through the caller s shared announcer', () => {
    const onAnnounce = vi.fn();
    renderStrip(canvasStub().actions, { onAnnounce });
    expect(onAnnounce).toHaveBeenCalledTimes(1);
    expect(onAnnounce).toHaveBeenCalledWith(circleItPreviewAnnouncement('Exposure'));
  });

  it('shows nothing and refuses when the Document lease is refused', () => {
    const canvas = canvasStub({ show: { code: 'occupied' } });
    renderStrip(canvas.actions);
    expect(canvas.calls).toEqual(['document:show']);
    expect(screen.getByText(CIRCLE_IT_PREVIEW_UNAVAILABLE_COPY)).toBeTruthy();
    expect(screen.queryByRole('button', { name: CIRCLE_IT_APPLY_COPY })).toBeNull();
  });

  it('clears the lease and refuses when the resources cannot be installed', () => {
    // Half a preview is not a preview: a Document-only ghost renders the
    // adjustment over the whole duplicate, which is the opposite of the region.
    for (const install of [
      { code: 'rejected' as const },
      { code: 'unavailable' as const },
      { code: 'stale' as const },
    ]) {
      const canvas = canvasStub({ install });
      const { unmount } = renderStrip(canvas.actions);
      expect(canvas.calls).toEqual(['document:show', 'resources:install', 'document:clear']);
      expect(screen.getByTestId('circle-it-review-strip').dataset.circleItPreview).toBe('unavailable');
      expect(screen.queryByRole('button', { name: CIRCLE_IT_APPLY_COPY })).toBeNull();
      unmount();
    }
  });

  it('applies only from the labelled primary press', () => {
    const canvas = canvasStub();
    const { props } = renderStrip(canvas.actions);
    expect(props.onApply).not.toHaveBeenCalled();

    const apply = screen.getByRole('button', { name: CIRCLE_IT_APPLY_COPY });
    expect(apply.getAttribute('type')).toBe('button');
    fireEvent.click(apply);
    expect(props.onApply).toHaveBeenCalledTimes(1);
    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it('renders the three labelled controls at a 44 px minimum target, each with a focus ring', () => {
    // `min-h-11` is the same 44 px as the arbitrary `min-h-[44px]` this used to
    // spell, and it is the spelling every other control in the product uses.
    // The focus ring is the part that was missing outright: the strip is
    // reachable by keyboard and, until this shipped, showed nothing at all when
    // it was reached.
    renderStrip(canvasStub().actions);
    for (const label of [CIRCLE_IT_APPLY_COPY, CIRCLE_IT_BACK_TO_REVIEW_COPY, CIRCLE_IT_CANCEL_COPY]) {
      const button = screen.getByRole('button', { name: label });
      expect(button.getAttribute('type')).toBe('button');
      expect(button.className.split(' ')).toContain('min-h-11');
      expect(button.className.split(' ')).toContain('focus-ring');
    }
  });

  it('gives the unavailable card the same ringed control and the token text colours', () => {
    // Both the heading and the body used to be written as `text-text-primary` /
    // `text-text-secondary` — the CSS custom property's name, not the Tailwind
    // one — so they emitted no colour and inherited whatever was in scope.
    renderStrip(canvasStub({ show: { code: 'occupied' } }).actions);
    const cancel = screen.getByRole('button', { name: CIRCLE_IT_CANCEL_COPY });
    expect(cancel.className.split(' ')).toContain('focus-ring');
    expect(cancel.className.split(' ')).toContain('min-h-11');
    expect(cancel.className.split(' ')).toContain('text-primary');
    expect(cancel.className).not.toContain('text-text-');
  });

  it('cancel releases both halves and never approves', () => {
    const canvas = canvasStub();
    const { props } = renderStrip(canvas.actions);
    fireEvent.click(screen.getByRole('button', { name: CIRCLE_IT_CANCEL_COPY }));
    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onApply).not.toHaveBeenCalled();
    // Resources first, then the lease: the inverse of admission order.
    expect(canvas.calls).toEqual(['document:show', 'resources:install', 'resources:release', 'document:clear']);
  });

  it('Escape cancels and can never apply', () => {
    const canvas = canvasStub();
    const { props } = renderStrip(canvas.actions);
    fireEvent.keyDown(screen.getByTestId('circle-it-review-strip'), { key: 'Escape' });
    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it('releases the preview on unmount, so no frame outlives the strip', () => {
    const canvas = canvasStub();
    const { unmount } = renderStrip(canvas.actions);
    unmount();
    expect(canvas.calls).toEqual(['document:show', 'resources:install', 'resources:release', 'document:clear']);
  });

  it('resolves nothing from a gesture: only clicks and Escape are wired', () => {
    const canvas = canvasStub();
    const { props } = renderStrip(canvas.actions);
    const strip = screen.getByTestId('circle-it-review-strip');
    fireEvent.touchStart(strip);
    fireEvent.touchEnd(strip);
    fireEvent.pointerDown(strip);
    fireEvent.pointerUp(strip);
    fireEvent.doubleClick(strip);
    fireEvent.keyDown(strip, { key: 'Enter' });
    expect(props.onApply).not.toHaveBeenCalled();
    expect(props.onCancel).not.toHaveBeenCalled();
    expect(props.onBackToReview).not.toHaveBeenCalled();
  });
});
