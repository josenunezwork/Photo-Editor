// @vitest-environment jsdom
import { createPortal } from 'react-dom';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives';
import { getOpDefinition } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { SelectedEffectStateControls } from './SelectedEffectStateControls';
import { SelectedEffectToolbar } from './SelectedEffectToolbar';
import { EFFECT_WORKSPACE_COPY, effectWorkspaceActionLabel, selectedEffectToggleLabel } from './effectWorkspaceCopy';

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

it('names each menu action in words beside its icon', () => {
  fixture();
  for (const [action, text] of [['up', 'Move Up'], ['down', 'Move Down'], ['duplicate', 'Duplicate'], ['delete', 'Delete']] as const) {
    expect(screen.getByRole('button', { name: effectWorkspaceActionLabel(action, 'Exposure') }).textContent).toBe(text);
  }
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
  const details = screen.getByLabelText(EFFECT_WORKSPACE_COPY.actions).closest('details')!;
  expect(details.open).toBe(false);
  expect(screen.queryByRole('button', { name: EFFECT_WORKSPACE_COPY.revealSelected })).toBeNull();
  expect(screen.queryByRole('button', { name: EFFECT_WORKSPACE_COPY.undo })).toBeNull();
  fireEvent.click(screen.getByLabelText(EFFECT_WORKSPACE_COPY.actions));
  expect(details.open).toBe(true);
  fireEvent.keyDown(details, { key: 'Escape' });
  expect(details.open).toBe(false);
  expect(document.activeElement).toBe(details.querySelector('summary'));
});
it('keeps Reveal actionable and shows the last change as status without an Undo text button', () => {
  const onReveal = vi.fn(), onUndo = vi.fn();
  render(<TooltipProvider><SelectedEffectToolbar node={{ id: 'effect', type: 'exposure', enabled: true, params: { exposure: 0 } }}
    index={0} total={1} filtering hidden known onAction={vi.fn()} onBack={vi.fn()} onReveal={onReveal}
    undoLabel="Duplicate Exposure adjustment" onUndo={onUndo} message="" /></TooltipProvider>);
  fireEvent.click(screen.getByLabelText(EFFECT_WORKSPACE_COPY.actions));
  fireEvent.click(screen.getByRole('button', { name: EFFECT_WORKSPACE_COPY.revealSelected }));
  expect(onReveal).toHaveBeenCalledOnce();
  expect(screen.getByRole('status').textContent).toBe('Duplicate Exposure adjustment');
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
  const summary = screen.getByLabelText(EFFECT_WORKSPACE_COPY.actions), details = summary.closest('details')!;
  fireEvent.click(summary);
  const portal = screen.getByRole('button', { name: 'Portal' });
  portal.focus();
  fireEvent.keyDown(portal, { key: 'Escape' });
  expect(details.open).toBe(true);
  expect(document.activeElement).toBe(portal);
});

function headerFixture(node: AdjustmentNode, options: { eligible?: boolean; known?: boolean } = {}) {
  const onAction = vi.fn(), onToggle = vi.fn();
  const known = options.known ?? true;
  render(<TooltipProvider delayDuration={0}><SelectedEffectToolbar node={node} index={0} total={1} filtering={false} hidden={false}
    known={known} onAction={onAction} onBack={vi.fn()} onReveal={vi.fn()} undoLabel={null} message=""
    stateToggle={<SelectedEffectStateControls eligible={options.eligible ?? true} known={known} label="Exposure" node={node} onToggle={onToggle} />} /></TooltipProvider>);
  return { onAction, onToggle };
}

it('puts the on/off eye in the header, outside the menu, and toggles in one click', () => {
  const { onToggle } = headerFixture({ id: 'effect', type: 'exposure', enabled: true, params: { exposure: 0 } });
  const eye = screen.getByRole('button', { name: selectedEffectToggleLabel('Exposure', true) });
  expect(eye.closest('details')).toBeNull();
  expect(screen.queryByText('Disable Effect')).toBeNull();
  expect(screen.queryByText('Enabled in stack')).toBeNull();
  fireEvent.click(eye);
  expect(onToggle).toHaveBeenCalledOnce();
});

it('offers Enable on a disabled effect and keeps each refusal reason on the eye', async () => {
  headerFixture({ id: 'effect', type: 'exposure', enabled: false, params: { exposure: 0 } });
  expect(screen.getByRole('button', { name: selectedEffectToggleLabel('Exposure', false) })).toBeTruthy();
  cleanup();
  const lut = headerFixture({ id: 'lut', type: '3d-lut', enabled: false, disabledReason: 'missing-lut-asset', params: { assetId: '', digest: '' } });
  const refused = screen.getByRole('button', { name: selectedEffectToggleLabel('Exposure', false) });
  expect(refused.getAttribute('aria-disabled')).toBe('true');
  refused.focus();
  expect((await screen.findByRole('tooltip')).textContent).toBe(EFFECT_WORKSPACE_COPY.missingLutHelp);
  fireEvent.click(refused); expect(lut.onToggle).not.toHaveBeenCalled();
  cleanup();
  const stale = headerFixture({ id: 'effect', type: 'exposure', enabled: true, params: { exposure: 0 } }, { eligible: false });
  const ineligible = screen.getByRole('button', { name: selectedEffectToggleLabel('Exposure', true) });
  ineligible.focus();
  expect((await screen.findByRole('tooltip')).textContent).toBe(EFFECT_WORKSPACE_COPY.selectedTargetUnavailable);
  fireEvent.click(ineligible); expect(stale.onToggle).not.toHaveBeenCalled();
});

it('shows the menu as an icon with its name and resets to defaults from the header', () => {
  const { onAction } = headerFixture({ id: 'effect', type: 'exposure', enabled: true, params: { exposure: 0 } });
  const summary = screen.getByLabelText(EFFECT_WORKSPACE_COPY.actions);
  expect(summary.textContent).toBe('');
  expect(summary.querySelector('svg')).not.toBeNull();
  const reset = screen.getByRole('button', { name: effectWorkspaceActionLabel('reset', 'Exposure') });
  expect(reset.closest('details')).toBeNull();
  fireEvent.click(reset);
  expect(onAction).toHaveBeenCalledWith('reset');
  expect(screen.queryByText(EFFECT_WORKSPACE_COPY.fullReset)).toBeNull();
});

it('refuses Reset with a reason while every setting is already at its default', async () => {
  const params = Object.fromEntries(getOpDefinition('exposure').params.map(spec => [spec.name, spec.defaultValue])) as AdjustmentNode['params'];
  const { onAction } = headerFixture({ id: 'effect', type: 'exposure', enabled: true, params });
  const reset = () => screen.getByRole('button', { name: effectWorkspaceActionLabel('reset', 'Exposure') });
  expect(reset().getAttribute('aria-disabled')).toBe('true');
  reset().focus();
  expect((await screen.findByRole('tooltip')).textContent).toBe(EFFECT_WORKSPACE_COPY.atDefaults);
  fireEvent.click(reset()); expect(onAction).not.toHaveBeenCalled();
  cleanup();
  // Strength is part of what Reset restores.
  headerFixture({ id: 'effect', type: 'exposure', enabled: true, opacity: 0.5, params });
  expect(reset().getAttribute('aria-disabled')).toBeNull();
});

it('keeps a 3D LUT reset behind the menu with its warning, not in the header', () => {
  headerFixture({ id: 'lut', type: '3d-lut', enabled: true, params: { assetId: 'lut-a', digest: 'sha256:a' } });
  const reset = screen.getByRole('button', { name: effectWorkspaceActionLabel('reset', '3D LUT') });
  expect(reset.closest('details')).not.toBeNull();
  expect(reset.textContent).toBe(EFFECT_WORKSPACE_COPY.fullReset);
  expect(screen.getAllByRole('button', { name: effectWorkspaceActionLabel('reset', '3D LUT') })).toHaveLength(1);
  expect(screen.getByText(EFFECT_WORKSPACE_COPY.fullResetHelp)).toBeTruthy();
});

it('describes a Levels adjustment in one vocabulary, without the internal category', () => {
  headerFixture({ id: 'levels', type: 'levels', enabled: true, params: {} } as unknown as AdjustmentNode);
  const header = document.querySelector('[data-selected-effect-toolbar]')!;
  expect(header.textContent).toContain('Adjustment 1 of 1');
  expect(header.textContent).not.toContain('Tone');
  expect(header.textContent).not.toMatch(/\beffect\b/i);
});

it('names the eye as the compare control in its tooltip', async () => {
  headerFixture({ id: 'effect', type: 'exposure', enabled: true, params: { exposure: 0 } });
  const eye = screen.getByRole('button', { name: selectedEffectToggleLabel('Exposure', true) });
  eye.focus();
  expect((await screen.findByRole('tooltip')).textContent).toBe('Hide Exposure to compare');
  cleanup();
  headerFixture({ id: 'effect', type: 'exposure', enabled: false, params: { exposure: 0 } });
  screen.getByRole('button', { name: selectedEffectToggleLabel('Exposure', false) }).focus();
  expect((await screen.findByRole('tooltip')).textContent).toBe('Show Exposure');
});

it('wraps a long status to two lines instead of truncating it', () => {
  render(<TooltipProvider><SelectedEffectToolbar node={null} index={-1} total={0} filtering={false} hidden={false} known={false}
    onAction={vi.fn()} onBack={vi.fn()} onReveal={vi.fn()} undoLabel={null} message={EFFECT_WORKSPACE_COPY.dragUnconfirmed} /></TooltipProvider>);
  const status = screen.getByRole('status');
  expect(status.textContent).toBe(EFFECT_WORKSPACE_COPY.dragUnconfirmed);
  expect(status.classList.contains('truncate')).toBe(false);
  expect(status.classList.contains('line-clamp-2')).toBe(true);
  expect(status.hasAttribute('title')).toBe(false);
});

it('gives the actions menu a shared tooltip instead of a native title', async () => {
  fixture();
  const summary = screen.getByLabelText(EFFECT_WORKSPACE_COPY.actions);
  expect(summary.hasAttribute('title')).toBe(false);
  summary.focus();
  expect((await screen.findByRole('tooltip')).textContent).toBe(EFFECT_WORKSPACE_COPY.actions);
});

it('uses sentence case and the word adjustment throughout the workspace copy', () => {
  const all = Object.values(EFFECT_WORKSPACE_COPY);
  expect(all.filter(text => /\beffects?\b/i.test(text))).toEqual([]);
  expect(EFFECT_WORKSPACE_COPY.resetStrength).toBe('Reset strength');
  expect(EFFECT_WORKSPACE_COPY.fullReset).toBe('Full reset');
});

it('drops an undo status that only repeats the selected adjustment\'s name', () => {
  render(<TooltipProvider><SelectedEffectToolbar node={{ id: 'effect', type: 'exposure', enabled: true, params: { exposure: 0 } }}
    index={0} total={1} filtering={false} hidden={false} known onAction={vi.fn()} onBack={vi.fn()} onReveal={vi.fn()}
    undoLabel="Exposure" message="" /></TooltipProvider>);
  expect(screen.queryByRole('status')).toBeNull();
});

it('lets a long effect name wrap instead of truncating it', () => {
  render(<TooltipProvider><SelectedEffectToolbar node={{ id: 'effect', type: 'color-temperature', enabled: true, opacity: 1, params: {} } as unknown as AdjustmentNode}
    index={0} total={3} filtering={false} hidden={false} known={true} onAction={vi.fn()} onBack={vi.fn()}
    onReveal={vi.fn()} undoLabel={null} message="" /></TooltipProvider>);
  const title = document.querySelector('[data-effect-title]')!;
  expect(title.textContent).toContain('Color Temperature');
  const name = title.children[0] as HTMLElement;
  expect(name.className).not.toContain('truncate');
  expect(name.className).toContain('break-words');
});

it('closes the actions menu on outside pointerdown while ignoring portaled focus layers', () => {
  render(
    <TooltipProvider>
      <SelectedEffectToolbar
        node={{ id: 'effect', type: 'exposure', enabled: true, opacity: 1, params: { exposure: 0 } }}
        index={0}
        total={1}
        filtering={false}
        hidden={false}
        known
        onAction={vi.fn()}
        onBack={vi.fn()}
        onReveal={vi.fn()}
        undoLabel={null}
        message=""
        management={createPortal(<div data-gimpshop-focus-layer="true"><button type="button">Review Action</button></div>, document.body)}
      />
      <button type="button">Canvas</button>
    </TooltipProvider>,
  );
  const summary = screen.getByLabelText(EFFECT_WORKSPACE_COPY.actions);
  const details = summary.closest('details')!;
  fireEvent.click(summary);
  expect(details.open).toBe(true);

  fireEvent.pointerDown(screen.getByRole('button', { name: 'Review Action' }));
  expect(details.open).toBe(true);

  fireEvent.pointerDown(screen.getByRole('button', { name: 'Canvas' }));
  expect(details.open).toBe(false);
});

it('closes the actions menu after duplicate, delete, or LUT reset but keeps it open for reorder nudges', () => {
  const onAction = vi.fn();
  render(
    <TooltipProvider>
      <SelectedEffectToolbar
        node={{ id: 'effect', type: 'exposure', enabled: true, opacity: 1, params: { exposure: 0 } }}
        index={1}
        total={3}
        filtering={false}
        hidden={false}
        known
        onAction={onAction}
        onBack={vi.fn()}
        onReveal={vi.fn()}
        undoLabel={null}
        message=""
      />
    </TooltipProvider>,
  );
  const summary = screen.getByLabelText(EFFECT_WORKSPACE_COPY.actions);
  const details = summary.closest('details')!;

  fireEvent.click(summary);
  expect(details.open).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: effectWorkspaceActionLabel('up', 'Exposure') }));
  expect(onAction).toHaveBeenCalledWith('up');
  expect(details.open).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: effectWorkspaceActionLabel('duplicate', 'Exposure') }));
  expect(onAction).toHaveBeenCalledWith('duplicate');
  expect(details.open).toBe(false);

  fireEvent.click(summary);
  expect(details.open).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: effectWorkspaceActionLabel('delete', 'Exposure') }));
  expect(onAction).toHaveBeenCalledWith('delete');
  expect(details.open).toBe(false);

  cleanup();
  const onLutAction = vi.fn();
  render(
    <TooltipProvider>
      <SelectedEffectToolbar
        node={{ id: 'lut', type: '3d-lut', enabled: true, params: { assetId: 'lut-a', digest: 'sha256:a' } }}
        index={0}
        total={1}
        filtering={false}
        hidden={false}
        known
        onAction={onLutAction}
        onBack={vi.fn()}
        onReveal={vi.fn()}
        undoLabel={null}
        message=""
      />
    </TooltipProvider>,
  );
  const lutSummary = screen.getByLabelText(EFFECT_WORKSPACE_COPY.actions);
  const lutDetails = lutSummary.closest('details')!;
  fireEvent.click(lutSummary);
  expect(lutDetails.open).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: effectWorkspaceActionLabel('reset', '3D LUT') }));
  expect(onLutAction).toHaveBeenCalledWith('reset');
  expect(lutDetails.open).toBe(false);
});

it('puts Back first, before the name, then the eye, reset and the actions menu last', () => {
  headerFixture({ id: 'effect', type: 'exposure', enabled: true, params: { exposure: 0 } });
  const back = screen.getByRole('button', { name: EFFECT_WORKSPACE_COPY.backToStack });
  const title = document.querySelector('[data-effect-title]')!;
  const eye = screen.getByRole('button', { name: selectedEffectToggleLabel('Exposure', true) });
  const reset = screen.getByRole('button', { name: effectWorkspaceActionLabel('reset', 'Exposure') });
  const menu = screen.getByLabelText(EFFECT_WORKSPACE_COPY.actions);
  const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(follows(back, title)).toBe(true);
  expect(follows(title, eye)).toBe(true);
  expect(follows(eye, reset)).toBe(true);
  expect(follows(reset, menu)).toBe(true);
});
