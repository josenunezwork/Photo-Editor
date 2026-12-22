// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

it('reads a percent of the canvas, and moves the picture and its line while it is typed', () => {
  const onPositionChange = vi.fn();
  const field = renderDialog(onPositionChange);
  field.focus();
  fireEvent.change(field, { target: { value: '25%' } });
  expect(onPositionChange).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog').textContent).toContain('Vertical at x = 200 px25% of 800 px width');
  fireEvent.blur(field);
  expect(onPositionChange).toHaveBeenCalledExactlyOnceWith(200);
});

it('lays out a whole grid as one Add, counting the guides as the figures are typed', () => {
  const onSubmitLayout = vi.fn();
  render(<TooltipProvider><NewGuideDialog documentHeight={600} documentWidth={800} onOpenChange={vi.fn()} onOrientationChange={vi.fn()}
    onPositionChange={vi.fn()} onSubmit={vi.fn()} onSubmitLayout={onSubmitLayout} open orientation="vertical" position={10} /></TooltipProvider>);
  fireEvent.click(screen.getByRole('radio', { name: 'Grid' }));
  const dialog = screen.getByRole('dialog');
  const type = (name: string, value: string) => fireEvent.change(screen.getByRole('spinbutton', { name }), { target: { value } });
  expect(dialog.textContent).toContain('4 guides');
  type('Rows', '1');
  expect(dialog.textContent).toContain('2 guides');
  type('Columns', '1');
  expect(screen.getByRole('button', { name: 'Add Guides' }).getAttribute('title')).toBe('Add a column, a row or a margin.');
  type('Margin', '500');
  expect(screen.getByRole('button', { name: 'Add Guides' }).getAttribute('title')).toBe('The margin and gutter leave no room. Make them smaller.');
  type('Margin', '50');
  expect(dialog.querySelectorAll('[data-new-guide-preview] line')).toHaveLength(4);
  fireEvent.submit(dialog.querySelector('form')!);
  expect(onSubmitLayout).toHaveBeenCalledExactlyOnceWith([
    { orientation: 'vertical', position: 50 }, { orientation: 'vertical', position: 750 },
    { orientation: 'horizontal', position: 50 }, { orientation: 'horizontal', position: 550 },
  ]);
});

it('says why a grid figure was lowered, and holds the first Enter', async () => {
  const user = userEvent.setup();
  const onSubmitLayout = vi.fn();
  render(<TooltipProvider><NewGuideDialog documentHeight={600} documentWidth={800} onOpenChange={vi.fn()} onOrientationChange={vi.fn()}
    onPositionChange={vi.fn()} onSubmit={vi.fn()} onSubmitLayout={onSubmitLayout} open orientation="vertical" position={10} /></TooltipProvider>);
  await user.click(screen.getByRole('radio', { name: 'Grid' }));
  const columns = screen.getByRole('spinbutton', { name: 'Columns' });
  await user.clear(columns);
  await user.type(columns, '90{Enter}');
  expect(onSubmitLayout).not.toHaveBeenCalled();
  expect(screen.getByRole('status').textContent).toMatch(/^Columns set to the 24\s?maximum\.$/u);
  await user.keyboard('{Enter}');
  expect(onSubmitLayout).toHaveBeenCalledTimes(1);
});
