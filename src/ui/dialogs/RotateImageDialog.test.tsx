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

it('enables Reset on invalid input and clears the field so blur does not re-commit', async () => {
  const { user } = openRotate();
  await user.clear(angle());
  await user.type(angle(), '99999');
  expect(screen.getByRole('alert').textContent).toContain('at most 180°');
  const reset = screen.getByRole('button', { name: 'Reset' });
  expect(reset.getAttribute('aria-disabled')).toBeNull();
  await user.click(reset);
  expect(angle().value).toBe('0');
  expect(angle().getAttribute('aria-invalid')).toBeNull();
  await user.tab();
  expect(angle().value).toBe('0');
  expect(screen.queryByRole('alert')).toBeNull();
});
