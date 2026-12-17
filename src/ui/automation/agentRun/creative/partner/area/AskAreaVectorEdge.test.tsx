// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskAreaCanvasOverlay } from './AskAreaCanvasOverlay';
import { AskAreaVectorEdge, sameVectorEdgeProps } from './AskAreaVectorEdge';
import { resetAskAreaState, setAskMarkedArea } from './askAreaState';

const W = 40;
const H = 30;

function squareMask(): Float32Array {
  const mask = new Float32Array(W * H);
  for (let y = 8; y < 22; y += 1) for (let x = 10; x < 30; x += 1) mask[y * W + x] = 1;
  return mask;
}

interface FakeAnimation { currentTime: number | null; cancel: () => void; onfinish: (() => void) | null }
let animateCalls: Array<{ element: Element; keyframes: Keyframe[]; options: KeyframeAnimationOptions }>;

function stubReducedMotion(reduced: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query.includes('reduce'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

beforeEach(() => {
  animateCalls = [];
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value(this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions): FakeAnimation {
      animateCalls.push({ element: this, keyframes, options });
      return { currentTime: 0, cancel: () => undefined, onfinish: null };
    },
  });
});

afterEach(() => {
  cleanup();
  delete (Element.prototype as Partial<Element>).animate;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AskAreaVectorEdge', () => {
  it('draws the quick pick dashed on the core only, and marches the dashes', () => {
    stubReducedMotion(false);
    const { container } = render(
      <AskAreaVectorEdge mask={{ data: squareMask(), width: W, height: H }} docWidth={W} docHeight={H} variant="dashed" traceFrom={null} />,
    );
    const svg = container.querySelector('[data-ask-area-vector-edge="dashed"]')!;
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${String(W)} ${String(H)}`);
    expect(svg.getAttribute('preserveAspectRatio')).toBe('none');
    const core = svg.querySelector('path[data-ask-area-vector-core]')!;
    expect(core.getAttribute('stroke-dasharray')).toBe('5 4');
    expect(core.getAttribute('vector-effect')).toBe('non-scaling-stroke');
    const halo = svg.querySelector('path:not([data-ask-area-vector-core])')!;
    expect(halo.getAttribute('stroke-dasharray')).toBeNull();
    expect(animateCalls).toHaveLength(1);
    expect(animateCalls[0]!.element).toBe(core);
    expect(animateCalls[0]!.options.iterations).toBe(Infinity);
  });

  it('draws a fresh mark on from the click, then runs one light round it', () => {
    stubReducedMotion(false);
    const { container } = render(
      <AskAreaVectorEdge mask={{ data: squareMask(), width: W, height: H }} docWidth={W} docHeight={H} variant="solid"
        traceFrom={{ x: 29, y: 21 }} traceSince={performance.now()} />,
    );
    const traced = animateCalls.filter((call) => call.keyframes.some((frame) => frame.strokeDasharray === '0 1'));
    expect(traced).toHaveLength(2); // halo and core
    expect(container.querySelector('[data-ask-area-vector-light]')).not.toBeNull();
    const light = animateCalls.find((call) => call.element.closest('[data-ask-area-vector-light]'));
    expect(light?.options.delay).toBe(320);
  });

  it('under reduced motion shows the whole outline still: no trace, no light, still dashes', () => {
    stubReducedMotion(true);
    const mask = { data: squareMask(), width: W, height: H };
    const { container, rerender } = render(
      <AskAreaVectorEdge mask={mask} docWidth={W} docHeight={H} variant="solid" traceFrom={{ x: 29, y: 21 }} traceSince={performance.now()} />,
    );
    expect(container.querySelectorAll('path[data-ask-area-vector-core]')).toHaveLength(1);
    expect(container.querySelector('[data-ask-area-vector-light]')).toBeNull();
    rerender(<AskAreaVectorEdge mask={mask} docWidth={W} docHeight={H} variant="dashed" traceFrom={null} />);
    expect(container.querySelector('path[data-ask-area-vector-core]')!.getAttribute('stroke-dasharray')).toBe('5 4');
    expect(animateCalls).toHaveLength(0);
  });
});

describe('the overlay with the vector edge', () => {
  let workspace: HTMLElement;
  beforeEach(() => {
    workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    resetAskAreaState();
    act(() => useEditorStore.setState({ viewport: { zoom: 1, panX: 0, panY: 0 } }));
  });
  afterEach(() => {
    workspace.remove();
    resetAskAreaState();
    act(() => useEditorStore.getState().setDocument(null));
  });

  it('draws the edge as a hairline once traced and keeps the raster canvases, clipped, with their attributes', async () => {
    stubReducedMotion(false);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const doc = createBlankDocument(W, H, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: W, height: H }, squareMask()));
    render(<AskAreaCanvasOverlay active />);
    const contour = workspace.querySelector<HTMLCanvasElement>('[data-ask-area-wash]')!;
    expect(contour.getAttribute('data-ask-area-wash')).toBe('true');
    // The first frame is the raster edge; the vector edge replaces it after tracing.
    expect(contour.style.clipPath).toBe('');
    await waitFor(() => expect(workspace.querySelector('[data-ask-area-vector-edge="solid"]')).not.toBeNull());
    expect(contour.getAttribute('data-ask-area-wash')).toBe('true');
    expect(contour.getAttribute('aria-label')).not.toBeNull();
    expect(contour.style.opacity).toBe('1');
    expect(contour.style.clipPath).toBe('inset(50%)');
  });
});

describe('AskAreaVectorEdge memo', () => {
  it('skips a re-render when the overlay passes the same props with a fresh inline style (pointer moves, pan frames)', () => {
    const mask = { data: squareMask(), width: W, height: H };
    const base = { mask, docWidth: W, docHeight: H, variant: 'solid' as const, traceFrom: null, className: 'x' };
    expect(sameVectorEdgeProps({ ...base, style: { opacity: 0 } }, { ...base, style: { opacity: 0 } })).toBe(true);
    expect(sameVectorEdgeProps(base, { ...base })).toBe(true);
    expect(sameVectorEdgeProps({ ...base, style: { opacity: 0 } }, { ...base, style: { opacity: 1 } })).toBe(false);
    expect(sameVectorEdgeProps({ ...base, style: { opacity: 0 } }, base)).toBe(false);
    expect(sameVectorEdgeProps(base, { ...base, mask: { ...mask } })).toBe(false);
    expect(sameVectorEdgeProps(base, { ...base, traceFrom: { x: 1, y: 2 } })).toBe(false);
    expect(sameVectorEdgeProps(base, { ...base, traceSince: 5 })).toBe(false);
  });
});
