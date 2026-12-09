// @vitest-environment jsdom
import { createPortal } from 'react-dom';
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

it('keeps the full reset seat reachable, refuses an unavailable operation, and leaves strength reset to the label', async () => {
  const action = fixture(false);
  // Strength resets by double-clicking its own label in the effect parameters; no second seat here.
  expect(screen.queryByRole('button', { name: effectWorkspaceActionLabel('strength', 'exposure') })).toBeNull();
  expect(screen.queryByText(EFFECT_WORKSPACE_COPY.resetStrength)).toBeNull();
  const reset = screen.getByRole('button', { name: effectWorkspaceActionLabel('reset', 'exposure') });
  expect(reset.getAttribute('aria-disabled')).toBe('true');
  reset.focus(); expect(document.activeElement).toBe(reset);
  expect((await screen.findByRole('tooltip')).textContent).toBe(EFFECT_WORKSPACE_COPY.unavailableHelp);
  fireEvent.click(reset); expect(action).not.toHaveBeenCalled();
});

it('collapses management by default and omits unavailable Reveal and Undo seats', () => {
  fixture();
  const details = screen.getByText(EFFECT_WORKSPACE_COPY.actions).closest('details')!;
  expect(details.open).toBe(false);
  expect(screen.queryByRole('button', { name: EFFECT_WORKSPACE_COPY.revealSelected })).toBeNull();
  expect(screen.queryByRole('button', { name: EFFECT_WORKSPACE_COPY.undo })).toBeNull();
  fireEvent.click(screen.getByText(EFFECT_WORKSPACE_COPY.actions));
  expect(details.open).toBe(true);
  fireEvent.keyDown(details, { key: 'Escape' });
  expect(details.open).toBe(false);
  expect(document.activeElement).toBe(details.querySelector('summary'));
});
it('keeps Reveal actionable and shows the last change as status without an Undo text button', () => {
  const onReveal = vi.fn(), onUndo = vi.fn();
  render(<TooltipProvider><SelectedEffectToolbar node={{ id: 'effect', type: 'exposure', enabled: true, params: { exposure: 0 } }}
    index={0} total={1} filtering hidden known onAction={vi.fn()} onBack={vi.fn()} onReveal={onReveal}
    undoLabel="Exposure" onUndo={onUndo} message="" /></TooltipProvider>);
  fireEvent.click(screen.getByText(EFFECT_WORKSPACE_COPY.actions));
  fireEvent.click(screen.getByRole('button', { name: EFFECT_WORKSPACE_COPY.revealSelected }));
  expect(onReveal).toHaveBeenCalledOnce();
  expect(screen.getByRole('status').textContent).toBe('Exposure');
  expect(screen.queryByRole('button', { name: 'Undo Exposure' })).toBeNull();
  expect(screen.queryByRole('button', { name: EFFECT_WORKSPACE_COPY.undo })).toBeNull();
  // Up/Down stay: they are the only non-drag reorder.
  expect(screen.getByRole('button', { name: effectWorkspaceActionLabel('up', 'Exposure') })).toBeTruthy();
  expect(screen.getByRole('button', { name: effectWorkspaceActionLabel('down', 'Exposure') })).toBeTruthy();
});

it('uses no toolbar space without a selection or an available result', () => {
  const view = render(<TooltipProvider><SelectedEffectToolbar node={null} index={-1} total={0} filtering={false} hidden={false} known={false}
    onAction={vi.fn()} onBack={vi.fn()} onReveal={vi.fn()} undoLabel={null} onUndo={vi.fn()} message="" /></TooltipProvider>);
  expect(view.container.querySelector('[data-selected-effect-toolbar]')).toBeNull();
  expect(view.container.childElementCount).toBe(0);
  expect(view.container.textContent).toBe('');
});

it('leaves Escape inside a portaled review to that review', () => {
  render(<TooltipProvider><SelectedEffectToolbar node={{ id: 'effect', type: 'exposure', enabled: true, params: { exposure: 0 } }}
    index={0} total={1} filtering={false} hidden={false} known onAction={vi.fn()} onBack={vi.fn()} onReveal={vi.fn()}
    undoLabel={null} onUndo={vi.fn()} message="" management={createPortal(<button>Portal</button>, document.body)} /></TooltipProvider>);
  const summary = screen.getByText(EFFECT_WORKSPACE_COPY.actions), details = summary.closest('details')!;
  fireEvent.click(summary);
  const portal = screen.getByRole('button', { name: 'Portal' });
  portal.focus();
  fireEvent.keyDown(portal, { key: 'Escape' });
  expect(details.open).toBe(true);
  expect(document.activeElement).toBe(portal);
});
