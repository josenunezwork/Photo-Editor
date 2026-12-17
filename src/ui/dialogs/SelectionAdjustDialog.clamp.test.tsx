// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';
import { SELECTION_REFINEMENT_COPY as COPY } from '@/ui/canvas/selectionRefinementCopy';
import { SelectionAdjustDialog } from './SelectionAdjustDialog';

afterEach(cleanup);
const BOUNDS = { x: 10, y: 10, w: 100, h: 80 };

function Host({ onSubmit, compact, setReady }: {
  onSubmit: () => void;
  compact?: { onSave: () => void };
  setReady?: (set: (ready: boolean) => void) => void;
}) {
  const [radius, setRadius] = useState(4);
  const [ready, set] = useState(true);
  setReady?.(set);
  return (
    <TooltipProvider>
      <SelectionAdjustDialog documentHeight={768} documentWidth={1024} kind="feather" onOpenChange={vi.fn()}
        onRadiusChange={setRadius} onSubmit={onSubmit} open radius={radius} selectionBounds={BOUNDS}
        refinement={compact ? {
          name: 'Selection', message: null, ready, feather: 0, hasSelection: true,
          onReview: vi.fn(), onSave: compact.onSave, onKindChange: vi.fn(),
        } : undefined} />
    </TooltipProvider>
  );
}

it('Feather: 5000 Enter shows the 1,024 px maximum before applying; the next Enter applies', () => {
  const onSubmit = vi.fn();
  render(<Host onSubmit={onSubmit} />);
  const input = screen.getByRole('spinbutton') as HTMLInputElement;
  input.focus();
  fireEvent.change(input, { target: { value: '5000' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onSubmit).not.toHaveBeenCalled();
  expect(input.value).toBe('1024');
  expect(screen.getByRole('status').textContent).toBe(COPY.radiusClamped(5000, 1024));
  expect(screen.getByRole('status').textContent).toContain('1,024 px');
  fireEvent.submit(input.closest('form')!);
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

it('compact Save keeps focus when a failed save un-reviews the selection', () => {
  const onSave = vi.fn();
  let setReady = null as ((ready: boolean) => void) | null;
  render(<Host onSubmit={vi.fn()} compact={{ onSave }} setReady={(set) => { setReady = set; }} />);
  const save = screen.getByRole('button', { name: COPY.save }) as HTMLButtonElement;
  save.focus();
  act(() => setReady!(false));
  expect(document.activeElement).toBe(save);
  expect(save.disabled).toBe(false);
  expect(save.getAttribute('aria-disabled')).toBe('true');
  expect(document.getElementById(save.getAttribute('aria-describedby') ?? '')?.textContent).toBe(COPY.saveReview);
  fireEvent.click(save);
  expect(onSave).not.toHaveBeenCalled();
});

it('compact radius field names the 1,024 px maximum when it clamps', () => {
  render(<Host onSubmit={vi.fn()} compact={{ onSave: vi.fn() }} />);
  const input = screen.getByRole('spinbutton') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '5000' } });
  expect(screen.getByText(COPY.radiusClamped(5000, 1024))).toBeTruthy();
});
