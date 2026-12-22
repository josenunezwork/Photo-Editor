// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives';
import { ProjectGridViewControls } from './ProjectGridViewControls';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

afterEach(() => {
  cleanup();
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
