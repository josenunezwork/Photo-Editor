import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { formatInvalidProposalRetryMessage } from './cliPlannerRetry';
import { cliRefusedModelOutput, REFUSAL_DETAIL_LIMIT } from './liveTaskModelOutputs';

const T7_DETAIL = 'intent layerId must name a pre or post layer id or "reframe" for the reframe';
const legacy = (role: string, detail: string) => `Your previous response was rejected by schema/contract validation: ${detail}. Return exactly one valid ${role} JSON object matching the output schema and allowed capabilities for this request.`;

describe('contract-refusal retry names the failing field', () => {
  it('names the path, what it admits, and asks for the same plan with only that field corrected', () => {
    const message = formatInvalidProposalRetryMessage('planner', T7_DETAIL);
    expect(message.startsWith(legacy('planner', T7_DETAIL))).toBe(true);
    expect(message).toContain('The failing field is proposal.intent.layerId: invalid-value.');
    expect(message).toContain('or "reframe" for the reframe.');
    expect(message.endsWith('Return the same plan with only that field corrected; keep everything else as it was.')).toBe(true);
    expect(Buffer.byteLength(message) - Buffer.byteLength(legacy('planner', T7_DETAIL))).toBeLessThan(400);
    const parse = formatInvalidProposalRetryMessage('planner', 'layer-program-plan proposal does not parse (reframe.margin out of range 0..2000)');
    expect(parse).toContain('The failing field is proposal.reframe.margin: invalid-value. Keep the reframe to the kinds');
  });

  it('keeps the old wording byte-identical when the reason names no field', () => {
    for (const detail of ['layer-program-plan proposal is not allowed by this request\'s capabilities', 'operation plans are retired']) {
      expect(formatInvalidProposalRetryMessage('planner', detail)).toBe(legacy('planner', detail));
    }
    expect(formatInvalidProposalRetryMessage('critic', null)).toBe(legacy('critic', 'The proposal did not match the output schema or request capabilities.'));
  });
});

describe('live receipt keeps the validator detail of a refused turn', () => {
  const request = { role: 'planner', routing: { route: 'routine' } };
  it('records the bounded detail and its closed diagnostic, and still no reply text', () => {
    const output = cliRefusedModelOutput(request, new GeneralImageModelTurnError('invalid-proposal', null, T7_DETAIL), 5);
    expect(output.text).toBe('');
    expect(output.refusal).toEqual({ reason: 'invalid-proposal', detail: T7_DETAIL, diagnostic: 'proposal.intent.layerId: invalid-value' });
    const long = cliRefusedModelOutput(request, new GeneralImageModelTurnError('invalid-proposal', null, 'x'.repeat(5000)), 5);
    expect(long.refusal?.detail).toHaveLength(REFUSAL_DETAIL_LIMIT);
    expect(cliRefusedModelOutput(request, new GeneralImageModelTurnError('provider-refused'), 5).refusal).toEqual({ reason: 'provider-refused' });
    expect(cliRefusedModelOutput(request, new Error('boom'), 5).refusal).toEqual({ reason: 'other' });
  });
});
