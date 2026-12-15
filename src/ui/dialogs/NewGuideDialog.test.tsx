// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { NewGuideDialog } from './NewGuideDialog';
import { NEW_GUIDE_DIALOG_COPY } from './newGuideDialogCopy';

afterEach(cleanup);

function renderDialog(size: { w: number; h: number } | null, onSubmit = vi.fn()) {
  render(<TooltipProvider><NewGuideDialog documentHeight={size?.h ?? null} documentWidth={size?.w ?? null}
    onOpenChange={vi.fn()} onOrientationChange={vi.fn()} onPositionChange={vi.fn()} onSubmit={onSubmit}
    open orientation="vertical" position={10} /></TooltipProvider>);
  return { action: screen.getByRole('button', { name: 'Add Guide' }), onSubmit };
}

it('says why Add Guide is unavailable with no document, and submitting does nothing', () => {
  const { action, onSubmit } = renderDialog(null);
  expect(action.hasAttribute('disabled') || action.getAttribute('aria-disabled') === 'true').toBe(true);
  expect(action.getAttribute('title')).toBe(NEW_GUIDE_DIALOG_COPY.noDocumentReason);
  expect(document.getElementById(action.getAttribute('aria-describedby')!)?.textContent).toBe(NEW_GUIDE_DIALOG_COPY.noDocumentReason);
  fireEvent.submit(screen.getByRole('dialog').querySelector('form')!);
  expect(onSubmit).not.toHaveBeenCalled();
});

it('is unchanged with a document: enabled, no reason, submit adds the guide', () => {
  const { action, onSubmit } = renderDialog({ w: 800, h: 600 });
  const dialog = screen.getByRole('dialog');
  expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
  expect(dialog.textContent).toContain('800 × 600 px');
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.getByRole('radiogroup', { name: 'Guide orientation' })).toBeTruthy();
  expect(dialog.querySelector('[data-new-guide-row="orientation"]')?.className).toContain('grid-cols-[84px_1fr]');
  expect(dialog.querySelector('[data-new-guide-row="position"]')?.className).toContain('grid-cols-[84px_1fr]');
  expect(dialog.querySelector('[data-new-guide-preview="true"]')).not.toBeNull();
  expect(action.hasAttribute('disabled')).toBe(false);
  expect(screen.queryByText(NEW_GUIDE_DIALOG_COPY.noDocumentReason)).toBeNull();
  fireEvent.submit(dialog.querySelector('form')!);
  expect(onSubmit).toHaveBeenCalledWith(10);
});
