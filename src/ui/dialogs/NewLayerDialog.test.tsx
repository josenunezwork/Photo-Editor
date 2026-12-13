// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';

import { TooltipProvider } from '@/ui/primitives';

import { NewLayerDialog } from './NewLayerDialog';

afterEach(cleanup);

it('asks for a name and a fill with no summary box restating them', () => {
  render(<TooltipProvider><NewLayerDialog documentHeight={1000} documentWidth={1600} fill="white" name="Retouch"
    onFillChange={vi.fn()} onNameChange={vi.fn()} onOpenChange={vi.fn()} onSubmit={vi.fn()} open /></TooltipProvider>);
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', 'Retouch');
  expect(screen.getByRole('button', { name: 'Create Layer' })).toBeTruthy();
  const dialog = screen.getByRole('dialog');
  // The removed box printed "New layer" over a restatement of name, fill and size.
  expect(dialog.textContent).not.toContain('New layer');
  expect(dialog.textContent).not.toContain('1600');
});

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

it('names the live foreground colour in the Foreground fill tooltip', async () => {
  useEditorStore.setState({ foregroundColor: '#1a2b3c' });
  const user = userEvent.setup({ delay: null });
  render(<TooltipProvider><NewLayerDialog documentHeight={1000} documentWidth={1600} fill="white" name="Retouch"
    onFillChange={vi.fn()} onNameChange={vi.fn()} onOpenChange={vi.fn()} onSubmit={vi.fn()} open /></TooltipProvider>);
  await user.hover(screen.getByRole('radio', { name: 'Foreground' }));
  expect((await screen.findByRole('tooltip')).textContent).toContain('Foreground color #1A2B3C');
});
