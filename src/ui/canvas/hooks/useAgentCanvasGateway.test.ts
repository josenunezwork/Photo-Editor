// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useAgentCanvasGateway, type AgentCanvasGatewayCommands } from './useAgentCanvasGateway';

describe('useAgentCanvasGateway', () => {
  it('assembles, registers, and clears the exact action surface', () => {
    const register = vi.fn();
    const commands = {} as AgentCanvasGatewayCommands;
    const { unmount } = renderHook(() => useAgentCanvasGateway({
      activeDocumentTabId: 'tab-1',
      commands,
      documentTabs: [],
      documentTabsBusy: false,
      creativeStudioRendererGeneration: 4,
      register,
      renderPrecision: 'uint8',
    }));

    expect(register).toHaveBeenCalledWith(expect.objectContaining({
      activeDocumentTabId: 'tab-1',
      canAddDocumentTab: true,
      documentTabs: [],
      documentTabsBusy: false,
      creativeStudioRendererGeneration: 4,
      renderPrecision: 'uint8',
    }));
    unmount();
    expect(register).toHaveBeenLastCalledWith(null);
  });

  it('keeps one registered authority across rerenders while dispatching to the latest commands', () => {
    const register = vi.fn();
    const firstFit = vi.fn();
    const secondFit = vi.fn();
    // The store hands CanvasView the same `tabs` array until it republishes, so
    // command churn alone must not republish the authority.
    const documentTabs: [] = [];
    const { rerender, unmount } = renderHook(
      ({ fit }) => useAgentCanvasGateway({
        activeDocumentTabId: 'tab-1',
        commands: { fitToWindow: fit } as unknown as AgentCanvasGatewayCommands,
        documentTabs,
        documentTabsBusy: false,
        creativeStudioRendererGeneration: 4,
        register,
        renderPrecision: 'uint8',
      }),
      { initialProps: { fit: firstFit } },
    );
    const registered = register.mock.calls[0]?.[0];
    expect(registered).toBeTruthy();

    rerender({ fit: secondFit });

    expect(register).toHaveBeenCalledTimes(1);
    registered?.fitToWindow();
    expect(firstFit).not.toHaveBeenCalled();
    expect(secondFit).toHaveBeenCalledOnce();
    unmount();
    expect(register).toHaveBeenLastCalledWith(null);
  });

  it('republishes a distinct authority when derived tab state changes so context consumers rerender', () => {
    const register = vi.fn();
    const commands = {} as AgentCanvasGatewayCommands;
    const documentTabs: [] = [];
    const { rerender } = renderHook(
      ({ busy }) => useAgentCanvasGateway({
        activeDocumentTabId: 'tab-1',
        commands,
        documentTabs,
        documentTabsBusy: busy,
        creativeStudioRendererGeneration: 4,
        register,
        renderPrecision: 'uint8',
      }),
      { initialProps: { busy: true } },
    );
    const busyAuthority = register.mock.calls[0]?.[0];
    expect(busyAuthority?.documentTabsBusy).toBe(true);

    rerender({ busy: false });

    const idleAuthority = register.mock.lastCall?.[0];
    expect(idleAuthority).toBeTruthy();
    // React context bails out on an unchanged value, so a busy → idle
    // transition has to arrive as a new object or the tab strip stays disabled.
    expect(idleAuthority).not.toBe(busyAuthority);
    expect(idleAuthority?.documentTabsBusy).toBe(false);
  });

  it('publishes the exact compositor generation independently of tab and busy state', () => {
    const register = vi.fn(); const commands = {} as AgentCanvasGatewayCommands; const documentTabs: [] = [];
    const { rerender } = renderHook(
      ({ generation, busy }) => useAgentCanvasGateway({
        activeDocumentTabId: 'tab-1', commands, documentTabs, documentTabsBusy: busy,
        creativeStudioRendererGeneration: generation, register, renderPrecision: 'uint8',
      }),
      { initialProps: { generation: 4, busy: false } },
    );
    const original = register.mock.calls[0]?.[0];
    rerender({ generation: 4, busy: true });
    expect(register.mock.lastCall?.[0]).toBeTruthy();
    expect(register.mock.lastCall?.[0]?.creativeStudioRendererGeneration).toBe(4);
    rerender({ generation: 5, busy: true });
    expect(register.mock.lastCall?.[0]).not.toBe(original);
    expect(register.mock.lastCall?.[0]?.creativeStudioRendererGeneration).toBe(5);
  });
});
