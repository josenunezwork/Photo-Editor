// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { SELECTION_REFINEMENT_COPY as COPY } from '@/ui/canvas/selectionRefinementCopy';
import { TooltipProvider } from '@/ui/primitives';

import { SelectionAdjustDialog } from './SelectionAdjustDialog';

afterEach(cleanup);

function renderDialog(onRadiusChange = vi.fn()) {
  render(<TooltipProvider><SelectionAdjustDialog documentHeight={768} documentWidth={1024} kind="feather"
    onOpenChange={vi.fn()} onRadiusChange={onRadiusChange} onSubmit={vi.fn()} open radius={10}
    selectionBounds={{ x: 10, y: 10, w: 100, h: 80 }} /></TooltipProvider>);
  return screen.getByRole('spinbutton', { name: COPY.radius }) as HTMLInputElement;
}

it('radius accepts "10+5" and commits 15', () => {
  const onRadiusChange = vi.fn();
  const field = renderDialog(onRadiusChange);
  field.focus();
  fireEvent.change(field, { target: { value: '10+5' } });
  fireEvent.blur(field);
  expect(onRadiusChange).toHaveBeenCalledTimes(1);
  expect(onRadiusChange).toHaveBeenCalledWith(15);
});
