import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { readAgyAcpAnswer } from './agyAcpAnswer';

const frame = (value: object) => JSON.stringify({ jsonrpc: '2.0', ...value });
const update = (sessionId: string | undefined, text: string) => frame({
  method: 'session/update',
  params: { ...(sessionId === undefined ? {} : { sessionId }), update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } },
});
const init = frame({ id: 1, result: {} });
const session = frame({ id: 2, result: { sessionId: 's' } });
const model = frame({ id: 3, result: {} });
const done = frame({ id: 6, result: { stopReason: 'end_turn', usage: { inputTokens: 5, outputTokens: 2 } } });
const read = (lines: readonly string[]) => readAgyAcpAnswer(Buffer.from(lines.join('\n') + '\n'));

describe('shared ACP answer reader', () => {
  it('reads a five-frame transcript whose answer is JSON', () => {
    expect(read([init, session, model, update('s', '{"source":"x"}'), done]).text).toBe('{"source":"x"}');
  });
  it.each([
    ['a chunk before the session reply', [init, update('s', '{}'), session, model, done]],
    ['a chunk for another session', [init, session, model, update('other', '{}'), done]],
    ['a chunk with no session id', [init, session, model, update(undefined, '{}'), done]],
  ])('refuses %s', (_name, lines) => {
    expect(read(lines).text).toBeNull();
  });
});
