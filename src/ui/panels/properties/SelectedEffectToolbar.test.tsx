// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives';
import { SelectedEffectToolbar } from './SelectedEffectToolbar';
import { EFFECT_WORKSPACE_COPY, effectWorkspaceActionLabel } from './effectWorkspaceCopy';

beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function fixture(known = true, filtering = false) {
  const onAction = vi.fn();
  render(<TooltipProvider delayDuration={0}><SelectedEffectToolbar node={{ id: 'effect', type: 'exposure', enabled: true, opacity: 1, params: { exposure: 0 } }}
    index={0} total={1} filtering={filtering} hidden={false} known={known} onAction={onAction} onBack={vi.fn()}
    onReveal={vi.fn()} undoLabel={null} onUndo={vi.fn()} message="" /></TooltipProvider>);
  return onAction;
}

it('makes disabled reorder endpoints keyboard-reachable with their actual reason', async () => {
  const action = fixture();
  const up = screen.getByRole('button', { name: effectWorkspaceActionLabel('up', 'Exposure') });
  expect(up.getAttribute('aria-disabled')).toBe('true');
  up.focus(); expect(document.activeElement).toBe(up);
  expect(await screen.findByRole('tooltip')).toHaveProperty('textContent', EFFECT_WORKSPACE_COPY.atTop);
  fireEvent.click(up); expect(action).not.toHaveBeenCalled();
  const down = screen.getByRole('button', { name: effectWorkspaceActionLabel('down', 'Exposure') });
  down.focus(); expect(document.activeElement).toBe(down);
  expect((await screen.findByRole('tooltip')).textContent).toBe(EFFECT_WORKSPACE_COPY.atBottom);
  fireEvent.click(down); expect(action).not.toHaveBeenCalled();
});

it('explains filtered reorder refusal and does not dispatch the action', async () => {
  const action = fixture(true, true);
  const up = screen.getByRole('button', { name: effectWorkspaceActionLabel('up', 'Exposure') });
  up.focus();
  expect((await screen.findByRole('tooltip')).textContent).toBe(EFFECT_WORKSPACE_COPY.reorderHelp);
  fireEvent.click(up); expect(action).not.toHaveBeenCalled();
});

it('keeps reset seats reachable and refuses disabled strength and unavailable operation resets', async () => {
  const action = fixture(false);
  const strength = screen.getByRole('button', { name: effectWorkspaceActionLabel('strength', 'exposure') });
  strength.focus(); expect(document.activeElement).toBe(strength);
  expect((await screen.findByRole('tooltip')).textContent).toBe(EFFECT_WORKSPACE_COPY.fullStrength);
  fireEvent.click(strength); expect(action).not.toHaveBeenCalled();
  const reset = screen.getByRole('button', { name: effectWorkspaceActionLabel('reset', 'exposure') });
  expect(reset.getAttribute('aria-disabled')).toBe('true');
  reset.focus(); expect(document.activeElement).toBe(reset);
  expect((await screen.findByRole('tooltip')).textContent).toBe(EFFECT_WORKSPACE_COPY.unavailableHelp);
  fireEvent.click(reset); expect(action).not.toHaveBeenCalled();
});
