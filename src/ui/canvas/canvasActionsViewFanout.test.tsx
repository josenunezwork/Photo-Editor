// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { createTextContent, type TextContent } from '@/model/Layer';

import { CanvasActionsProvider, useCanvasActionsRegistry, useCanvasActionsView, useInlineTextStyle, useOptionalCanvasActions } from './CanvasActionsContext';
import { useAgentCanvasGateway, type AgentCanvasGatewayCommands } from './hooks/useAgentCanvasGateway';

const renders = new Map<string, number>();
const count = (id: string) => { renders.set(id, (renders.get(id) ?? 0) + 1); };
const counted = (id: string) => renders.get(id) ?? 0;

afterEach(() => { cleanup(); renders.clear(); });

// The store hands the gateway one tabs array until it republishes.
const NO_TABS: [] = [];
const gatewayControl: {
  setBusy?: (busy: boolean) => void;
  setFit?: (fit: () => void) => void;
  publishInlineTextStyle?: (style: TextContent | null) => void;
} = {};

function Gateway() {
  const registry = useCanvasActionsRegistry();
  const [busy, setBusy] = useState(true);
  const [fit, setFit] = useState<() => void>(() => vi.fn());
  gatewayControl.setBusy = setBusy;
  gatewayControl.setFit = setFit;
  gatewayControl.publishInlineTextStyle = registry.publishInlineTextStyle;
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

function InlineTextStyleReader() {
  count('inline-text-style-reader');
  const style = useInlineTextStyle();
  return <output aria-label="inline font">{style?.fontFamily ?? 'none'}</output>;
}

it('a canvas tab-state change re-renders only the view readers, never every canvas-actions consumer', () => {
  render(<CanvasActionsProvider>
    <Gateway />
    <CommandConsumer />
    <ViewReader />
    <InlineTextStyleReader />
  </CanvasActionsProvider>);
  expect(screen.getByRole('status', { name: 'tabs busy' }).textContent).toBe('true');
  renders.clear();

  act(() => { gatewayControl.setBusy?.(false); });

  expect(counted('command-consumer')).toBe(0);
  expect(counted('inline-text-style-reader')).toBe(0);
  expect(counted('view-reader')).toBeGreaterThan(0);
  expect(screen.getByRole('status', { name: 'tabs busy' }).textContent).toBe('false');

  // Inline text style updates wake only inline-text-style readers, not view or command consumers.
  renders.clear();
  act(() => {
    gatewayControl.publishInlineTextStyle?.({
      ...createTextContent(200, 100),
      fontFamily: 'Georgia, "Times New Roman", serif',
    });
  });
  expect(counted('command-consumer')).toBe(0);
  expect(counted('view-reader')).toBe(0);
  expect(counted('inline-text-style-reader')).toBeGreaterThan(0);
  expect(screen.getByRole('status', { name: 'inline font' }).textContent).toBe('Georgia, "Times New Roman", serif');

  // Command churn wakes nobody, and the consumer still dispatches to the latest command.
  const latestFit = vi.fn();
  renders.clear();
  act(() => { gatewayControl.setFit?.(() => latestFit); });
  expect(counted('command-consumer')).toBe(0);
  expect(counted('view-reader')).toBe(0);
  expect(counted('inline-text-style-reader')).toBe(0);
  act(() => { screen.getByRole('button', { name: 'Fit' }).click(); });
  expect(latestFit).toHaveBeenCalledOnce();
});
