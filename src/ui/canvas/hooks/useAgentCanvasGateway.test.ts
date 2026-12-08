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
      publishView: vi.fn(),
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
        publishView: vi.fn(),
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

  it('keeps the authority and announces the view when derived tab state changes', () => {
    const register = vi.fn();
    const publishView = vi.fn();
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
        publishView,
        renderPrecision: 'uint8',
      }),
      { initialProps: { busy: true } },
    );
    const authority = register.mock.calls[0]?.[0];
    expect(authority?.documentTabsBusy).toBe(true);
    const announced = publishView.mock.calls.length;

    rerender({ busy: false });

    // A new identity would re-render every canvas-actions consumer; the tab
    // strip and other view readers are woken through publishView instead.
    expect(register).toHaveBeenCalledTimes(1);
    expect(publishView.mock.calls.length).toBe(announced + 1);
    expect(authority?.documentTabsBusy).toBe(false);
  });

  it('announces the exact compositor generation independently of tab and busy state, and not on command churn', () => {
    const register = vi.fn(); const publishView = vi.fn(); const documentTabs: [] = [];
    const { rerender } = renderHook(
      ({ generation, busy, fit }: { generation: number; busy: boolean; fit: () => void }) => useAgentCanvasGateway({
        activeDocumentTabId: 'tab-1', commands: { fitToWindow: fit } as unknown as AgentCanvasGatewayCommands, documentTabs, documentTabsBusy: busy,
        creativeStudioRendererGeneration: generation, register, publishView, renderPrecision: 'uint8',
      }),
      { initialProps: { generation: 4, busy: false, fit: vi.fn() } },
    );
    const original = register.mock.calls[0]?.[0];
    const announced = publishView.mock.calls.length;
    rerender({ generation: 4, busy: false, fit: vi.fn() });
    expect(publishView.mock.calls.length).toBe(announced);
    rerender({ generation: 5, busy: false, fit: vi.fn() });
    expect(publishView.mock.calls.length).toBe(announced + 1);
    expect(register).toHaveBeenCalledTimes(1);
    expect(original?.creativeStudioRendererGeneration).toBe(5);
  });
});
