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

it('surfaces Group by product inside the View popover and toggles it cleanly', async () => {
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

  await user.click(screen.getByRole('button', { name: COPY.view }));
  const checkbox = screen.getByRole('checkbox', { name: COPY.groupByProduct }) as HTMLInputElement;
  expect(checkbox.checked).toBe(false);

  await user.click(checkbox);
  expect(onGroupByProductChange).toHaveBeenCalledExactlyOnceWith(true);
});
