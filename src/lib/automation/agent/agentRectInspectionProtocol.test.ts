import { describe, expect, it } from 'vitest';
import { agentProviderTurnToolDefinitionsForGoalV1, classifyAgentProviderRejectionV1 } from './agentProviderTurn';
import { parseAgentImageInspectionResultV1, parseAgentProposalV1 } from './agentRunProtocol';
import { parseAgentImageInspectionRequestV1, parseAgentRectInspectionRequestV2 } from './agentImageInspection';

describe('rect inspection provider boundary', () => {
  const args = { scope: 'rect', rect: { x: 1, y: 2, width: 3, height: 4 }, metrics: ['channel-means'] };
  it('declares the rect read on the one fixed inspection door for every goal (ADR 0032, fixes D11)', () => {
    // The dedicated inspect_rect declaration is consolidated away; the fixed
    // inspect_image declaration carries scope "rect" with the rect parameter
    // on every turn, goal-independent.
    for (const goal of ['Inspect rect for channel means', 'Brighten just the sky']) {
      const definitions = agentProviderTurnToolDefinitionsForGoalV1(goal);
      expect(definitions.find((item) => item.name === 'gimpshop_inspect_rect')).toBeUndefined();
      const inspect = definitions.find((item) => item.name === 'gimpshop_inspect_image');
      const schema = inspect?.parameters as { properties: { scope: { enum: string[] }; rect?: unknown } };
      expect(schema.properties.scope.enum).toContain('rect');
      expect(schema.properties.rect).toBeDefined();
    }
  });
  it('parses a rect tool call but keeps V1 image inspection non-rect and never creates a mutation', () => {
    const proposal = parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.inspect_rect', args });
    expect(proposal).toMatchObject({ kind: 'tool-call', tool: 'gimpshop.inspect_rect', args });
    expect(parseAgentProposalV1({ kind: 'tool-call', tool: 'gimpshop.inspect_image', args })).toBeNull();
  });
  it('keeps raw V1 request and result parsers closed to rect while V2 admits it', () => {
    expect(parseAgentImageInspectionRequestV1(args)).toBeNull();
    expect(parseAgentRectInspectionRequestV2(args)?.rect).toEqual(args.rect);
    const result = { version: 'agent-image-inspection-v1', scope: 'rect', sampleCount: 1, metrics: { 'channel-means': { red: 1, green: 2, blue: 3 } }, digest: 'a'.repeat(64) };
    expect(parseAgentImageInspectionResultV1(result)).toBeNull();
  });
  it.each(['consent', 'policy', 'budget', 'stale-after-mutation', 'commit-uncertain'] as const)('keeps %s terminal in the closed provider rejection taxonomy, with teaching text (D2)', (code) => {
    const rejection = classifyAgentProviderRejectionV1(code);
    expect(rejection.retryable).toBe(false);
    expect(rejection.correctionInstruction.length).toBeGreaterThan(40);
  });
});
