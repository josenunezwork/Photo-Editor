// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { publishCanvasPointer } from '@/state/canvasPointerStore';
import { useEditorStore } from '@/state/editorStore';

import { RULER_TOP_HEIGHT, RulerOverlay } from './overlayPainters';

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

afterEach(() => {
  cleanup();
  publishCanvasPointer(null);
  vi.restoreAllMocks();
});

describe('RulerPointerMark', () => {
  it('marks the pointer on both rulers at its place on screen, and leaves with it', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    useEditorStore.setState({ viewport: { panX: 40, panY: 60, zoom: 2 } });
    const { container } = render(<RulerOverlay horizontalTicks={[]} verticalTicks={[]} />);
    const mark = (axis: string) => container.querySelector<HTMLElement>(`[data-ruler-pointer="${axis}"]`);
    expect(mark('x')).toBeNull();

    await act(async () => { publishCanvasPointer({ x: 100, y: 30 }); await nextFrame(); });
    expect(mark('x')?.style.transform).toBe('translateX(241px)');
    // The vertical strip starts below the horizontal ruler.
    expect(mark('y')?.style.transform).toBe(`translateY(${(121 - RULER_TOP_HEIGHT).toString()}px)`);

    await act(async () => { publishCanvasPointer(null); await nextFrame(); });
    expect(mark('x')).toBeNull();
    expect(mark('y')).toBeNull();
  });
});
