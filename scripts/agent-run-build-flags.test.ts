import { describe, expect, it } from 'vitest';

import { resolveAgentRunBuildFlags } from './agent-run-build-flags';

describe('resolveAgentRunBuildFlags', () => {
  it('ships Agent Run in builds while keeping the companion dev-server-only', () => {
    expect(resolveAgentRunBuildFlags('build', {})).toEqual({
      __AGENT_RUNS__: true,
      __LOCAL_AI_COMPANION__: false,
    });
    expect(resolveAgentRunBuildFlags('build', { GIMPSHOP_LOCAL_AI: '1' })).toEqual({
      __AGENT_RUNS__: true,
      __LOCAL_AI_COMPANION__: false,
    });
  });

  it('preserves the explicitly enabled serve-mode companion', () => {
    expect(resolveAgentRunBuildFlags('serve', { GIMPSHOP_LOCAL_AI: '1' })).toEqual({
      __AGENT_RUNS__: true,
      __LOCAL_AI_COMPANION__: true,
    });
  });

  it('allows only the Agent Run UI to be opted out', () => {
    expect(resolveAgentRunBuildFlags('serve', {
      GIMPSHOP_AGENT_RUNS: '0',
      GIMPSHOP_LOCAL_AI: '1',
    })).toEqual({
      __AGENT_RUNS__: false,
      __LOCAL_AI_COMPANION__: true,
    });
  });
});
