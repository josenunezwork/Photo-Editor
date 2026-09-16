// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { AgentRunFocusTarget } from '@/ui/automation/agentRun/AgentRunWorkspace';
import {
  AgentRunCoreContext,
  useAgentRunCore,
  type AgentRunCoreV1,
} from './agentRunCoreContext';
import type { FocusHandoffs } from '@/ui/automation/agentRun/workspace/focusHandoff';

const stubFocus = (): FocusHandoffs<AgentRunFocusTarget> => ({
  afterFrame: () => undefined,
  bind: () => () => undefined,
  now: () => false,
  peek: () => null,
  resolve: () => 'no-target',
});

const core = (overrides: Partial<AgentRunCoreV1> = {}): AgentRunCoreV1 => ({
  activeRunSource: 'local-planner',
  controllerRef: { current: null },
  focus: stubFocus(),
  pendingPlanReview: null,
  pendingProposalReview: null,
  rendererRecoveryRequired: false,
  runIdRef: { current: null },
  spatialGoal: false,
  stage: 'idle',
  statusCode: 'checking-companion',
  ...overrides,
});

describe('useAgentRunCore', () => {
  it('returns the value the workspace published', () => {
    const value = core();
    const { result } = renderHook(() => useAgentRunCore(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <AgentRunCoreContext.Provider value={value}>
          {children}
        </AgentRunCoreContext.Provider>
      ),
    });
    expect(result.current).toBe(value);
    expect(result.current.stage).toBe('idle');
  });

  it('fails closed outside the Agent Run workspace', () => {
    // React logs every throw it catches during render; this case throws on
    // purpose, so the expected failure does not read as a real one in the run.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(() => renderHook(() => useAgentRunCore())).toThrow(
        'useAgentRunCore must be used inside the Agent Run workspace.',
      );
    } finally {
      logged.mockRestore();
    }
  });

  it('delivers a fresh value on every publish rather than capturing the first', () => {
    // The workspace publishes a fresh object per render on purpose (never
    // memoised); a consumer must observe each publish, not the first one.
    let published = core();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AgentRunCoreContext.Provider value={published}>
        {children}
      </AgentRunCoreContext.Provider>
    );
    const { result, rerender } = renderHook(() => useAgentRunCore(), {
      wrapper,
    });
    expect(result.current.stage).toBe('idle');
    expect(result.current.statusCode).toBe('checking-companion');

    published = core({ stage: 'executing', statusCode: 'agent-turn' });
    rerender();
    expect(result.current.stage).toBe('executing');
    expect(result.current.statusCode).toBe('agent-turn');
  });
});
