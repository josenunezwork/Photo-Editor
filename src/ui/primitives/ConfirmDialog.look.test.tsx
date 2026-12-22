// @vitest-environment jsdom
// The confirmation shell speaks the dialog language (docs/design/dialog-language.md): a header tile,
// a quiet Cancel, one filled primary (a destructive one has no border), and the pinned footer band.
import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  CONFIRM_ACTION_BUTTON_CLASS,
  CONFIRM_CANCEL_BUTTON_CLASS,
  CONFIRM_DANGER_BUTTON_CLASS,
  ConfirmDialog,
} from './ConfirmDialog';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_PINNED_FOOTER_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from './dialogLayout';

afterEach(cleanup);

const base = { body: 'This cannot be undone.', confirmLabel: 'Delete', onConfirm: vi.fn(), onOpenChange: vi.fn(), open: true, title: 'Delete Project' };
const tokens = (element: HTMLElement) => element.className.split(/\s+/u);

describe('ConfirmDialog look', () => {
  it('shares the form dialogs\' primary (with its hover ring) and Cancel instead of copies', () => {
    expect(CONFIRM_ACTION_BUTTON_CLASS).toBe(DIALOG_SUBMIT_BUTTON_CLASS);
    expect(CONFIRM_CANCEL_BUTTON_CLASS).toBe(DIALOG_CANCEL_BUTTON_CLASS);
    expect(CONFIRM_ACTION_BUTTON_CLASS).toContain('hover:ring-1');
  });

  it('draws a destructive confirm as a filled danger button with no border or ring', () => {
    render(createElement(ConfirmDialog, base));
    const classes = tokens(screen.getByRole('button', { name: 'Delete' }));
    expect(classes).toContain('bg-danger-action');
    expect(classes).toContain('text-white');
    expect(classes.filter((name) => /^(border|ring)(-|$)/u.test(name))).toEqual([]);
    expect(classes).toContain('focus-ring-danger');
    expect(screen.getByRole('button', { name: 'Delete' }).className).toBe(CONFIRM_DANGER_BUTTON_CLASS);
  });

  it('keeps Cancel quiet: no border, no fill at rest, same action height as other dialogs', () => {
    render(createElement(ConfirmDialog, base));
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(cancel.className).toBe(CONFIRM_CANCEL_BUTTON_CLASS);
    const classes = tokens(cancel);
    expect(classes.filter((name) => /^(border|bg)-/u.test(name) && !name.startsWith('hover:'))).toEqual([]);
    expect(classes).toContain('text-secondary');
    for (const name of DIALOG_ACTION_HEIGHT_CLASS.split(' ')) expect(classes).toContain(name);
  });

  it('uses the one filled action primary for a non-destructive tone', () => {
    render(createElement(ConfirmDialog, { ...base, tone: 'tool' }));
    const primary = screen.getByRole('button', { name: 'Delete' });
    expect(primary.className).toBe(CONFIRM_ACTION_BUTTON_CLASS);
    expect(tokens(primary)).toContain('bg-action');
    expect(tokens(primary)).not.toContain('bg-danger-action');
    expect(document.querySelector('[data-dialog-icon-tile]')).toBeNull();
  });

  it('puts the actions in the pinned footer band on the shared surface, outside the scrolling body', () => {
    render(createElement(ConfirmDialog, base));
    const dialog = screen.getByRole('alertdialog');
    expect(tokens(dialog)).toEqual(expect.arrayContaining(['rounded-dialog', 'bg-elevated', 'shadow-dialog']));
    const footer = screen.getByRole('button', { name: 'Cancel' }).closest('[class*="bg-dialog-footer"]') as HTMLElement;
    expect(footer.className).toBe(DIALOG_PINNED_FOOTER_CLASS);
    expect(footer.parentElement).toBe(dialog);
    expect(footer.contains(screen.getByRole('button', { name: 'Delete' }))).toBe(true);
  });

  it('shows a danger header tile by default and keeps a caller glyph and subtitle', () => {
    render(createElement(ConfirmDialog, { ...base, subtitle: 'Scene project' }));
    expect(document.querySelector('[data-dialog-icon-tile]')?.getAttribute('data-dialog-icon-tile')).toBe('danger');
    expect(screen.getByText('Scene project')).toBeTruthy();
  });
});
