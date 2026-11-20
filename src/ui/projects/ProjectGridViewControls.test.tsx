// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives';
import { ProjectGridViewControls } from './ProjectGridViewControls';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

afterEach(() => {
  cleanup();
});

it('surfaces By Product beside View and keeps the View popover checkbox synced', async () => {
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
  const checkbox = screen.getByRole('checkbox', { name: COPY.groupByProduct }) as HTMLInputElement;
  expect(checkbox.checked).toBe(false);

  await user.click(checkbox);
  expect(onGroupByProductChange).toHaveBeenCalledExactlyOnceWith(true);
});
