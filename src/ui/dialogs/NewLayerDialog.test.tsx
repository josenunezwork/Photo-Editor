// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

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
