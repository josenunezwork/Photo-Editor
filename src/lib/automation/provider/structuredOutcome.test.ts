import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  STRUCTURED_OUTPUT_CORRECTIONS_V1,
  StructuredOutputRefusedError,
  requireStructuredOutputV1,
  type StructuredOutputAttemptV1,
} from './structuredOutcome';

interface Direction { readonly direction: string }

/** A closed parser: exact own keys, exact types, and it throws on anything else. */
function parseDirection(value: unknown): Direction {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError('not a record');
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== 'direction') throw new TypeError('unexpected keys');
  const direction = (value as { direction: unknown }).direction;
  if (typeof direction !== 'string' || direction.length === 0) throw new TypeError('bad direction');
  return Object.freeze({ direction });
}

function scripted(replies: readonly string[]): { asks: StructuredOutputAttemptV1[]; ask: (attempt: StructuredOutputAttemptV1) => Promise<string> } {
  const asks: StructuredOutputAttemptV1[] = [];
  return {
    ask: async (attempt) => {
      asks.push(attempt);
      const reply = replies[asks.length - 1];
      if (reply === undefined) throw new Error('asked more times than the test scripted');
      return reply;
    },
    asks,
  };
}

describe('structured provider output', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('accepts a reply that parses under the closed parser on the first attempt', async () => {
    const script = scripted(['{"direction":"quiet monochrome"}']);
    await expect(requireStructuredOutputV1({ ask: script.ask, parse: parseDirection })).resolves.toEqual({
      attempts: 1,
      correctedWith: null,
      value: { direction: 'quiet monochrome' },
    });
    expect(script.asks).toEqual([{ attempt: 1, correction: null }]);
  });

  /**
   * The tempting repair — strip the fence, take the substring between the first
   * `{` and the last `}` — would make the harness the author of a value the
   * model failed to produce. That is a value channel, so it is refused instead.
   */
  it('refuses a fenced or prose-wrapped reply rather than unwrapping it', async () => {
    for (const reply of [
      '```json\n{"direction":"quiet"}\n```',
      'Here is the direction:\n{"direction":"quiet"}',
      '{"direction":"quiet"} — let me know if you want another.',
    ]) {
      const script = scripted([reply]);
      await expect(requireStructuredOutputV1({ allowRetry: false, ask: script.ask, parse: parseDirection }))
        .rejects.toMatchObject({ code: 'unparsable-json' });
    }
  });

  it('refuses a schema-invalid object rather than defaulting or trimming it', async () => {
    for (const reply of ['{"direction":"quiet","note":"also nice"}', '{"direction":42}', '{}']) {
      const script = scripted([reply]);
      await expect(requireStructuredOutputV1({ allowRetry: false, ask: script.ask, parse: parseDirection }))
        .rejects.toMatchObject({ code: 'grammar-refused' });
    }
  });

  it('names the right refusal for every non-parsing reply shape', async () => {
    const cases: readonly [string, string][] = [
      ['', 'empty-output'],
      ['   \n ', 'empty-output'],
      ['[{"direction":"quiet"}]', 'not-an-object'],
      ['"quiet"', 'not-an-object'],
      ['{not json', 'unparsable-json'],
    ];
    for (const [reply, code] of cases) {
      const script = scripted([reply]);
      await expect(requireStructuredOutputV1({ allowRetry: false, ask: script.ask, parse: parseDirection }))
        .rejects.toMatchObject({ code });
    }
  });

  /**
   * IMP56. This module used to declare its own `isPlainRecord` whose body performed no prototype
   * check at all — byte-for-byte the weak `isRecord` — so a reader trusting the name got a guard
   * that admitted `Object.create({ polluted: 1 })`. It now uses the real tier from
   * `@/lib/automation/guards`.
   *
   * The guard sits directly behind `JSON.parse`, and `JSON.parse` can only ever hand it an object
   * backed by `Object.prototype` (a `"__proto__"` key in the text becomes an *own* data property,
   * not a prototype). So no scripted reply can put a prototype-inherited record in front of the
   * guard, and stubbing that one boundary is the only way to assert which of the two — the JSON
   * parser or the guard — is doing the refusing. Against the old body this fails: the record was
   * admitted, `parse` ran on it, and the refusal came back as `grammar-refused`.
   */
  it('refuses a record whose fields are inherited from a prototype', async () => {
    const inherited: Record<string, unknown> = Object.create({ direction: 'smuggled via the prototype' });
    vi.spyOn(JSON, 'parse').mockReturnValue(inherited);

    const script = scripted(['{"direction":"quiet"}']);
    await expect(requireStructuredOutputV1({ allowRetry: false, ask: script.ask, parse: parseDirection }))
      .rejects.toMatchObject({ code: 'not-an-object' });
  });

  /**
   * The other half of the same rule, and the reason the shared tier is not stricter still:
   * `Object.create(null)` is this codebase's standing idiom for an opaque, prototype-free DTO, and
   * `src/test/agentWireFixture.ts` deliberately hands wire parsers null-prototype objects. A guard
   * that rejected them would be a behaviour change dressed up as a hardening.
   */
  it('still admits a null-prototype record, which carries no inherited keys at all', async () => {
    const nullPrototype: Record<string, unknown> = Object.assign(Object.create(null), { direction: 'quiet monochrome' });
    vi.spyOn(JSON, 'parse').mockReturnValue(nullPrototype);

    const script = scripted(['{"direction":"quiet monochrome"}']);
    await expect(requireStructuredOutputV1({ allowRetry: false, ask: script.ask, parse: parseDirection })).resolves.toEqual({
      attempts: 1,
      correctedWith: null,
      value: { direction: 'quiet monochrome' },
    });
  });

  it('refuses an oversize reply against its own byte ceiling', async () => {
    const script = scripted(['{"direction":"' + 'x'.repeat(200) + '"}']);
    await expect(requireStructuredOutputV1({ allowRetry: false, ask: script.ask, maxBytes: 64, parse: parseDirection }))
      .rejects.toMatchObject({ code: 'oversize-output' });
  });

  /**
   * The whole point of the retry: it re-ASKS, it does not re-WRITE. The second
   * request must carry the harness's fixed instruction and nothing the provider
   * said — the same rule `responsesProtocol.ts` enforces for a rejected call.
   */
  it('re-asks once with a fixed correction that contains no part of the rejected reply', async () => {
    const rejected = 'Certainly! ```json\n{"direction":"a secret the retry must not repeat"}\n```';
    const script = scripted([rejected, '{"direction":"quiet monochrome"}']);

    const result = await requireStructuredOutputV1({ ask: script.ask, parse: parseDirection });
    expect(result).toEqual({ attempts: 2, correctedWith: 'return-one-json-object', value: { direction: 'quiet monochrome' } });

    expect(script.asks).toHaveLength(2);
    const second = script.asks[1];
    expect(Object.keys(second).sort()).toEqual(['attempt', 'correction']);
    expect(second.correction).toEqual(STRUCTURED_OUTPUT_CORRECTIONS_V1['return-one-json-object']);
    expect(JSON.stringify(second)).not.toContain('secret');
    expect(JSON.stringify(second)).not.toContain('Certainly');
  });

  it('picks the correction that matches the refusal', async () => {
    const cases: readonly [string, string][] = [
      ['{"direction":"quiet","note":"x"}', 'match-declared-schema'],
      ['not json at all', 'return-one-json-object'],
      ['', 'return-one-json-object'],
      ['[1,2,3]', 'return-one-json-object'],
    ];
    for (const [reply, correctionCode] of cases) {
      const script = scripted([reply, '{"direction":"quiet"}']);
      const result = await requireStructuredOutputV1({ ask: script.ask, parse: parseDirection });
      expect(result.correctedWith).toBe(correctionCode);
      expect(script.asks[1].correction?.code).toBe(correctionCode);
    }

    const oversize = scripted(['{"direction":"' + 'x'.repeat(200) + '"}', '{"direction":"quiet"}']);
    const result = await requireStructuredOutputV1({ ask: oversize.ask, maxBytes: 64, parse: parseDirection });
    expect(result.correctedWith).toBe('shorten-to-schema');
  });

  it('refuses with retry-exhausted when the corrected reply also fails, keeping the last reason', async () => {
    const script = scripted(['not json', '{"direction":"quiet","note":"still wrong"}']);
    await expect(requireStructuredOutputV1({ ask: script.ask, parse: parseDirection })).rejects.toMatchObject({
      attempts: 2,
      code: 'retry-exhausted',
      lastRefusal: 'grammar-refused',
      name: 'StructuredOutputRefusedError',
    });
    expect(script.asks).toHaveLength(2);
  });

  it('never asks twice when the caller opts out of the retry', async () => {
    const script = scripted(['not json']);
    await expect(requireStructuredOutputV1({ allowRetry: false, ask: script.ask, parse: parseDirection }))
      .rejects.toBeInstanceOf(StructuredOutputRefusedError);
    expect(script.asks).toHaveLength(1);
  });

  it('rejects a nonsense byte ceiling as a caller bug before asking anything', async () => {
    const script = scripted(['{"direction":"quiet"}']);
    await expect(requireStructuredOutputV1({ ask: script.ask, maxBytes: 0, parse: parseDirection }))
      .rejects.toThrow('positive integer');
    expect(script.asks).toHaveLength(0);
  });

  it('freezes the correction table so a caller cannot smuggle text into a re-ask', () => {
    expect(Object.isFrozen(STRUCTURED_OUTPUT_CORRECTIONS_V1)).toBe(true);
    for (const correction of Object.values(STRUCTURED_OUTPUT_CORRECTIONS_V1)) {
      expect(Object.isFrozen(correction)).toBe(true);
      expect(correction.text.length).toBeGreaterThan(0);
    }
  });
});
