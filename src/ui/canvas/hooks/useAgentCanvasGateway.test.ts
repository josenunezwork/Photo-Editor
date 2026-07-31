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
      register,
      renderPrecision: 'uint8',
    }));

    expect(register).toHaveBeenCalledWith(expect.objectContaining({
      activeDocumentTabId: 'tab-1',
      canAddDocumentTab: true,
      documentTabs: [],
      documentTabsBusy: false,
      renderPrecision: 'uint8',
    }));
    unmount();
    expect(register).toHaveBeenLastCalledWith(null);
  });

  it('keeps one registered authority across rerenders while dispatching to the latest commands', () => {
    const register = vi.fn();
    const firstFit = vi.fn();
    const secondFit = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ fit }) => useAgentCanvasGateway({
        activeDocumentTabId: 'tab-1',
        commands: { fitToWindow: fit } as unknown as AgentCanvasGatewayCommands,
        documentTabs: [],
        documentTabsBusy: false,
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
});
