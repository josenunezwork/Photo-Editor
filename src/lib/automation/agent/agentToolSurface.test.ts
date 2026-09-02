import { describe, expect, it } from 'vitest';
import { AGENT_TOOL_NAMES, proposalSideEffectV1 } from './agentRunProtocol';
import { AGENT_TOOL_SURFACE_V1 } from './agentToolSurface';
import { AGENT_STEP_TOOL_CLASS_V1, AGENT_STEP_TOOL_COPY_V1 } from './capability/agentStepExplanation';

describe('Agent Tool Surface V1', () => {
  it('is the exhaustive source for tool side effects and explanation facts', () => {
    expect(Object.keys(AGENT_TOOL_SURFACE_V1).sort()).toEqual([...AGENT_TOOL_NAMES].sort());
    for (const tool of AGENT_TOOL_NAMES) {
      const entry = AGENT_TOOL_SURFACE_V1[tool];
      expect(entry.stepCopy).toBe(AGENT_STEP_TOOL_COPY_V1[tool]);
      expect(entry.stepCapabilityClass).toBe(AGENT_STEP_TOOL_CLASS_V1[tool]);
      expect(proposalSideEffectV1({ kind: 'tool-call', tool, args: {} })).toBe(entry.sideEffect);
    }
  });
});
