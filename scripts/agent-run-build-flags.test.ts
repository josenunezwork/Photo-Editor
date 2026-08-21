import { describe, expect, it } from 'vitest';

import { resolveAgentRunBuildFlags } from './agent-run-build-flags';

describe('resolveAgentRunBuildFlags', () => {
  it('ships Agent Run in builds while keeping the companion dev-server-only', () => {
    expect(resolveAgentRunBuildFlags('build', {})).toEqual({
      __AGENT_RUNS__: true,
      __LOCAL_AI_COMPANION__: false,
      __AGENTIC_PROVIDERS__: false,
    });
    expect(resolveAgentRunBuildFlags('build', { GIMPSHOP_LOCAL_AI: '1' })).toEqual({
      __AGENT_RUNS__: true,
      __LOCAL_AI_COMPANION__: false,
      __AGENTIC_PROVIDERS__: false,
    });
  });

  it('preserves the explicitly enabled serve-mode companion', () => {
    expect(resolveAgentRunBuildFlags('serve', { GIMPSHOP_LOCAL_AI: '1' })).toEqual({
      __AGENT_RUNS__: true,
      __LOCAL_AI_COMPANION__: true,
      __AGENTIC_PROVIDERS__: false,
    });
  });

  it('allows only the Agent Run UI to be opted out', () => {
    expect(resolveAgentRunBuildFlags('serve', {
      GIMPSHOP_AGENT_RUNS: '0',
      GIMPSHOP_LOCAL_AI: '1',
    })).toEqual({
      __AGENT_RUNS__: false,
      __LOCAL_AI_COMPANION__: true,
      __AGENTIC_PROVIDERS__: false,
    });
  });

  it('enables the BYO-key browser transports only on the exact agentic opt-in', () => {
    // ADR 0046. This flag is what dead-code-eliminates every provider endpoint
    // string out of the standalone and hosted artifacts, so it fails closed on
    // anything but the literal opt-in — including truthy near-misses.
    for (const value of ['1', 'yes', 'TRUE ', '', 'false', undefined]) {
      const flags = resolveAgentRunBuildFlags('build', { VITE_AGENTIC_BUILD: value });
      expect(flags.__AGENTIC_PROVIDERS__).toBe(value === 'TRUE ');
    }
    expect(resolveAgentRunBuildFlags('build', { VITE_AGENTIC_BUILD: 'true' })).toEqual({
      __AGENT_RUNS__: true,
      __LOCAL_AI_COMPANION__: false,
      __AGENTIC_PROVIDERS__: true,
    });
    // The agentic artifact is a production build, not a dev affordance: unlike
    // the companion flag it is not restricted to `serve`.
    expect(resolveAgentRunBuildFlags('serve', { VITE_AGENTIC_BUILD: 'true' })
      .__AGENTIC_PROVIDERS__).toBe(true);
  });
});
