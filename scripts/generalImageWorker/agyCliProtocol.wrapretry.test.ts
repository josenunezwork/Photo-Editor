import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import {
  AGY_ACP_ID_INITIALIZE,
  AGY_ACP_ID_PROMPT,
  AGY_ACP_ID_SESSION_NEW,
  AGY_ACP_ID_SET_MODEL,
  admitAgyStream,
  extractAgyJsonText,
} from './agyCliProtocol';

const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL,
  taskId: 'task-1',
  intentEpoch: 0,
  role: 'planner',
  routingPolicyId: 'a'.repeat(64),
  routing: { route: 'routine', reason: 'routine' },
  maxModelCostMicros: 210_000,
  planAllowed: true,
  goal: 'Recolor the chair',
  assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }],
  journal: [],
  previews: [],
  feedback: '',
  shareEvidence: false,
  remainingInspections: 4,
  observations: [],
  userDirections: [],
  previousProgram: null,
  remainingExperiments: 8,
  imageServicesAllowed: false,
  maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }],
  step: 1,
};
const bare = { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] };
const wrapped = JSON.stringify({ proposal: bare });

const admitText = (text: string) => admitAgyStream(Buffer.from([
  { jsonrpc: '2.0', id: AGY_ACP_ID_INITIALIZE, result: { protocolVersion: 1 } },
  { jsonrpc: '2.0', id: AGY_ACP_ID_SESSION_NEW, result: { sessionId: 's' } },
  { jsonrpc: '2.0', id: AGY_ACP_ID_SET_MODEL, result: {} },
  { jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } },
  { jsonrpc: '2.0', id: AGY_ACP_ID_PROMPT, result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 5 } } },
].map(frame => JSON.stringify(frame)).join('\n') + '\n'), request);

describe('agy JSON extraction near misses', () => {
  it('accepts one balanced object with prose around it and a fence written on one line', () => {
    expect(extractAgyJsonText(`Here's the plan: ${wrapped} Let me know if that's right.`)).toBe(wrapped);
    expect(extractAgyJsonText(`${wrapped}\nThat's all.`)).toBe(wrapped);
    expect(extractAgyJsonText('Note: {"s":"a } b { \\" c"} done')).toBe('{"s":"a } b { \\" c"}');
    expect(extractAgyJsonText(`\`\`\`json ${wrapped}\`\`\``)).toBe(wrapped);
    expect(extractAgyJsonText(`Sure: \`\`\`JSON ${wrapped} \`\`\` done`)).toBe(wrapped);
    expect(extractAgyJsonText(`\`\`\`${wrapped}\`\`\``)).toBe(wrapped);
    for (const text of [`Here is the JSON: ${wrapped}`, `\`\`\`json ${wrapped}\`\`\``]) {
      expect(admitText(text)).toMatchObject({ proposal: { kind: 'finish' }, error: null, diagnostic: { admission: 'accepted' } });
    }
  });

  it('still refuses ambiguity: two objects, an object outside the fence, stray or unclosed braces, non-JSON fences', () => {
    for (const text of [
      'First {"a":1} then {"b":2}.',
      'Use {placeholder} then {"a":1}',
      '{"a":1}\n```json\n{"b":2}\n```',
      'Prose {"a":1} ```json {"b":2}```',
      '```json {"a":1}``` and ```json {"b":2}```',
      '```json\n{"a":1}',
      '```json {"a":1}',
      '```python\n{"a":1}\n```',
      '```python {"a":1}```',
      'Here: {"a":1',
      'Here: {"a":"}',
      'Closing } before {"a":1}',
      'Items: [{"a":1}]',
      '[{"a":1}, 2]',
      'plain prose without json',
      'I will segment the silver number plates next.',
    ]) {
      expect(extractAgyJsonText(text), text).toBeNull();
    }
    // Text that starts and ends with a brace is passed whole, as on main, and two objects then fail to parse.
    expect(extractAgyJsonText('{"a":1} and {"b":2}')).toBe('{"a":1} and {"b":2}');
    expect(admitText('{"a":1} and {"b":2}')).toMatchObject({ error: { reason: 'invalid-json' }, diagnostic: { admission: 'binding-refused' } });
  });
});

describe('agy admission of a reply without the proposal envelope', () => {
  it('admits the bare proposal object only through the unchanged contract and marks it host-wrapped', () => {
    const admitted = admitText(JSON.stringify(bare));
    expect(admitted).toMatchObject({ proposal: { kind: 'finish', outcome: 'partial' }, error: null, diagnostic: { admission: 'accepted', proposalEnvelope: 'host-wrapped' } });
    // The same object wrapped by the model is admitted identically, and an ordinary turn's diagnostic carries no new key.
    const ordinary = admitText(wrapped);
    expect(ordinary.proposal).toEqual(admitted.proposal);
    expect(Object.hasOwn(ordinary.diagnostic, 'proposalEnvelope')).toBe(false);
  });

  it('keeps the contract refusal when wrapping would not admit it, classified as a missing envelope', () => {
    for (const value of [{ foo: 1 }, { ...bare, summary: '' }, { kind: 'not-a-kind' }, { proposal: 'finish' }]) {
      const refused = admitText(JSON.stringify(value));
      expect(refused.proposal).toBeNull();
      expect(refused.error).toMatchObject({ reason: 'invalid-json' });
      expect(refused.diagnostic).toMatchObject({ admission: 'proposal-refused', proposalEnvelope: 'missing', toolCalls: 0, permissionRequests: 0 });
    }
    // An array holding the proposal is not one top-level object: it stays unparseable text, as on main.
    expect(admitText(JSON.stringify([bare])).diagnostic.admission).toBe('binding-refused');
    // A wrapped but invalid proposal keeps main's classification: invalid-proposal with no envelope mark.
    const invalidWrapped = admitText(JSON.stringify({ proposal: { ...bare, summary: '' } }));
    expect(invalidWrapped.error?.reason).toBe('invalid-proposal');
    expect(Object.hasOwn(invalidWrapped.diagnostic, 'proposalEnvelope')).toBe(false);
  });
});
