// @vitest-environment jsdom
//
// Escape is Cancel/Close in Restore Version: it closes in review and after a
// failed outcome, but never while a restore is writing, and an outside click
// still does nothing.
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
  return { restore, close, restoreButton, settle: (o: ProjectVersionRestoreOutcome) => settle(o) };
}

const pressEscape = () => fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });

describe('ProjectVersionRestoreDialog Escape', () => {
  it('closes once with the target in review', () => {
    const { close, restore } = setup();
    pressEscape();
    expect(close).toHaveBeenCalledTimes(1);
    expect(close.mock.calls[0]?.[0]).toBe(target);
    expect(restore).not.toHaveBeenCalled();
  });

  it('is refused while a restore is pending', async () => {
    const { close, restoreButton } = setup();
    await act(async () => { fireEvent.click(restoreButton); });
    pressEscape();
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });

  it('closes once after a not-restored outcome', async () => {
    const { close, restoreButton, settle } = setup();
    await act(async () => { fireEvent.click(restoreButton); });
    await act(async () => { settle({ status: 'not-restored' }); });
    expect(screen.getByRole('alert')).toBeTruthy();
    pressEscape();
    expect(close).toHaveBeenCalledTimes(1);
    expect(close.mock.calls[0]?.[0]).toBe(target);
  });

  it('still ignores an outside click', async () => {
    const { close } = setup();
    // Radix attaches its outside-pointer listener on a timer after mounting.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    fireEvent.pointerDown(document.body);
    expect(close).not.toHaveBeenCalled();
  });
});
