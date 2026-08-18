/**
 * Recorded provider exchanges ("cassettes") for replaying provider canaries and
 * suites with zero network access.
 *
 * The recording seam is the transport's injectable `fetcher`, not its
 * responder, so a replay re-runs the *whole* normalizer — part shapes, finish
 * reasons, function calls, the replay vault, the bounded JSON reader. That is
 * the contract-drift signal CI otherwise lacks; recording an already-normalized
 * response would prove almost nothing.
 *
 * What a cassette is NOT: it is not authentication, and a matching digest does
 * not prove a byte came from a vendor. Like the house's FNV fingerprints, the
 * digest is a deterministic accidental-change check — it catches hand edits and
 * drift. Replay proves only that the parser still accepts the recorded shape.
 *
 * Redaction is structural rather than best-effort: request headers are never
 * accepted by this module at all, so the header that carries each vendor's
 * credential (`x-goog-api-key` for Gemini — `geminiNodeTransport.ts:747`, :1055;
 * `x-api-key` for Anthropic; `Authorization` for OpenAI — none of which is ever
 * a query parameter) has no path onto disk. The sentinel scan below is a second
 * line of defense against a key that reached a body some other way, not the
 * first.
 */
import { sha256Text, type Sha256Hex } from '../core/digest';

export const PROVIDER_CASSETTE_VERSION = 'provider-cassette-v1' as const;

/**
 * The transports a cassette may describe, one per vendor endpoint the local
 * runners actually call. Closed on purpose: a cassette for a transport this
 * module does not understand could not be replayed through the right
 * normalizer, so an unknown path refuses rather than being recorded as
 * "something". DT5 added the Anthropic Messages and OpenAI Responses arms so a
 * cross-vendor suite never needs the network.
 */
export const PROVIDER_CASSETTE_TRANSPORTS_V1 = [
  'generate-content', 'interactions', 'messages', 'openai-responses',
] as const;
export type ProviderCassetteTransportV1 = (typeof PROVIDER_CASSETTE_TRANSPORTS_V1)[number];

export const PROVIDER_CASSETTE_REFUSALS_V1 = [
  'cassette-miss',
  'cassette-payload-too-large',
  'cassette-redaction-refused',
  'cassette-unsupported-transport',
  'cassette-unsupported-request',
  'cassette-malformed',
  'cassette-digest-mismatch',
] as const;
export type ProviderCassetteRefusalV1 = (typeof PROVIDER_CASSETTE_REFUSALS_V1)[number];

const REFUSAL_MESSAGES: Readonly<Record<ProviderCassetteRefusalV1, string>> = Object.freeze({
  'cassette-digest-mismatch': 'Cassette digest does not match its content.',
  'cassette-malformed': 'Cassette is not a well-formed record.',
  'cassette-miss': 'No recorded cassette matches this request.',
  'cassette-payload-too-large': 'Cassette payload exceeds its declared cap.',
  'cassette-redaction-refused': 'Cassette payload looks like it carries a credential.',
  'cassette-unsupported-request': 'Request shape cannot be recorded or replayed.',
  'cassette-unsupported-transport': 'Endpoint does not belong to a known Gemini transport.',
});

export class ProviderCassetteError extends Error {
  readonly code: ProviderCassetteRefusalV1;

  constructor(code: ProviderCassetteRefusalV1) {
    super(REFUSAL_MESSAGES[code]);
    this.code = code;
    this.name = 'ProviderCassetteError';
  }
}

/**
 * Caps are deliberately generous against today's canary traffic and still far
 * below anything that could be a real photograph. Canary payloads carry at most
 * a small synthetic PNG (`gemini-workflow-canary.ts:80` is 1 × 1); a body an
 * order of magnitude larger means an input changed, and that is a refusal
 * rather than a trim — a truncated cassette would replay as a parser bug.
 */
export const PROVIDER_CASSETTE_MAX_REQUEST_BYTES = 512 * 1024;
export const PROVIDER_CASSETTE_MAX_RESPONSE_BYTES = 512 * 1024;

/**
 * Vendor key shapes and the header names that carry them. If either ever
 * appears in a body, that body is refused outright rather than scrubbed,
 * because a scrub that silently succeeds is indistinguishable from one that
 * silently missed a second copy.
 *
 * Google API keys are `AIza` + 35 URL-safe characters; Anthropic keys are
 * `sk-ant-…`; OpenAI keys are `sk-…`.
 *
 * The `sk-` shapes need two guards, and the second one was learned the hard way.
 * A naive /sk-[0-9A-Za-z_-]{20,}/ also matches ordinary hyphenated English,
 * because `-` is in its own character class: "risk-based-approach-for-the-brand"
 * contains `sk-` followed by twenty-odd word and hyphen characters. That is not
 * a hypothetical body — a design brief is exactly the kind of text that says
 * "risk-averse" — and refusing to record it would be a real regression on the
 * pre-existing recording path. So:
 *
 *   1. The `sk` must start a token (`^` or a non-word, non-hyphen character
 *      before it), which alone kills every `…sk-` buried inside a word.
 *   2. The tail must contain an unbroken run of 16+ alphanumerics. Real keys
 *      are long base64url blobs and always have one; prose, which breaks every
 *      few characters on a hyphen or a space, never does.
 *
 * Guard 2 also subsumes the old base64 argument: an inline image's alphabet
 * cannot produce the literal hyphen after `sk` in the first place.
 */
const CREDENTIAL_SENTINELS: readonly RegExp[] = Object.freeze([
  /AIza[0-9A-Za-z_-]{35}/u,
  /(?:^|[^0-9A-Za-z_-])sk-ant-[0-9A-Za-z_-]*[0-9A-Za-z]{16,}/u,
  /(?:^|[^0-9A-Za-z_-])sk-[0-9A-Za-z_-]*[0-9A-Za-z]{16,}/u,
  /x-goog-api-key/iu,
  /x-api-key/iu,
]);

export interface ProviderCassetteV1 {
  readonly version: typeof PROVIDER_CASSETTE_VERSION;
  readonly transport: ProviderCassetteTransportV1;
  readonly method: 'POST';
  /** Endpoint PATH only. Host and origin are never recorded. */
  readonly path: string;
  readonly requestKey: Sha256Hex;
  readonly status: number;
  readonly responseBody: string;
  /** Provenance, e.g. the canary id that recorded it. Never a credential. */
  readonly recordedWith: string;
  readonly digest: Sha256Hex;
}

/** The record's fields in a fixed order, so serialization is byte-stable. */
const DIGESTED_FIELDS = [
  'version', 'transport', 'method', 'path', 'requestKey', 'status', 'responseBody', 'recordedWith',
] as const;

/**
 * A local key-ordered serializer rather than `canonicalStableJson`
 * (`agentRunProtocol.ts:632`): that helper runs `dealiasedProtocolJson` — which
 * is agent-protocol-specific, not provider-body-shaped — under
 * `AUTOMATION_CORE_BUDGETS.agentRunProtocol`, whose `maxNodes: 1_024`
 * (`core/budgets.ts:5`) a raw provider body carrying base64 image data exceeds.
 * This record is a flat closed shape we own, so a fixed field order is both
 * simpler and provably stable.
 */
function stableCassetteJson(value: Omit<ProviderCassetteV1, 'digest'>): string {
  const parts = DIGESTED_FIELDS.map((field) => JSON.stringify(field) + ':' + JSON.stringify(value[field]));
  return '{' + parts.join(',') + '}';
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/** Refuses rather than scrubs; see CREDENTIAL_SENTINELS. */
export function assertCassetteBodyRedacted(body: string): void {
  for (const sentinel of CREDENTIAL_SENTINELS) {
    if (sentinel.test(body)) throw new ProviderCassetteError('cassette-redaction-refused');
  }
}

function assertWithinCap(body: string, maxBytes: number): void {
  if (utf8Bytes(body) > maxBytes) throw new ProviderCassetteError('cassette-payload-too-large');
}

/**
 * Classifies an endpoint by its path alone. An unrecognized path refuses: a
 * cassette for a transport this module does not understand could not be
 * replayed through the right normalizer anyway.
 */
export function cassetteTransportForPath(path: string): ProviderCassetteTransportV1 {
  if (/\/models\/[^/]+:generateContent$/u.test(path)) return 'generate-content';
  if (/\/interactions$/u.test(path)) return 'interactions';
  if (/^\/v1\/messages$/u.test(path)) return 'messages';
  if (/^\/v1\/responses$/u.test(path)) return 'openai-responses';
  throw new ProviderCassetteError('cassette-unsupported-transport');
}

/** Extracts the path, discarding host, origin, query, and fragment. */
export function cassettePathForEndpoint(endpoint: string): string {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new ProviderCassetteError('cassette-unsupported-request');
  }
  return url.pathname;
}

export interface ProviderCassetteRequestV1 {
  readonly method: 'POST';
  readonly path: string;
  readonly body: string;
}

/**
 * The key is derived from the exact bytes the transport put on the wire, not
 * from a re-serialization of them: hashing the literal body is both simpler and
 * more faithful. A request whose body drifts by one byte is a `cassette-miss`,
 * which is the intended loud failure rather than a silent near-match.
 */
export function deriveCassetteKeyV1(request: ProviderCassetteRequestV1): Promise<Sha256Hex> {
  return sha256Text(
    [request.method, request.path, request.body].join('\n'),
    { domain: 'provider-cassette-key-v1' },
  );
}

function cassetteDigest(value: Omit<ProviderCassetteV1, 'digest'>): Promise<Sha256Hex> {
  return sha256Text(stableCassetteJson(value), { domain: 'provider-cassette-digest-v1' });
}

export interface RecordCassetteInputV1 {
  readonly endpoint: string;
  readonly method: string;
  readonly requestBody: string;
  readonly status: number;
  readonly responseBody: string;
  readonly recordedWith: string;
}

/**
 * Builds one cassette from an observed exchange. Every boundary here is a
 * refusal, never a repair: an unsupported method or transport, an oversize
 * payload, or a body that trips a credential sentinel all fail closed.
 */
export async function recordProviderCassetteV1(input: RecordCassetteInputV1): Promise<ProviderCassetteV1> {
  if (input.method !== 'POST') throw new ProviderCassetteError('cassette-unsupported-request');
  if (!Number.isSafeInteger(input.status) || input.status < 100 || input.status > 599) {
    throw new ProviderCassetteError('cassette-unsupported-request');
  }
  const path = cassettePathForEndpoint(input.endpoint);
  const transport = cassetteTransportForPath(path);
  assertWithinCap(input.requestBody, PROVIDER_CASSETTE_MAX_REQUEST_BYTES);
  assertWithinCap(input.responseBody, PROVIDER_CASSETTE_MAX_RESPONSE_BYTES);
  assertCassetteBodyRedacted(input.requestBody);
  assertCassetteBodyRedacted(input.responseBody);
  assertCassetteBodyRedacted(input.recordedWith);
  const requestKey = await deriveCassetteKeyV1({ body: input.requestBody, method: 'POST', path });
  const withoutDigest = {
    method: 'POST', path, recordedWith: input.recordedWith, requestKey,
    responseBody: input.responseBody, status: input.status, transport,
    version: PROVIDER_CASSETTE_VERSION,
  } as const satisfies Omit<ProviderCassetteV1, 'digest'>;
  return Object.freeze({ ...withoutDigest, digest: await cassetteDigest(withoutDigest) });
}

/** Byte-stable on-disk form: the digested fields plus the digest, in order. */
export function serializeProviderCassetteV1(cassette: ProviderCassetteV1): string {
  const body = stableCassetteJson(cassette);
  return body.slice(0, -1) + ',' + JSON.stringify('digest') + ':' + JSON.stringify(cassette.digest) + '}';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parses and *verifies* one cassette. A record whose digest does not match its
 * content is refused rather than repaired — that is the whole point of carrying
 * the digest.
 */
export async function parseProviderCassetteV1(value: unknown): Promise<ProviderCassetteV1> {
  if (!isRecord(value)) throw new ProviderCassetteError('cassette-malformed');
  const { digest, method, path, recordedWith, requestKey, responseBody, status, transport, version } = value;
  if (version !== PROVIDER_CASSETTE_VERSION) throw new ProviderCassetteError('cassette-malformed');
  if (method !== 'POST') throw new ProviderCassetteError('cassette-malformed');
  if (typeof path !== 'string' || typeof requestKey !== 'string' || typeof responseBody !== 'string') {
    throw new ProviderCassetteError('cassette-malformed');
  }
  if (typeof recordedWith !== 'string' || typeof digest !== 'string') {
    throw new ProviderCassetteError('cassette-malformed');
  }
  if (typeof status !== 'number' || !Number.isSafeInteger(status) || status < 100 || status > 599) {
    throw new ProviderCassetteError('cassette-malformed');
  }
  if (!(PROVIDER_CASSETTE_TRANSPORTS_V1 as readonly unknown[]).includes(transport)) {
    throw new ProviderCassetteError('cassette-malformed');
  }
  assertWithinCap(responseBody, PROVIDER_CASSETTE_MAX_RESPONSE_BYTES);
  const withoutDigest = {
    method: 'POST' as const, path, recordedWith, requestKey, responseBody, status,
    transport: transport as ProviderCassetteTransportV1, version: PROVIDER_CASSETTE_VERSION,
  } satisfies Omit<ProviderCassetteV1, 'digest'>;
  if (await cassetteDigest(withoutDigest) !== digest) throw new ProviderCassetteError('cassette-digest-mismatch');
  return Object.freeze({ ...withoutDigest, digest });
}

export interface ProviderCassetteCorpusV1 {
  readonly cassettes: readonly ProviderCassetteV1[];
}

function requestBodyText(init: RequestInit | undefined): string {
  const body = init?.body;
  // The two Gemini call sites both pass a JSON string. Anything else (a stream,
  // FormData, a Buffer) is a shape this module cannot key deterministically.
  if (typeof body !== 'string') throw new ProviderCassetteError('cassette-unsupported-request');
  return body;
}

function endpointText(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  throw new ProviderCassetteError('cassette-unsupported-request');
}

export interface CassetteResponderFetcherOptionsV1 {
  /** Called once per resolved cassette; the replay runner counts dispatches. */
  readonly onDispatch?: (cassette: ProviderCassetteV1) => void;
}

/**
 * Returns a `fetch` that resolves only from the corpus.
 *
 * There is deliberately no live-fallback branch anywhere in this function: a
 * miss throws `cassette-miss`. An empty corpus therefore cannot quietly become
 * a network run — it can only fail, and the runner turns that into a skip
 * before it ever installs this fetcher.
 */
export function createCassetteResponderFetcher(
  corpus: ProviderCassetteCorpusV1,
  options: CassetteResponderFetcherOptionsV1 = {},
): typeof fetch {
  const byKey = new Map<string, ProviderCassetteV1>();
  for (const cassette of corpus.cassettes) byKey.set(cassette.requestKey, cassette);
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = typeof init?.method === 'string' ? init.method.toUpperCase() : 'GET';
    if (method !== 'POST') throw new ProviderCassetteError('cassette-unsupported-request');
    const path = cassettePathForEndpoint(endpointText(input));
    const key = await deriveCassetteKeyV1({ body: requestBodyText(init), method: 'POST', path });
    const cassette = byKey.get(key);
    if (!cassette) throw new ProviderCassetteError('cassette-miss');
    options.onDispatch?.(cassette);
    return new Response(cassette.responseBody, {
      headers: {
        'content-length': String(utf8Bytes(cassette.responseBody)),
        'content-type': 'application/json',
      },
      status: cassette.status,
    });
  };
}
