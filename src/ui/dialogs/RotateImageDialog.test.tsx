// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { ROTATE_IMAGE_COPY, RotateImageDialog } from './RotateImageDialog';

const canvas = vi.hoisted(() => ({ turnCanvas: vi.fn() }));
vi.mock('@/ui/canvas/CanvasActionsContext', async (original) => ({
  ...await original<typeof import('@/ui/canvas/CanvasActionsContext')>(),
  useCanvasActions: () => canvas as unknown as CanvasActions,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useEditorStore.setState({ document: null, resourceBridge: null });
});

function openRotate(width = 1600, height = 1000) {
  useEditorStore.setState({ document: createBlankDocument(width, height, 'Photo') });
  const onOpenChange = vi.fn();
  render(<TooltipProvider><RotateImageDialog onOpenChange={onOpenChange} open /></TooltipProvider>);
  return { onOpenChange, user: userEvent.setup() };
}
const angle = () => screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Angle in degrees' });
const action = () => screen.getByRole('button', { name: 'Rotate' });

it('shows the larger canvas while the angle is typed, and turns right or left', async () => {
  const { onOpenChange, user } = openRotate();
  expect(action().getAttribute('title')).toBe(ROTATE_IMAGE_COPY.none);
  await user.clear(angle());
  await user.type(angle(), '30');
  expect(screen.getByText('1600 × 1000 → 1886 × 1668 px')).toBeTruthy();
  expect(screen.getByText(ROTATE_IMAGE_COPY.corners)).toBeTruthy();
  await user.click(screen.getByRole('radio', { name: 'Left' }));
  await user.click(action());
  expect(canvas.turnCanvas).toHaveBeenCalledExactlyOnceWith(-30);
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('turns from the keyboard alone, and says a right angle keeps every pixel', async () => {
  const { user } = openRotate();
  await user.clear(angle());
  await user.type(angle(), '90');
  expect(screen.getByText(ROTATE_IMAGE_COPY.exact)).toBeTruthy();
  await user.keyboard('{Enter}');
  expect(canvas.turnCanvas).toHaveBeenCalledExactlyOnceWith(90);
});

it('refuses an angle whose canvas is over the limit', async () => {
  const { user } = openRotate(16_000, 12_000);
  await user.clear(angle());
  await user.type(angle(), '45{Enter}');
  expect(action().getAttribute('title')).toBe('Too large: this device allows 16,384 px per side.');
  expect(canvas.turnCanvas).not.toHaveBeenCalled();
});
