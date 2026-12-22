// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';


import { TooltipProvider } from '@/ui/primitives';

import { NewLayerDialog } from './NewLayerDialog';

afterEach(cleanup);

it('offers the fill as a segmented control that keeps the current value and reports a change', () => {
  const onFillChange = vi.fn();
  render(<TooltipProvider><NewLayerDialog documentHeight={1000} documentWidth={1600} fill="white" name="Retouch"
    onFillChange={onFillChange} onNameChange={vi.fn()} onOpenChange={vi.fn()} onSubmit={vi.fn()} open /></TooltipProvider>);
  const group = screen.getByRole('radiogroup', { name: 'Layer fill' });
  expect(group).toBeTruthy();
  const radios = screen.getAllByRole('radio').map((radio) => [radio.textContent, radio.getAttribute('aria-checked')]);
  expect(radios).toEqual([['Transparent', 'false'], ['White', 'true'], ['Foreground', 'false'], ['Background', 'false']]);
  expect(screen.queryByRole('combobox')).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: 'Foreground' }));
  expect(onFillChange).toHaveBeenCalledWith('foreground');
});
