// @vitest-environment jsdom
//
// Restore and Cancel stay focusable (aria-disabled, not disabled) while a restore is pending, so
// focus never falls to the body and the dialog keeps its keyboard after a non-changed outcome.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectVersionRestoreDialog, type ProjectVersionRestoreOutcome } from './ProjectVersionRestoreDialog';

afterEach(cleanup);

const target = { projectId: 'p', ref: { id: 'r', title: 'Ref' }, version: { id: 'v' }, description: 'Version one' };

function setup() {
  let settle = (_outcome: ProjectVersionRestoreOutcome) => {};
  const restore = vi.fn(() => new Promise<ProjectVersionRestoreOutcome>(resolve => { settle = resolve; }));
  const close = vi.fn();
  render(<TooltipProvider><ProjectVersionRestoreDialog target={target} restore={restore} close={close} viewVersions={() => 'shown'} /></TooltipProvider>);
  const buttons = screen.getAllByRole('button');
  const cancelButton = buttons.find(b => /cancel/i.test(b.textContent ?? ''))!;
  const restoreButton = buttons.find(b => b !== cancelButton)!;
  return { restore, close, restoreButton, cancelButton, settle: (o: ProjectVersionRestoreOutcome) => settle(o) };
}

describe('ProjectVersionRestoreDialog pending focus', () => {
  it('keeps the Restore button focused and enabled while pending', async () => {
    const { restoreButton, restore } = setup();
    restoreButton.focus();
    await act(async () => { fireEvent.click(restoreButton); });
    expect(restore).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(restoreButton);
    expect((restoreButton as HTMLButtonElement).disabled).toBe(false);
    expect(restoreButton.getAttribute('aria-disabled')).toBe('true');
  });

  it('ignores Cancel and a second Restore while pending', async () => {
    const { restoreButton, cancelButton, close, restore } = setup();
    await act(async () => { fireEvent.click(restoreButton); });
    expect(cancelButton.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(cancelButton);
    fireEvent.click(restoreButton);
    expect(close).not.toHaveBeenCalled();
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('keeps focus inside the dialog and shows the alert after not-restored', async () => {
    const { restoreButton, settle } = setup();
    restoreButton.focus();
    await act(async () => { fireEvent.click(restoreButton); });
    await act(async () => { settle({ status: 'not-restored' }); });
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alertdialog').contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(restoreButton);
  });
});
