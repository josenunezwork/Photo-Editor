// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SliderParamSpec } from '@/engine/ops/registry';
import { createVectorFill, createVectorStroke } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { PropertiesPanel } from '@/ui/panels/PropertiesPanel';
import { TooltipProvider } from '@/ui/primitives';

import { ScalarSliderControl } from './ParameterSliderControls';
import { VECTOR_STYLE_COPY as COPY } from './vectorSectionCopy';

/* Typed figures outside a Properties field's range were clamped without a word. */

vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
vi.stubGlobal('Path2D', class { moveTo() {} lineTo() {} bezierCurveTo() {} closePath() {} });
Object.defineProperties(HTMLElement.prototype, {
  setPointerCapture: { configurable: true, value: () => {} },
  hasPointerCapture: { configurable: true, value: () => false },
  releasePointerCapture: { configurable: true, value: () => {} },
});

let restoreCanvas: (() => void) | null = null;
beforeEach(() => {
  const original = HTMLCanvasElement.prototype.getContext;
  const context = {
    canvas: { width: 1, height: 1 }, globalAlpha: 1, fillStyle: '#000000', strokeStyle: '#000000',
    lineWidth: 1, lineJoin: '', lineCap: '', miterLimit: 10, lineDashOffset: 0, globalCompositeOperation: 'source-over',
    clearRect: () => {}, save: () => {}, restore: () => {}, clip: () => {}, setLineDash: () => {},
    drawImage: () => {}, fill: () => {}, stroke: () => {},
    createLinearGradient: () => ({ addColorStop: () => {} }), createRadialGradient: () => ({ addColorStop: () => {} }),
    getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(Math.max(4, width * height * 4)) }),
  };
  HTMLCanvasElement.prototype.getContext = (() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  restoreCanvas = () => { HTMLCanvasElement.prototype.getContext = original; };
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setVectorSelection(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setVectorSelection(null);
  restoreCanvas?.();
  restoreCanvas = null;
});

async function typeAndBlur(user: ReturnType<typeof userEvent.setup>, field: HTMLInputElement, text: string) {
  await user.tripleClick(field);
  await user.keyboard(text);
  act(() => field.blur());
}

describe('filter parameter number box', () => {
  const spec: SliderParamSpec = { name: 'radius', label: 'Radius', kind: 'slider', defaultValue: 5, min: 0, max: 100, step: 1, suffix: ' px' };

  function Harness({ onSet }: { onSet: (value: number) => void }) {
    const [value, setValue] = useState(5);
    return <TooltipProvider><ScalarSliderControl createGesture={() => null} spec={spec} value={value} onSet={(next) => { onSet(next); setValue(next); }} /></TooltipProvider>;
  }

  it('says why 250 became 100, then a valid entry clears it', async () => {
    const commits: number[] = [];
    render(<Harness onSet={(next) => commits.push(next)} />);
    const user = userEvent.setup();
    const field = screen.getByRole('spinbutton', { name: 'Radius value' }) as HTMLInputElement;

    await typeAndBlur(user, field, '250');
    expect(commits).toEqual([100]);
    expect(screen.getByRole('status').textContent).toBe('Radius set to the 100 px maximum.');

    await typeAndBlur(user, field, '20');
    expect(commits).toEqual([100, 20]);
    expect(screen.queryByText('Radius set to the 100 px maximum.')).toBeNull();
  });
});

describe('vector stroke width', () => {
  it('says why 900 became 512, then a valid entry clears it', async () => {
    const state = useEditorStore.getState();
    state.newDocument(80, 60, 'transparent');
    state.setHubOpen(false);
    state.addShapeLayer('rect', { x: 10, y: 10, w: 20, h: 20 }, {
      fill: createVectorFill({ color: '#ff0000' }),
      stroke: createVectorStroke({ color: '#00ff00', width: 2, enabled: true }),
    });
    render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
    const width = () => {
      const s = useEditorStore.getState();
      return s.document!.layers.find((l) => l.id === s.document!.activeLayerId)!.vector!.shapes[0]!.stroke.width;
    };
    const user = userEvent.setup();
    const field = screen.getByLabelText<HTMLInputElement>(COPY.strokeWidth, { selector: 'input' });

    await typeAndBlur(user, field, '900');
    expect(width()).toBe(512);
    const text = COPY.strokeWidth + ' set to the 512 maximum.';
    expect(screen.getByText(text).getAttribute('role')).toBe('status');

    await typeAndBlur(user, field, '6');
    expect(width()).toBe(6);
    expect(screen.queryByText(text)).toBeNull();
  });
});
