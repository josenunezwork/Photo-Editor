// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives';
import { ProjectGridShortcutsButton, ProjectGridViewControls } from './ProjectGridViewControls';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

afterEach(() => {
  cleanup();
});

it('holds By Product in the View popover as the Arrange row, and the trigger says so while it is on', async () => {
  const onGroupByProductChange = vi.fn();
  const user = userEvent.setup();
  const props = { onGroupByProductChange, onSizeChange: vi.fn(), onSquareChange: vi.fn(), size: 1, square: false };
  const { rerender } = render(<TooltipProvider><ProjectGridViewControls groupByProduct={false} {...props} /></TooltipProvider>);

  // Nothing about grouping sits in the toolbar any more: only the View trigger.
  expect(screen.queryByRole('button', { name: COPY.byProduct })).toBeNull();
  expect(document.querySelector('[data-project-group-toggle]')).toBeNull();
  await user.click(screen.getByRole('button', { name: COPY.view }));
  const arrange = within(screen.getByRole('group', { name: COPY.arrange }));
  expect(arrange.getByRole('button', { name: COPY.arrangeGrid }).getAttribute('aria-pressed')).toBe('true');
  const byProduct = arrange.getByRole('button', { name: COPY.byProduct });
  expect(byProduct.getAttribute('data-project-group-toggle')).toBe('true');
  expect(byProduct.getAttribute('aria-pressed')).toBe('false');
  expect(byProduct.classList).toContain('btn-segment');
  await user.click(byProduct);
  expect(onGroupByProductChange).toHaveBeenCalledExactlyOnceWith(true);

  onGroupByProductChange.mockClear();
  await user.click(arrange.getByRole('button', { name: COPY.arrangeGrid }));
  expect(onGroupByProductChange).toHaveBeenCalledExactlyOnceWith(false);

  rerender(<TooltipProvider><ProjectGridViewControls groupByProduct {...props} /></TooltipProvider>);
  expect(screen.getByRole('button', { name: COPY.viewGrouped })).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.byProduct }).getAttribute('aria-pressed')).toBe('true');
});

it('View popover: the Square crop switch reports Square crop and S, M, L buttons set the thumbnail size', async () => {
  const onSizeChange = vi.fn();
  const onSquareChange = vi.fn();
  const user = userEvent.setup();

  render(
    <TooltipProvider>
      <ProjectGridViewControls groupByProduct={false} onGroupByProductChange={vi.fn()} onSizeChange={onSizeChange} onSquareChange={onSquareChange} size={1} square />
    </TooltipProvider>,
  );

  await user.click(screen.getByRole('button', { name: COPY.view }));
  const square = screen.getByRole<HTMLInputElement>('switch', { name: COPY.square });
  expect(square.checked).toBe(true);
  await user.click(square);
  expect(onSquareChange).toHaveBeenCalledExactlyOnceWith(false);

  expect(screen.queryByRole('slider')).toBeNull();
  const sizes = within(screen.getByRole('group', { name: COPY.size }));
  expect(sizes.getAllByRole('button').map(button => button.textContent)).toEqual(['S', 'M', 'L']);
  expect(sizes.getByRole('button', { name: 'Medium' }).getAttribute('aria-pressed')).toBe('true');
  expect(sizes.getByRole('button', { name: 'Small' }).classList).toContain('btn-segment');
  await user.click(sizes.getByRole('button', { name: 'Large' }));
  expect(onSizeChange).toHaveBeenCalledExactlyOnceWith(2);
});

it.each([true, false])('lists G among the shortcuts only in By Product (%s)', async byProduct => {
  const user = userEvent.setup();
  render(<TooltipProvider><ProjectGridShortcutsButton byProduct={byProduct} /></TooltipProvider>);
  await user.click(screen.getByRole('button', { name: COPY.shortcuts }));
  const list = (await screen.findByRole('tooltip')).textContent;
  expect(list).toContain(COPY.keyboard[0]![1]);
  expect(list?.includes(COPY.keyboardByProduct[0]![1])).toBe(byProduct);
});
