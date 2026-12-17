// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { NumberInput } from '@/ui/primitives/NumberInput';

import { FullResolutionEditControls } from './FullResolutionEditControls';

const toasts = vi.hoisted(() => [] as string[]);
vi.mock('@/lib/image/fullResolution', () => ({ fullResolutionBlockReason: () => 'Full resolution is still loading.' }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useOptionalCanvasActions: () => ({ showToast: (text: string) => { toasts.push(text); } }),
}));

// jsdom has no PointerEvent; a MouseEvent carries the coordinates the scrub reads.
class TestPointerEvent extends MouseEvent {
  pointerId: number;
  constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
}
Object.defineProperty(window, 'PointerEvent', { configurable: true, value: TestPointerEvent });

afterEach(() => { cleanup(); toasts.length = 0; });

it('a label scrub pressed while the preview is showing is refused once and never reaches the field', () => {
  const onChange = vi.fn();
  render(<FullResolutionEditControls><NumberInput label="X" onChange={onChange} scrub value={5} /></FullResolutionEditControls>);
  const label = screen.getByText('X');
  fireEvent.pointerDown(label, { button: 0, clientX: 10, pointerId: 1 });
  fireEvent.pointerMove(label, { clientX: 60, pointerId: 1 });
  fireEvent.pointerMove(label, { clientX: 90, pointerId: 1 });
  fireEvent.pointerUp(label, { clientX: 90, pointerId: 1 });
  expect(toasts).toEqual(['Full resolution is still loading.']);
  expect(document.activeElement).not.toBe(screen.getByRole('spinbutton'));
  expect(onChange).not.toHaveBeenCalled();
});
