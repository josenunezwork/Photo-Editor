// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRef } from 'react';

import { AGENT_OPERATION_CLASS_IDS_V1 } from '@/lib/automation/agent/agentOperationAllowlist';
import type { AgentOperationAllowlistStateV1 } from '@/lib/automation/agent/agentOperationAllowlist';
import { createDefaultAgentOperationPolicyV1 } from '@/lib/automation/agent/agentOperationPolicy';
import { AGENT_OPERATION_POLICY_STORAGE_KEY } from '@/lib/automation/agent/agentOperationPolicyStore';

import { useAgentOperationPolicy } from './useAgentOperationPolicy';

const allowlistRef = () => {
  const ref = createRef<AgentOperationAllowlistStateV1 | null>();
  ref.current = null;
  return ref as { current: AgentOperationAllowlistStateV1 | null };
};

const tightenedPolicy = () => {
  const base = createDefaultAgentOperationPolicyV1();
  const [firstClass] = AGENT_OPERATION_CLASS_IDS_V1;
  return { ...base, classes: { ...base.classes, [firstClass]: 'ask' as const } };
};

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('useAgentOperationPolicy', () => {
  it('resolves the catalog default when nothing is stored', () => {
    const { result } = renderHook(() =>
      useAgentOperationPolicy({ allowlistStateRef: allowlistRef() }),
    );
    expect(result.current.operationPolicy.status).toBe('ready');
    expect(result.current.operationPolicySummary.tightenedCount).toBe(0);
    expect(result.current.operationPolicyStates).toBeDefined();
    expect(result.current.operationPolicyRef.current).toBe(
      result.current.operationPolicy,
    );
  });

  it('persists an explicit edit, mirrors it into the ref, and reports counts', () => {
    const { result } = renderHook(() =>
      useAgentOperationPolicy({ allowlistStateRef: allowlistRef() }),
    );
    let write: { ok: boolean } | undefined;
    act(() => {
      write = result.current.handleOperationPolicyChange(tightenedPolicy());
    });
    expect(write?.ok).toBe(true);
    expect(
      window.localStorage.getItem(AGENT_OPERATION_POLICY_STORAGE_KEY),
    ).not.toBeNull();
    expect(result.current.operationPolicy).toMatchObject({
      origin: 'stored',
      status: 'ready',
    });
    expect(result.current.operationPolicyRef.current).toBe(
      result.current.operationPolicy,
    );
    expect(result.current.operationPolicySummary.askCount).toBe(1);
  });

  it('reset removes the stored key and returns to the catalog default', () => {
    const { result } = renderHook(() =>
      useAgentOperationPolicy({ allowlistStateRef: allowlistRef() }),
    );
    act(() => {
      result.current.handleOperationPolicyChange(tightenedPolicy());
    });
    act(() => {
      result.current.handleOperationPolicyReset();
    });
    expect(
      window.localStorage.getItem(AGENT_OPERATION_POLICY_STORAGE_KEY),
    ).toBeNull();
    expect(result.current.operationPolicy).toMatchObject({
      origin: 'catalog-default',
      status: 'ready',
    });
    expect(result.current.operationPolicySummary.tightenedCount).toBe(0);
  });

  it('keeps an unreadable resolution standing when the repairing write fails', () => {
    // ADR 0014 fail-closed invariant: flipping to `ready` on a failed write
    // would hand back milestone deferral on a gesture that repaired nothing.
    window.localStorage.setItem(AGENT_OPERATION_POLICY_STORAGE_KEY, '!garbage');
    const { result } = renderHook(() =>
      useAgentOperationPolicy({ allowlistStateRef: allowlistRef() }),
    );
    expect(result.current.operationPolicy.status).toBe('unreadable');
    // The suite's setup installs a plain-object memory localStorage, so the
    // failing write is injected on that object rather than Storage.prototype.
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    let write: { ok: boolean } | undefined;
    act(() => {
      write = result.current.handleOperationPolicyChange(tightenedPolicy());
    });
    expect(write?.ok).toBe(false);
    expect(result.current.operationPolicy.status).toBe('unreadable');
    expect(result.current.operationPolicyRef.current.status).toBe('unreadable');
  });

  it('surfaces the tightened projection while degraded copy stays content-free', () => {
    window.localStorage.setItem(AGENT_OPERATION_POLICY_STORAGE_KEY, '!garbage');
    const { result } = renderHook(() =>
      useAgentOperationPolicy({ allowlistStateRef: allowlistRef() }),
    );
    // Unreadable: no class map may leak; the summary falls back to defaults.
    expect(result.current.operationPolicyStates).toBeUndefined();
    expect(result.current.operationPolicySummary.tightenedCount).toBe(0);
  });

  it('mirrors the session allowlist into the workspace-owned ref', () => {
    const ref = allowlistRef();
    const { result } = renderHook(() =>
      useAgentOperationPolicy({ allowlistStateRef: ref }),
    );
    const state = { entries: [] } as unknown as AgentOperationAllowlistStateV1;
    act(() => {
      result.current.handleAllowlistChange(state);
    });
    expect(ref.current).toBe(state);
  });
});
