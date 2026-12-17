// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { CanvasActionsProvider, useCanvasActionsRegistry, useCanvasActionsView, useOptionalCanvasActions } from './CanvasActionsContext';
import { useAgentCanvasGateway, type AgentCanvasGatewayCommands } from './hooks/useAgentCanvasGateway';

const renders = new Map<string, number>();
const count = (id: string) => { renders.set(id, (renders.get(id) ?? 0) + 1); };
const counted = (id: string) => renders.get(id) ?? 0;

afterEach(() => { cleanup(); renders.clear(); });

// The store hands the gateway one tabs array until it republishes.
const NO_TABS: [] = [];
const gatewayControl: { setBusy?: (busy: boolean) => void; setFit?: (fit: () => void) => void } = {};

function Gateway() {
  const registry = useCanvasActionsRegistry();
  const [busy, setBusy] = useState(true);
  const [fit, setFit] = useState<() => void>(() => vi.fn());
  gatewayControl.setBusy = setBusy;
  gatewayControl.setFit = setFit;
  useAgentCanvasGateway({
    activeDocumentTabId: 'tab-1',
    commands: { fitToWindow: fit } as unknown as AgentCanvasGatewayCommands,
    documentTabs: NO_TABS,
    documentTabsBusy: busy,
    creativeStudioRendererGeneration: 1,
    register: registry.setActions,
    publishView: registry.publishActionsView,
    renderPrecision: 'uint8',
  });
  return null;
}

function CommandConsumer() {
  count('command-consumer');
  const actions = useOptionalCanvasActions();
  return <button onClick={() => actions?.fitToWindow()} type="button">Fit</button>;
}

function ViewReader() {
  count('view-reader');
  const actions = useCanvasActionsView();
  return <output aria-label="tabs busy">{actions ? String(actions.documentTabsBusy) : 'none'}</output>;
}

it('a canvas tab-state change re-renders only the view readers, never every canvas-actions consumer', () => {
  render(<CanvasActionsProvider>
    <Gateway />
    <CommandConsumer />
    <ViewReader />
  </CanvasActionsProvider>);
  expect(screen.getByRole('status', { name: 'tabs busy' }).textContent).toBe('true');
  renders.clear();

  act(() => { gatewayControl.setBusy?.(false); });

  expect(counted('command-consumer')).toBe(0);
  expect(counted('view-reader')).toBeGreaterThan(0);
  expect(screen.getByRole('status', { name: 'tabs busy' }).textContent).toBe('false');

  // Command churn wakes nobody, and the consumer still dispatches to the latest command.
  const latestFit = vi.fn();
  renders.clear();
  act(() => { gatewayControl.setFit?.(() => latestFit); });
  expect(counted('command-consumer')).toBe(0);
  expect(counted('view-reader')).toBe(0);
  act(() => { screen.getByRole('button', { name: 'Fit' }).click(); });
  expect(latestFit).toHaveBeenCalledOnce();
});
