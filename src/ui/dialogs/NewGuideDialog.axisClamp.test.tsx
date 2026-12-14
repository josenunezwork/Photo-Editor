// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import type { GuideOrientation } from '@/model/Guide';
import { TooltipProvider } from '@/ui/primitives';

import { NewGuideDialog } from './NewGuideDialog';

const originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
beforeAll(() => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
});
afterAll(() => {
  if (originalScrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', originalScrollIntoView);
  else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});
afterEach(cleanup);

const onOrientationChange = vi.fn<(orientation: GuideOrientation) => void>();
const onPositionChange = vi.fn<(position: number) => void>();

function dialog(orientation: GuideOrientation, position: number) {
  return <TooltipProvider><NewGuideDialog documentHeight={600} documentWidth={1200} onOpenChange={vi.fn()}
    onOrientationChange={onOrientationChange} onPositionChange={onPositionChange} onSubmit={vi.fn()} open
    orientation={orientation} position={position} /></TooltipProvider>;
}

async function pick(user: ReturnType<typeof userEvent.setup>, option: string) {
  screen.getByRole('combobox', { name: 'Guide orientation' }).focus();
  await user.keyboard('{ArrowDown}');
  fireEvent.keyDown(await screen.findByRole('option', { name: option }), { key: 'Enter' });
}

it('says why the position moved when an orientation switch clamps it, and clears on a switch that does not', async () => {
  const user = userEvent.setup();
  const view = render(dialog('vertical', 1000));
  expect(screen.queryByRole('status')).toBeNull();

  await pick(user, 'Horizontal');
  expect(onPositionChange).toHaveBeenCalledWith(600);
  expect(onOrientationChange).toHaveBeenLastCalledWith('horizontal');
  view.rerender(dialog('horizontal', 600));
  const status = screen.getByRole('status').textContent ?? '';
  expect(status).toContain('1,000');
  expect(status).toContain('600');
  expect(status).toBe('Y position moved from 1,000 to 600 px, the canvas height.');

  onPositionChange.mockClear();
  await pick(user, 'Vertical');
  expect(onPositionChange).not.toHaveBeenCalled();
  view.rerender(dialog('vertical', 600));
  expect(screen.queryByRole('status')).toBeNull();
});
