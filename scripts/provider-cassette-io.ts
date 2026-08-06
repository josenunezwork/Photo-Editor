/**
 * Node-side corpus I/O for provider cassettes.
 *
 * The codec itself lives in `src/lib/automation/provider/providerCassette.ts`
 * so it is type-checked and unit-testable — `tsconfig.json` includes only
 * `["src", "vite.config.ts"]`, so nothing under `scripts/` is checked by
 * `npm run typecheck`. Keep this file thin: paths, bytes, and argv, nothing
 * that deserves a type checker's opinion.
 *
 * No new dependencies: `node:fs/promises` and `node:path` only.
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createCassetteResponderFetcher,
  parseProviderCassetteV1,
  recordProviderCassetteV1,
  serializeProviderCassetteV1,
  type ProviderCassetteCorpusV1,
  type ProviderCassetteV1,
} from '../src/lib/automation/provider/providerCassette';

/**
 * `tests/cassettes/` rather than `scripts/cassettes/`: vitest collects test
 * files from under `scripts/`, so data files beside them are collection noise,
 * and `tests/` already hosts non-unit test material.
 */
export const CASSETTE_CORPUS_ROOT = resolve(
  fileURLToPath(import.meta.url), '../..', 'tests', 'cassettes',
);

export interface CassetteCorpusRefV1 {
  /** The canary that recorded the exchange, e.g. `agent-run-gemini-canary`. */
  readonly canaryId: string;
  /** The canary's own scenario selector, e.g. `layer-opacity`. */
  readonly scenario: string;
}

/** Path segments are canary-supplied; keep them boring so they stay portable. */
const SAFE_SEGMENT = /^[a-z0-9][a-z0-9-]{0,63}$/u;

export class CassetteCorpusError extends Error {
  readonly code: 'corpus-unsafe-path' | 'corpus-unreadable';

  constructor(code: CassetteCorpusError['code'], detail?: string) {
    super(code === 'corpus-unsafe-path'
      ? 'Cassette corpus path segments must be lowercase, dashed, and bounded.'
      : `Cassette corpus could not be read: ${detail ?? 'unknown'}`);
    this.code = code;
    this.name = 'CassetteCorpusError';
  }
}

function assertSafeRef(ref: CassetteCorpusRefV1): void {
  // `typeof` first and alone: a regex test coerces, so an `undefined` scenario
  // would pass as the string "undefined" and only fail later inside join().
  for (const segment of [ref.canaryId, ref.scenario]) {
    if (typeof segment !== 'string' || !SAFE_SEGMENT.test(segment)) {
      throw new CassetteCorpusError('corpus-unsafe-path');
    }
  }
}

export function cassetteScenarioDirectory(root: string, ref: CassetteCorpusRefV1): string {
  assertSafeRef(ref);
  return join(root, ref.canaryId, ref.scenario);
}

/** `NNN-<keyPrefix>.json` — the ordinal keeps multi-round canaries in order. */
export function cassetteFileName(index: number, cassette: ProviderCassetteV1): string {
  if (!Number.isSafeInteger(index) || index < 0 || index > 999) {
    throw new RangeError('Cassette index must be between 0 and 999.');
  }
  return `${String(index).padStart(3, '0')}-${cassette.requestKey.slice(0, 12)}.json`;
}

async function jsonFilesUnder(directory: string): Promise<readonly string[]> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    // An absent corpus is the normal pre-recording state, not a failure.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new CassetteCorpusError('corpus-unreadable', (error as Error).message);
  }
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) { files.push(...await jsonFilesUnder(full)); continue; }
    if (entry.name.endsWith('.json')) files.push(full);
  }
  // readdir order is not guaranteed; the ordinal prefix is semantic for the
  // multi-round canaries, so sort rather than trust the filesystem.
  return files.sort();
}

export interface LoadedCassetteCorpusV1 extends ProviderCassetteCorpusV1 {
  readonly paths: readonly string[];
}

/**
 * Reads and *verifies* every cassette under a directory. A record whose digest
 * does not match its content refuses here rather than replaying — an absent or
 * empty directory simply yields zero, which is the empty-corpus skip state.
 */
export async function readCassetteCorpus(directory: string): Promise<LoadedCassetteCorpusV1> {
  const paths = await jsonFilesUnder(directory);
  const cassettes: ProviderCassetteV1[] = [];
  for (const path of paths) {
    cassettes.push(await parseProviderCassetteV1(JSON.parse(await readFile(path, 'utf8'))));
  }
  return { cassettes, paths };
}

/** LF and a trailing newline, so a recorded corpus is diff-clean on any host. */
export async function writeCassetteFile(path: string, cassette: ProviderCassetteV1): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, serializeProviderCassetteV1(cassette).replace(/\r\n/gu, '\n') + '\n', 'utf8');
}

export async function writeCassetteToCorpus(
  root: string,
  ref: CassetteCorpusRefV1,
  index: number,
  cassette: ProviderCassetteV1,
): Promise<string> {
  const path = join(cassetteScenarioDirectory(root, ref), cassetteFileName(index, cassette));
  await writeCassetteFile(path, cassette);
  return path;
}

export const CASSETTE_MODES_V1 = ['live', 'record', 'replay'] as const;
export type CassetteModeV1 = (typeof CASSETTE_MODES_V1)[number];

export const CASSETTE_RECORD_FLAG = '--record';
export const CASSETTE_REPLAY_FLAG = '--replay';

export interface CassetteModeArgsV1 {
  readonly mode: CassetteModeV1;
  /** argv with the cassette flags removed, for the canary's own closed parser. */
  readonly rest: readonly string[];
}

/**
 * Splits the cassette flags off argv before a canary's own grammar sees it.
 *
 * This *extends* each canary's closed argument set; it never relaxes one. Both
 * flags together is `null` — the caller reports `invalid-cli-arguments` — and a
 * repeated flag is equally invalid, so a typo cannot silently pick a mode.
 */
export function parseCassetteModeArgs(args: readonly string[]): CassetteModeArgsV1 | null {
  const record = args.filter((arg) => arg === CASSETTE_RECORD_FLAG).length;
  const replay = args.filter((arg) => arg === CASSETTE_REPLAY_FLAG).length;
  if (record > 1 || replay > 1) return null;
  if (record === 1 && replay === 1) return null;
  const rest = args.filter((arg) => arg !== CASSETTE_RECORD_FLAG && arg !== CASSETTE_REPLAY_FLAG);
  return { mode: record === 1 ? 'record' : replay === 1 ? 'replay' : 'live', rest };
}

/**
 * Replay needs a non-empty `apiKey` only because the transport refuses an empty
 * one before it builds a request (`geminiNodeTransport.ts:718`, :1046). It is
 * never a credential and never leaves the process: in replay the fetcher is the
 * corpus responder, which ignores headers entirely and cannot reach the
 * network. Live and record keep the real `provider-unavailable` path untouched.
 */
export const CASSETTE_REPLAY_PLACEHOLDER_KEY = 'cassette-replay-no-credential';

export interface CassetteTransportV1 {
  /** Install this where the canary's fetcher would otherwise call `fetch`. */
  readonly transport: typeof fetch;
  /** Non-null only in replay; canaries use it where a credential would go. */
  readonly apiKeyOverride: string | null;
  /** Cassettes available to replay. Zero means the corpus is empty. */
  readonly cassetteCount: number;
  /** Writes anything `--record` observed. A no-op in live and replay. */
  flush(): Promise<readonly string[]>;
}

export interface CreateCassetteTransportOptionsV1 {
  readonly mode: CassetteModeV1;
  readonly ref: CassetteCorpusRefV1;
  readonly root?: string;
  /** Injectable for tests; production passes nothing and gets global fetch. */
  readonly baseFetcher?: typeof fetch;
}

function endpointHref(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  throw new TypeError('Cassette recording needs a string or URL endpoint.');
}

/**
 * Builds the fetcher a canary installs for the selected mode.
 *
 * Live is the identity: the canary behaves exactly as before. Record observes
 * and buffers, adding nothing to the outbound request — it reads a clone of the
 * response and returns the original untouched. Replay resolves only from the
 * corpus; there is deliberately no branch anywhere in this function that lets a
 * replay reach `fetch`.
 */
export async function createCassetteTransport(
  options: CreateCassetteTransportOptionsV1,
): Promise<CassetteTransportV1> {
  const root = options.root ?? CASSETTE_CORPUS_ROOT;
  const directory = cassetteScenarioDirectory(root, options.ref);
  const base = options.baseFetcher ?? fetch;

  if (options.mode === 'replay') {
    const corpus = await readCassetteCorpus(directory);
    return {
      apiKeyOverride: CASSETTE_REPLAY_PLACEHOLDER_KEY,
      cassetteCount: corpus.cassettes.length,
      flush: async () => [],
      transport: createCassetteResponderFetcher(corpus),
    };
  }

  if (options.mode === 'live') {
    return { apiKeyOverride: null, cassetteCount: 0, flush: async () => [], transport: base };
  }

  const pending: ProviderCassetteV1[] = [];
  const transport: typeof fetch = async (input, init) => {
    const response = await base(input, init);
    // Read a clone so the caller's body stays unconsumed; the recording is a
    // pure observation and must not change what the normalizer sees.
    const responseBody = await response.clone().text();
    pending.push(await recordProviderCassetteV1({
      endpoint: endpointHref(input),
      method: typeof init?.method === 'string' ? init.method.toUpperCase() : 'GET',
      recordedWith: options.ref.canaryId,
      requestBody: typeof init?.body === 'string' ? init.body : '',
      responseBody,
      status: response.status,
    }));
    return response;
  };
  return {
    apiKeyOverride: null,
    cassetteCount: 0,
    flush: async () => {
      const written: string[] = [];
      for (const [index, cassette] of pending.entries()) {
        written.push(await writeCassetteToCorpus(root, options.ref, index, cassette));
      }
      return written;
    },
    transport,
  };
}
