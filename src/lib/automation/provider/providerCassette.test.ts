import { describe, expect, it } from 'vitest';

import {
  PROVIDER_CASSETTE_MAX_REQUEST_BYTES,
  PROVIDER_CASSETTE_REFUSALS_V1,
  PROVIDER_CASSETTE_TRANSPORTS_V1,
  PROVIDER_CASSETTE_VERSION,
  createCassetteResponderFetcher,
  deriveCassetteKeyV1,
  parseProviderCassetteV1,
  recordProviderCassetteV1,
  serializeProviderCassetteV1,
  type ProviderCassetteV1,
} from './providerCassette';

const GENERATE_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent';
const INTERACTIONS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';

function exchange(overrides: Partial<Parameters<typeof recordProviderCassetteV1>[0]> = {}) {
  return {
    endpoint: GENERATE_ENDPOINT,
    method: 'POST',
    recordedWith: 'agent-run-gemini-canary',
    requestBody: '{"contents":[{"parts":[{"text":"hello"}]}]}',
    responseBody: '{"candidates":[{"finishReason":"STOP"}]}',
    status: 200,
    ...overrides,
  };
}

describe('provider cassette codec', () => {
  it('derives a stable key that changes with the request body', async () => {
    const base = { body: '{"a":1}', method: 'POST', path: '/v1beta/interactions' } as const;
    const first = await deriveCassetteKeyV1(base);
    const second = await deriveCassetteKeyV1({ ...base });
    const changed = await deriveCassetteKeyV1({ ...base, body: '{"a":2}' });
    expect(first).toBe(second);
    expect(changed).not.toBe(first);
  });

  it('keys the same body differently per endpoint path', async () => {
    const body = '{"a":1}';
    const generate = await deriveCassetteKeyV1({ body, method: 'POST', path: '/v1beta/models/m:generateContent' });
    const interactions = await deriveCassetteKeyV1({ body, method: 'POST', path: '/v1beta/interactions' });
    expect(generate).not.toBe(interactions);
  });

  it('records only the endpoint path, never the host', async () => {
    const cassette = await recordProviderCassetteV1(exchange());
    expect(cassette.path).toBe('/v1beta/models/gemini-test:generateContent');
    expect(serializeProviderCassetteV1(cassette)).not.toContain('generativelanguage.googleapis.com');
  });

  it('classifies both Gemini transports and refuses anything else', async () => {
    await expect(recordProviderCassetteV1(exchange())).resolves.toMatchObject({ transport: 'generate-content' });
    await expect(recordProviderCassetteV1(exchange({ endpoint: INTERACTIONS_ENDPOINT })))
      .resolves.toMatchObject({ transport: 'interactions' });
    await expect(recordProviderCassetteV1(exchange({ endpoint: 'https://example.test/v1beta/other' })))
      .rejects.toMatchObject({ code: 'cassette-unsupported-transport' });
  });

  it('serializes byte-stably regardless of input key order', async () => {
    const cassette = await recordProviderCassetteV1(exchange());
    const reordered = {
      digest: cassette.digest, version: cassette.version, transport: cassette.transport,
      responseBody: cassette.responseBody, status: cassette.status, requestKey: cassette.requestKey,
      recordedWith: cassette.recordedWith, path: cassette.path, method: cassette.method,
    } as ProviderCassetteV1;
    expect(serializeProviderCassetteV1(reordered)).toBe(serializeProviderCassetteV1(cassette));
  });

  it('round-trips through serialization and verification', async () => {
    const cassette = await recordProviderCassetteV1(exchange());
    const parsed = await parseProviderCassetteV1(JSON.parse(serializeProviderCassetteV1(cassette)));
    expect(parsed).toStrictEqual(cassette);
    expect(parsed.version).toBe(PROVIDER_CASSETTE_VERSION);
  });

  it('rejects a mutated record via its integrity digest', async () => {
    const cassette = await recordProviderCassetteV1(exchange());
    const tampered = { ...cassette, responseBody: '{"candidates":[{"finishReason":"SAFETY"}]}' };
    await expect(parseProviderCassetteV1(tampered)).rejects.toMatchObject({ code: 'cassette-digest-mismatch' });
  });

  it('refuses an oversize payload rather than truncating it', async () => {
    const oversize = 'A'.repeat(PROVIDER_CASSETTE_MAX_REQUEST_BYTES + 1);
    await expect(recordProviderCassetteV1(exchange({ requestBody: oversize })))
      .rejects.toMatchObject({ code: 'cassette-payload-too-large' });
  });

  it('refuses a body carrying a credential sentinel rather than scrubbing it', async () => {
    const keyShaped = '{"k":"AIza' + 'b'.repeat(35) + '"}';
    await expect(recordProviderCassetteV1(exchange({ requestBody: keyShaped })))
      .rejects.toMatchObject({ code: 'cassette-redaction-refused' });
    await expect(recordProviderCassetteV1(exchange({ responseBody: '{"h":"x-goog-api-key: v"}' })))
      .rejects.toMatchObject({ code: 'cassette-redaction-refused' });
  });

  it('resolves a recorded request and refuses an unrecorded one', async () => {
    const cassette = await recordProviderCassetteV1(exchange());
    const dispatched: string[] = [];
    const fetcher = createCassetteResponderFetcher(
      { cassettes: [cassette] },
      { onDispatch: (hit) => dispatched.push(hit.requestKey) },
    );
    const response = await fetcher(GENERATE_ENDPOINT, { body: exchange().requestBody, method: 'POST' });
    expect(response.ok).toBe(true);
    expect(await response.text()).toBe(exchange().responseBody);
    expect(dispatched).toStrictEqual([cassette.requestKey]);

    await expect(fetcher(GENERATE_ENDPOINT, { body: '{"contents":[]}', method: 'POST' }))
      .rejects.toMatchObject({ code: 'cassette-miss' });
  });

  it('sets a content-length the bounded reader can trust', async () => {
    const responseBody = '{"candidates":[{"text":"é"}]}';
    const cassette = await recordProviderCassetteV1(exchange({ responseBody }));
    const fetcher = createCassetteResponderFetcher({ cassettes: [cassette] });
    const response = await fetcher(GENERATE_ENDPOINT, { body: exchange().requestBody, method: 'POST' });
    expect(response.headers.get('content-length'))
      .toBe(String(new TextEncoder().encode(responseBody).byteLength));
  });

  it('refuses a non-POST or non-string body instead of guessing', async () => {
    const cassette = await recordProviderCassetteV1(exchange());
    const fetcher = createCassetteResponderFetcher({ cassettes: [cassette] });
    await expect(fetcher(GENERATE_ENDPOINT)).rejects.toMatchObject({ code: 'cassette-unsupported-request' });
    await expect(fetcher(GENERATE_ENDPOINT, { body: new Uint8Array([1]), method: 'POST' }))
      .rejects.toMatchObject({ code: 'cassette-unsupported-request' });
  });

  it('has an empty corpus that can only miss, never fall through to the network', async () => {
    const fetcher = createCassetteResponderFetcher({ cassettes: [] });
    await expect(fetcher(GENERATE_ENDPOINT, { body: '{}', method: 'POST' }))
      .rejects.toMatchObject({ code: 'cassette-miss' });
  });

  it('keeps its refusal vocabulary closed', () => {
    expect(new Set(PROVIDER_CASSETTE_REFUSALS_V1).size).toBe(PROVIDER_CASSETTE_REFUSALS_V1.length);
  });

  it('classifies the Anthropic Messages and OpenAI Responses endpoints', async () => {
    await expect(recordProviderCassetteV1(exchange({ endpoint: 'https://api.anthropic.com/v1/messages' })))
      .resolves.toMatchObject({ path: '/v1/messages', transport: 'messages' });
    await expect(recordProviderCassetteV1(exchange({ endpoint: 'https://api.openai.com/v1/responses' })))
      .resolves.toMatchObject({ path: '/v1/responses', transport: 'openai-responses' });
    // Still closed: a neighbouring path on a known host is not a known transport.
    await expect(recordProviderCassetteV1(exchange({ endpoint: 'https://api.anthropic.com/v1/messages/count_tokens' })))
      .rejects.toMatchObject({ code: 'cassette-unsupported-transport' });
  });

  /**
   * Reader parity for the widened transport enum: the recorder and the parser
   * must admit exactly the same set. They share one constant precisely so a new
   * arm cannot be recordable but unreadable — this test is what proves the
   * sharing is real rather than incidental.
   */
  it('parses back every transport it can record', async () => {
    const endpoints: Readonly<Record<string, string>> = {
      'generate-content': GENERATE_ENDPOINT,
      interactions: INTERACTIONS_ENDPOINT,
      messages: 'https://api.anthropic.com/v1/messages',
      'openai-responses': 'https://api.openai.com/v1/responses',
    };
    expect(Object.keys(endpoints).sort()).toEqual([...PROVIDER_CASSETTE_TRANSPORTS_V1].sort());
    for (const [transport, endpoint] of Object.entries(endpoints)) {
      const cassette = await recordProviderCassetteV1(exchange({ endpoint }));
      expect(cassette.transport).toBe(transport);
      const parsed = await parseProviderCassetteV1(JSON.parse(serializeProviderCassetteV1(cassette)));
      expect(parsed).toStrictEqual(cassette);
    }
  });

  it('refuses the Anthropic and OpenAI credential shapes as well as the Google one', async () => {
    const bodies = [
      '{"k":"sk-ant-api03-' + 'c'.repeat(40) + '"}',
      '{"k":"sk-proj-' + 'd'.repeat(40) + '"}',
      '{"h":"x-api-key: v"}',
    ];
    for (const requestBody of bodies) {
      await expect(recordProviderCassetteV1(exchange({ requestBody })))
        .rejects.toMatchObject({ code: 'cassette-redaction-refused' });
    }
  });

  /**
   * The `sk-` sentinels need a literal hyphen straight after `sk`, which the
   * standard base64 alphabet cannot produce — so an inline screenshot, which is
   * the largest thing these bodies ever carry, cannot trip them by accident.
   */
  it('does not mistake inline base64 image data for a credential', async () => {
    const inlineImage = '{"inlineData":{"mimeType":"image/png","data":"' + 'sk'.repeat(64) + 'AAAA+/=="}}';
    await expect(recordProviderCassetteV1(exchange({ requestBody: inlineImage })))
      .resolves.toMatchObject({ transport: 'generate-content' });
  });

  /**
   * The regression the sentinel's first shape actually caused. `-` is inside the
   * key character class, so /sk-[0-9A-Za-z_-]{20,}/ matches ordinary hyphenated
   * English the moment a word ending in "sk" is followed by enough hyphenated
   * words — and a design brief is precisely the body that says "risk-averse".
   * These are the exchanges the Designer Team council has to be able to record.
   */
  it.each([
    ['a hyphenated design brief', '{"goal":"a risk-averse-but-confident-brand-identity for a client"}'],
    ['a compound noun run', '{"note":"desk-side-support-team-hand-off-checklist-for-the-week"}'],
    ['a hyphenated sentence', '{"copy":"Ask-first, then task-oriented-follow-up-with-the-design-team"}'],
  ])('records %s instead of mistaking it for a credential', async (_label, requestBody) => {
    await expect(recordProviderCassetteV1(exchange({ requestBody })))
      .resolves.toMatchObject({ transport: 'generate-content' });
  });

  it('still refuses a real key that begins a token mid-body', async () => {
    const body = '{"note":"use ' + 'sk-' + 'A1b2C3d4E5f6G7h8i9J0' + ' now"}';
    await expect(recordProviderCassetteV1(exchange({ requestBody: body })))
      .rejects.toMatchObject({ code: 'cassette-redaction-refused' });
  });
});
