import { describe, expect, it } from 'vitest';
import { agentProviderTurnToolDefinitionsForGoalV1, classifyAgentProviderRejectionV1 } from './agentProviderTurn';
import { parseAgentImageInspectionResultV1, parseAgentProposalV1 } from './agentRunProtocol';
import { parseAgentImageInspectionRequestV1, parseAgentRectInspectionRequestV2 } from './agentImageInspection';

describe('rect inspection provider boundary', () => {
  const args = { scope: 'rect', rect: { x: 1, y: 2, width: 3, height: 4 }, metrics: ['channel-means'] };
  it('declares a closed read-only rect DTO only when the goal asks for it', () => {
    const tool = agentProviderTurnToolDefinitionsForGoalV1('Inspect rect for channel means').find((item) => item.name === 'gimpshop_inspect_rect');
    expect(tool?.parameters).toMatchObject({ additionalProperties: false, required: ['scope', 'rect', 'metrics'] });
    expect(JSON.stringify(tool)).not.toContain('selection');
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
  it.each(['consent', 'policy', 'budget', 'stale-after-mutation', 'authority', 'commit-uncertain'] as const)('keeps %s terminal in the closed provider rejection taxonomy', (code) => {
    expect(classifyAgentProviderRejectionV1(code)).toEqual({ code, correctionInstruction: null, retryable: false });
  });
});
