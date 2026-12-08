// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { createPortal } from 'react-dom';
import { fireEvent, render, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useCanvasPointerBoundary } from './useCanvasPointerBoundary';

function pointer(target: Element, type: string, pointerId = 1) {
  const event = new MouseEvent(type, { bubbles: true, clientX: 15, clientY: 10 });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  fireEvent(target, event);
}

function Harness({ tool, capture, stop = false }: { tool: (type: string) => void; capture?: () => void; stop?: boolean }) {
  const boundary = useCanvasPointerBoundary();
  const route = (event: React.PointerEvent<HTMLElement>) => {
    if (boundary.ownsPointerEvent(event)) tool(event.type);
  };
  return <section data-testid="workspace" onPointerDownCapture={boundary.onPointerDownCapture}
    onPointerDown={route} onPointerMove={route} onPointerUp={route} onPointerCancel={route} onLostPointerCapture={route}>
    <canvas data-testid="image" data-canvas-tool-surface="true" />
    <button data-testid="guide" data-canvas-guide-id="guide" />
    <div data-testid="overlay"><button data-testid="dismiss" onPointerDown={(event) => {
      capture?.();
      if (stop) event.stopPropagation();
    }}><svg data-testid="icon" /></button></div>
    {createPortal(<button data-testid="portal" />, document.body)}
  </section>;
}

afterEach(cleanup);

describe('canvas pointer ownership', () => {
  it.each(['dismiss', 'icon', 'overlay', 'portal'])('keeps the complete %s sequence out of tools after retargeting', (target) => {
    const tool = vi.fn();
    const { getByTestId } = render(<Harness tool={tool} />);
    pointer(getByTestId(target), 'pointerdown');
    // Pointer capture (or leaving the overlay) retargets the rest to the canvas.
    pointer(getByTestId('workspace'), 'pointermove');
    pointer(getByTestId('workspace'), 'pointerup');
    pointer(getByTestId('workspace'), 'lostpointercapture');
    expect(tool).not.toHaveBeenCalled();
  });

  it('observes chrome before its own capture and stopPropagation, without swallowing its handlers', () => {
    const tool = vi.fn();
    const capture = vi.fn();
    const { getByTestId } = render(<Harness tool={tool} capture={capture} stop />);
    pointer(getByTestId('dismiss'), 'pointerdown');
    pointer(getByTestId('image'), 'pointermove');
    pointer(getByTestId('workspace'), 'pointercancel');
    expect(capture).toHaveBeenCalledOnce();
    expect(tool).not.toHaveBeenCalled();
  });

  it.each(['image', 'workspace', 'guide'])('preserves %s gestures and their captured release over chrome', (target) => {
    const tool = vi.fn();
    const { getByTestId } = render(<Harness tool={tool} />);
    pointer(getByTestId(target), 'pointerdown');
    pointer(getByTestId('overlay'), 'pointermove');
    pointer(getByTestId('overlay'), 'pointerup');
    expect(tool.mock.calls.flat()).toEqual(['pointerdown', 'pointermove', 'pointerup']);
  });

  it('separates simultaneous pointers and permits reuse after a chrome press', () => {
    const tool = vi.fn();
    const { getByTestId } = render(<Harness tool={tool} />);
    pointer(getByTestId('dismiss'), 'pointerdown', 1);
    pointer(getByTestId('image'), 'pointerdown', 2);
    pointer(getByTestId('workspace'), 'pointermove', 1);
    pointer(getByTestId('workspace'), 'pointerup', 2);
    expect(tool.mock.calls.flat()).toEqual(['pointerdown', 'pointerup']);
    pointer(getByTestId('image'), 'pointerdown', 1);
    expect(tool).toHaveBeenCalledTimes(3);
  });

  it('wires every canvas pointer entry through the boundary before tool dispatch', () => {
    const source = readFileSync('src/ui/canvas/CanvasView.tsx', 'utf8');
    expect(source).toContain('onPointerDownCapture={canvasPointerBoundary.onPointerDownCapture}');
    expect(source).toContain('if (!canvasPointerBoundary.ownsPointerEvent(event)) return;');
    // A move the canvas does not own only hides the pointer readouts; it never reaches a tool.
    expect(source).toMatch(/onPointerMove=\{\(event\) => \{\s+if \(canvasPointerBoundary\.ownsPointerEvent\(event\)\) onPointerMove\(event\);\s+else \{\s+clearHealEdgeReadout\(\);(?:\s+if \(\w+Ref\.current\) \w+Ref\.current\.hidden = true;)+\s+\}\s+\}\}/u);
    for (const prop of ['onPointerUp', 'onPointerCancel']) {
      expect(source).toContain(`${prop}={(event) => { if (canvasPointerBoundary.ownsPointerEvent(event)) endPointer(event); }}`);
    }
    expect(source).toContain('data-canvas-tool-surface="true"');
  });
});
