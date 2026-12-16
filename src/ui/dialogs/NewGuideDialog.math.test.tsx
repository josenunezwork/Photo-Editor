// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { NewGuideDialog } from './NewGuideDialog';

afterEach(cleanup);

function renderDialog(onPositionChange = vi.fn()) {
  render(<TooltipProvider><NewGuideDialog documentHeight={600} documentWidth={800} onOpenChange={vi.fn()}
    onOrientationChange={vi.fn()} onPositionChange={onPositionChange} onSubmit={vi.fn()} open orientation="vertical"
    position={10} /></TooltipProvider>);
  return screen.getByRole('spinbutton', { name: /position|x|y/i }) as HTMLInputElement;
}

it('position accepts "100+20" and commits 120', () => {
  const onPositionChange = vi.fn();
  const field = renderDialog(onPositionChange);
  field.focus();
  fireEvent.change(field, { target: { value: '100+20' } });
  fireEvent.blur(field);
  expect(onPositionChange).toHaveBeenCalledTimes(1);
  expect(onPositionChange).toHaveBeenCalledWith(120);
});

it('shows px as a suffix inside the field, outside the value and the accessible name', () => {
  const field = renderDialog();
  expect(field.value).toBe('10');
  expect(field.getAttribute('aria-label')).not.toMatch(/px/);
  const unit = screen.getByRole('dialog').querySelectorAll('[data-number-unit]');
  expect(unit).toHaveLength(1);
  expect(unit[0]!.textContent).toBe('px');
});
