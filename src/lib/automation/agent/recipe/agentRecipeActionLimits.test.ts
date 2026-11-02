import { describe, expect, it } from 'vitest';
import { AGENT_RECIPE_ACTION_LIMITS_V1 } from './agentRecipeActionLimits';
import { AGENT_RECIPE_ACTION_LIMITS_V1 as legacyLimits, parseAgentAddTextLayerV1 } from './agentRecipeActions';
import { parseAgentTextContentUpdateV1 } from './agentTextContentUpdate';

describe('shared recipe scalar bounds', () => {
  it('preserves the legacy immutable limit object and both text parsers use its unchanged bound', () => {
    expect(legacyLimits).toBe(AGENT_RECIPE_ACTION_LIMITS_V1);
    expect(Object.isFrozen(legacyLimits)).toBe(true);
    const content = 'x'.repeat(legacyLimits.maxTextCharacters);
    expect(parseAgentAddTextLayerV1({ content })).not.toBeNull();
    expect(parseAgentTextContentUpdateV1({ layer: 'layer-1', content })).not.toBeNull();
    expect(parseAgentAddTextLayerV1({ content: `${content}x` })).toBeNull();
    expect(parseAgentTextContentUpdateV1({ layer: 'layer-1', content: `${content}x` })).toBeNull();
  });
});
