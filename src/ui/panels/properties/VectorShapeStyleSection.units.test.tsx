// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { roundedRectOf } from '@/lib/vector/rectCorners';
import { createVectorFill, createVectorStroke } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { PropertiesPanel } from '@/ui/panels/PropertiesPanel';
import { TooltipProvider } from '@/ui/primitives';

import { VECTOR_STYLE_COPY as COPY } from './vectorSectionCopy';

vi.stubGlobal('Path2D', class { moveTo() {} lineTo() {} bezierCurveTo() {} closePath() {} });

let original: typeof HTMLCanvasElement.prototype.getContext;
beforeEach(() => {
  original = HTMLCanvasElement.prototype.getContext;
  const context = {
    canvas: { width: 1, height: 1 }, globalAlpha: 1, fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineJoin: '', lineCap: '',
    miterLimit: 10, lineDashOffset: 0, globalCompositeOperation: 'source-over',
    clearRect() {}, save() {}, restore() {}, clip() {}, setLineDash() {}, drawImage() {}, fill() {}, stroke() {},
    createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(4, w * h * 4)) }),
  };
  HTMLCanvasElement.prototype.getContext = (() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  useEditorStore.getState().setDocument(null);
});
afterEach(() => { cleanup(); useEditorStore.getState().setDocument(null); HTMLCanvasElement.prototype.getContext = original; });

function open(gradient = false) {
  const state = useEditorStore.getState();
  state.newDocument(80, 60, 'transparent');
  state.setHubOpen(false);
  state.addShapeLayer('rect', { x: 10, y: 10, w: 20, h: 20 }, {
    fill: createVectorFill({ color: '#ff0000' }),
    stroke: createVectorStroke({ color: '#00ff00', width: 2, enabled: true }),
  });
  render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
  if (gradient) act(() => { fireEvent.click(screen.getByRole('button', { name: /^Gradient/u })); });
}
const stroke = () => {
  const s = useEditorStore.getState();
  return s.document!.layers.find((l) => l.id === s.document!.activeLayerId)!.vector!.shapes[0]!.stroke;
};
const enter = (name: string, text: string) => {
  const field = screen.getByRole('spinbutton', { name });
  field.focus(); fireEvent.change(field, { target: { value: text } }); fireEvent.keyDown(field, { key: 'Enter' });
};

it('stroke width and dash accept arithmetic and show px outside the value', () => {
  open();
  enter(COPY.strokeWidth, '100+20');
  expect(stroke().width).toBe(120);
  enter(COPY.strokeDash, '6*2');
  expect(stroke().dash).toBeDefined();
  for (const name of [COPY.strokeWidth, COPY.strokeDash]) {
    const field = screen.getByRole('spinbutton', { name }) as HTMLInputElement;
    expect(field.parentElement!.querySelector('[data-number-unit]')?.textContent).toBe('px');
    expect(field.value).not.toContain('px');
  }
});

it('the gradient angle accepts arithmetic, wraps modulo 360 and shows deg', () => {
  open(true);
  enter(COPY.gradientAngle, '300+120');
  const gradient = useEditorStore.getState().document!.layers.find((l) => l.id === useEditorStore.getState().document!.activeLayerId)!.vector!.shapes[0]!.fill.gradient;
  expect(gradient?.kind === 'linear' ? gradient.angleDeg : null).toBe(60);
  const field = screen.getByRole('spinbutton', { name: COPY.gradientAngle }) as HTMLInputElement;
  expect(field.parentElement!.querySelector('[data-number-unit]')?.textContent).toBe('deg');
});

it('rounds the corners of a drawn rectangle in one step each, up to half its side', () => {
  open();
  const shape = () => useEditorStore.getState().document!.layers.at(-1)!.vector!.shapes[0]!;
  const steps = () => useEditorStore.getState().history.undoStack.map((command) => command.label);
  enter(COPY.cornerRadius, '2*2');
  expect(roundedRectOf(shape().path)).toEqual({ x: 10, y: 10, w: 20, h: 20, radius: 4 });
  enter(COPY.cornerRadius, '99');
  expect(roundedRectOf(shape().path)?.radius).toBe(10);
  expect(steps().slice(-2)).toEqual([COPY.editCornerRadius, COPY.editCornerRadius]);
  act(() => { useEditorStore.getState().undo(); });
  expect(roundedRectOf(shape().path)?.radius).toBe(4);
});
