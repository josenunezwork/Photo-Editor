// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActiveLayerOpacityCandidateSession } from '@/automationRuntime/parameterCandidateCoordinator';
import { createActiveLayerOpacityCandidateSession } from '@/automationRuntime/parameterCandidateCoordinator';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { CHECKPOINT_STATUS_COPY } from '@/ui/automation/agentRun/workspace/copy';
import {
  useParameterCandidates,
  type ParameterCandidatesInputsV1,
} from './useParameterCandidates';

vi.mock('@/automationRuntime/parameterCandidateCoordinator', () => ({
  createActiveLayerOpacityCandidateSession: vi.fn(),
}));

const createSession = vi.mocked(createActiveLayerOpacityCandidateSession);

function inputsFor(
  overrides: Partial<ParameterCandidatesInputsV1> = {},
): ParameterCandidatesInputsV1 {
  return {
    actions: { anyAction: true } as unknown as CanvasActions,
    candidateGenerating: false,
    candidateGenerationRef: { current: 0 },
    candidateSession: null,
    mountedRef: { current: true },
    setCandidateGenerating: vi.fn(),
    setCandidateSession: vi.fn(),
    setCheckpointStatus: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  createSession.mockReset();
});

describe('useParameterCandidates', () => {
  it('offers no output runtime without canvas actions', () => {
    const { result } = renderHook(() =>
      useParameterCandidates(inputsFor({ actions: null })),
    );
    expect(result.current.outputRuntime).toBeNull();
  });

  it('binds the runtime to the canvas actions it was given', () => {
    const inputs = inputsFor();
    const { result } = renderHook(() => useParameterCandidates(inputs));
    expect(result.current.outputRuntime?.actions).toBe(inputs.actions);
    // No open document in the test stores: the runtime reports no target
    // rather than guessing one from stale closures.
    expect(result.current.outputRuntime?.currentTarget()).toBeNull();
    expect(result.current.outputRuntime?.openTabs()).toEqual([]);
  });

  it('refuses to generate while a session exists or a generation is running', async () => {
    const withSession = inputsFor({
      candidateSession: {} as ActiveLayerOpacityCandidateSession,
    });
    const { result } = renderHook(() => useParameterCandidates(withSession));
    await act(() => result.current.generateCandidates());
    expect(createSession).not.toHaveBeenCalled();
    expect(withSession.setCandidateGenerating).not.toHaveBeenCalled();
  });

  it('surfaces a fresh session and clears the generating flag', async () => {
    const session = { discard: vi.fn() } as unknown as
      ActiveLayerOpacityCandidateSession;
    createSession.mockResolvedValue(session);
    const inputs = inputsFor();
    const { result } = renderHook(() => useParameterCandidates(inputs));
    await act(() => result.current.generateCandidates());
    expect(inputs.setCandidateSession).toHaveBeenCalledWith(session);
    expect(inputs.setCandidateGenerating).toHaveBeenLastCalledWith(false);
    expect(session.discard).not.toHaveBeenCalled();
  });

  it('discards a session whose generation went stale instead of surfacing it', async () => {
    const session = { discard: vi.fn() } as unknown as
      ActiveLayerOpacityCandidateSession;
    const generationRef = { current: 0 };
    createSession.mockImplementation(async () => {
      // A newer generation starts while this one is awaited.
      generationRef.current += 1;
      return session;
    });
    const inputs = inputsFor({ candidateGenerationRef: generationRef });
    const { result } = renderHook(() => useParameterCandidates(inputs));
    await act(() => result.current.generateCandidates());
    expect(session.discard).toHaveBeenCalledTimes(1);
    expect(inputs.setCandidateSession).not.toHaveBeenCalled();
  });

  it('reports candidates-unavailable through the status table on failure', async () => {
    createSession.mockRejectedValue(new Error('no layer'));
    const inputs = inputsFor();
    const { result } = renderHook(() => useParameterCandidates(inputs));
    await act(() => result.current.generateCandidates());
    expect(inputs.setCheckpointStatus).toHaveBeenCalledWith(
      CHECKPOINT_STATUS_COPY['candidates-unavailable'],
    );
    expect(inputs.setCandidateGenerating).toHaveBeenLastCalledWith(false);
  });
});
