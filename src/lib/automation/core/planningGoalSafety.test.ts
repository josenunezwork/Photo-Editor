import { describe, expect, it } from 'vitest';

import { inspectPlanningGoalSafety, snapshotPlainData } from './planningGoalSafety';

describe('planning goal safety', () => {
  it('returns closed, non-echoing failures for accepted credential syntaxes', () => {
    const cases = [
      'Use Bearer\u00A0abcdefghijklmnopqrstuvwxyz.1234567890 for this campaign',
      'Use Bearer\nabcdefghijklmnopqrstuvwxyz.1234567890 for this campaign',
      'Use Bearer\u2028abcdefghijklmnopqrstuvwxyz.1234567890 for this campaign',
      'OpenAI sk-abcdefghijklmnopqrstuvwxyz1234',
      'Google AIza' + 'A'.repeat(35),
      'AWS AKIAIOSFODNN7EXAMPLE',
      'AWS ASIAIOSFODNN7EXAMPLE',
      'aws secret access key : abcdefghijklmnopqrstuvwxyz',
      'GitHub ghp_123456789012345678901234567890123456',
      'Slack xapp-123456789012345678901234',
      'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.signature_value',
      '-----BEGIN PRIVATE KEY-----',
      'api-key = "abcdefghijklmnopqrst"', 'password = "correct horse battery staple"', 'api_key:"Abc!def?ghi#jkl$mno%pqr"',
      'client.secret: longopaquevalue123456',
    ];
    for (const input of cases) {
      const result = inspectPlanningGoalSafety(input);
      expect(result).toMatchObject({ safe: false, reason: 'credential-or-token' });
      if (!result.safe) expect(result.message).not.toContain(input);
    }
  });

  it('rejects every data/blob form plus wrapped standard and URL-safe opaque payloads', () => {
    const cases = [
      'data:image/png;base64,AAAA', 'data:text/plain,hello', 'data:image/svg+xml;charset=utf-8,%3Csvg%3E', 'data:,Hello%20World', 'data:;base64,SGVsbG8=', 'data:;charset=utf-8,hello', 'data:;charset=utf-8;base64,SGVsbG8=', 'blob:https://example.test/opaque',
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', 'iVBO Rw0K GgoA AAAN SUhE UgAA AAE=',
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.repeat(6), 'A'.repeat(384), 'x'.repeat(384),
      'A'.repeat(192) + ' ' + 'A'.repeat(192), 'base64 = SGVsbG8=', 'base64 = SGVsbG8_',
    ];
    for (const input of cases) expect(inspectPlanningGoalSafety(input)).toMatchObject({ safe: false, reason: 'opaque-payload' });
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
    for (let width = 1; width <= 16; width += 1) {
      expect(inspectPlanningGoalSafety(png.match(new RegExp(`.{1,${width}}`, 'g'))!.join(' '))).toMatchObject({ safe: false, reason: 'opaque-payload' });
    }
    for (const width of [5, 75]) {
      const encoded = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.repeat(3);
      expect(inspectPlanningGoalSafety(`payload: ${encoded.match(new RegExp(`.{1,${width}}`, 'g'))!.join('\n')}`)).toMatchObject({ safe: false, reason: 'opaque-payload' });
    }
    const equalsEncoded = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.repeat(3);
    expect(inspectPlanningGoalSafety(`base64 = ${equalsEncoded.match(/.{1,5}/g)!.join('\n')}`)).toMatchObject({ safe: false, reason: 'opaque-payload' });
    expect(inspectPlanningGoalSafety(`payload = ${equalsEncoded.match(/.{1,75}/g)!.join('\n')}`)).toMatchObject({ safe: false, reason: 'opaque-payload' });
  });

  it('uses Unicode properties while retaining intentional shaping and normal creative text', () => {
    for (const value of ['Make this \u202Ecreative', 'a\u2066b', 'a\u0000b', 'a\u0085b']) expect(inspectPlanningGoalSafety(value)).toMatchObject({ safe: false, reason: 'unsafe-formatting' });
    const allowed = [
      'Keep the secret garden mood but lower saturation.', 'Use the token “summer-24” in the headline.', 'Data: increase contrast', 'blob: soft organic edges',
      'Ask for a password reset illustration.', 'Compare gemini-3.5-flash-lite with a warm film look.',
      'Reference https://example.test/' + 'a'.repeat(512), '/assets/' + 'a'.repeat(512) + '.jpg',
      '第一行\n\t第二行\r第三行 — أضف ضوءًا ناعمًا \u200C\u200D', 'Code: ABC-1234',
      Array.from({ length: 30 }, () => 'Make soft warm blue light fall over each calm wall.').join(' '), 'assets/' + 'a'.repeat(512) + '.png',
      'assets/' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/_-'.repeat(8) + '.png',
      Array.from({ length: 30 }, () => 'Make soft warm blue light over calm 2024 wall.').join(' '),
      'x'.repeat(200),
      'base64 = hello world',
    ];
    for (const value of allowed) expect(inspectPlanningGoalSafety(value)).toEqual({ safe: true });
  });

  it('copies only own plain data properties and rejects accessors, custom prototypes, and cycles', () => {
    const source = { nested: { value: 'before' } }; const snapshot = snapshotPlainData(source);
    source.nested.value = 'after';
    expect(snapshot).toEqual({ ok: true, value: { nested: { value: 'before' } } });
    expect(snapshotPlainData(Object.create({ inherited: true }))).toEqual({ ok: false });
    expect(snapshotPlainData(Object.defineProperty({}, 'goal', { enumerable: true, get: () => 'getter' }))).toEqual({ ok: false });
    const cyclic: { self?: unknown } = {}; cyclic.self = cyclic;
    expect(snapshotPlainData(cyclic)).toEqual({ ok: false });
    let deep: Record<string, unknown> = {}; const root = deep;
    for (let index = 0; index < 20_000; index += 1) { const next: Record<string, unknown> = {}; deep.next = next; deep = next; }
    expect(snapshotPlainData(root)).toEqual({ ok: false });
    expect(snapshotPlainData(new Proxy({}, { ownKeys: () => { throw new Error('blocked'); } }))).toEqual({ ok: false });
  });
});
