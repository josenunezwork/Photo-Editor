// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { RenameLayerDialog } from './RenameLayerDialog';

afterEach(cleanup);

function renderRename(name: string, onSubmit = vi.fn()) {
  render(<TooltipProvider><RenameLayerDialog name={name} onNameChange={vi.fn()} onOpenChange={vi.fn()} onSubmit={onSubmit}
    open sourceLayer={{ name: 'Layer 1', type: 'raster' }} /></TooltipProvider>);
  return onSubmit;
}

it('shows why Rename is off while the name is unchanged and refuses Enter', () => {
  const onSubmit = renderRename('Layer 1');
  const rename = screen.getByRole('button', { name: 'Rename' });
  expect(rename.getAttribute('aria-disabled')).toBe('true');
  expect(rename.getAttribute('title')).toBe('The name is unchanged.');
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Name' }), { key: 'Enter' });
  fireEvent.click(rename);
  fireEvent.submit(rename.closest('form')!);
  expect(onSubmit).not.toHaveBeenCalled();
});

it('gives the blank-name reason on Rename and keeps the visible line', () => {
  renderRename('   ');
  const rename = screen.getByRole('button', { name: 'Rename' });
  expect(rename.getAttribute('aria-disabled')).toBe('true');
  expect(rename.getAttribute('title')).toBe('Enter a name to rename the layer.');
});

it('renames a changed name and shows the header layer context plus aligned current name', () => {
  const onSubmit = renderRename('Artwork');
  const dialog = screen.getByRole('dialog');
  const rename = screen.getByRole('button', { name: 'Rename' });
  expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
  expect(dialog.textContent).toContain('Layer 1 · Raster layer');
  const input = screen.getByRole('textbox', { name: 'Name' });
  expect(input.className).toContain('bg-control-fill');
  expect(input.className).not.toContain('bg-input');
  expect(rename.getAttribute('aria-disabled')).toBeNull();
  expect(rename.getAttribute('title')).toBeNull();
  expect(dialog.textContent).toContain('Current name: “Layer 1”');
  fireEvent.click(rename);
  expect(onSubmit).toHaveBeenCalledTimes(1);
});
