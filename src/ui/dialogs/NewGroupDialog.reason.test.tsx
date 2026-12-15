// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { NewGroupDialog } from './NewGroupDialog';

afterEach(cleanup);

function renderGroup(name: string, onSubmit = vi.fn()) {
  render(<TooltipProvider><NewGroupDialog documentHeight={1000} documentWidth={1600} name={name} onNameChange={vi.fn()}
    onOpenChange={vi.fn()} onSubmit={onSubmit} open /></TooltipProvider>);
  return onSubmit;
}

it('says why Create Group is off for a blank name and refuses it', () => {
  const onSubmit = renderGroup('  ');
  const create = screen.getByRole('button', { name: 'Create Group' });
  expect(create.getAttribute('aria-disabled')).toBe('true');
  expect(create.getAttribute('title')).toBe('Enter a name to create the group.');
  fireEvent.click(create);
  expect(onSubmit).not.toHaveBeenCalled();
});

it('shows the document size in the header subtitle with no summary box inside the form', () => {
  const onSubmit = renderGroup('Retouch');
  const dialog = screen.getByRole('dialog');
  const text = dialog.textContent ?? '';
  expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
  expect(text).toContain('1600 × 1000 px');
  expect(text).not.toContain('Group layer');
  expect(text).not.toContain('New group');
  expect(dialog.querySelector('form')?.textContent).not.toContain('1600');
  const input = screen.getByRole('textbox', { name: 'Name' });
  expect(input.className).toContain('bg-control-fill');
  expect(input.className).not.toContain('bg-input');
  fireEvent.click(screen.getByRole('button', { name: 'Create Group' }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
});
