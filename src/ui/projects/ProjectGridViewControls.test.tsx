// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives';
import { ProjectGridViewControls } from './ProjectGridViewControls';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

afterEach(() => {
  cleanup();
});

it('surfaces By Product beside View and keeps it out of the View popover', async () => {
  const onGroupByProductChange = vi.fn();
  const user = userEvent.setup();

  render(
    <TooltipProvider>
      <ProjectGridViewControls
        groupByProduct={false}
        onGroupByProductChange={onGroupByProductChange}
        onSizeChange={vi.fn()}
        onSquareChange={vi.fn()}
        size={1}
        square={false}
      />
    </TooltipProvider>,
  );

  const directToggle = screen.getByRole('button', { name: COPY.byProduct });
  expect(directToggle.getAttribute('data-project-group-toggle')).toBe('true');
  expect(directToggle.getAttribute('aria-pressed')).toBe('false');
  await user.click(directToggle);
  expect(onGroupByProductChange).toHaveBeenCalledExactlyOnceWith(true);

  onGroupByProductChange.mockClear();
  await user.click(screen.getByRole('button', { name: COPY.view }));
  expect(screen.queryByRole('checkbox', { name: COPY.groupByProduct })).toBeNull();
});

it('View popover: the Square crop switch reports Square crop and the shared slider steps the thumbnail size', async () => {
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

  const size = screen.getByRole('slider', { name: COPY.size });
  expect(size.getAttribute('aria-valuenow')).toBe('1');
  fireEvent.keyDown(size, { key: 'ArrowRight' });
  expect(onSizeChange).toHaveBeenCalledExactlyOnceWith(2);
});
