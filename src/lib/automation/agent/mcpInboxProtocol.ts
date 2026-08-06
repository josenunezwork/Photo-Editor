/**
 * The external-command inbox: wire shapes, fail-closed parsers, and the poll
 * state machine shared by the Node companion and the browser panel.
 *
 * A command submitted over the MCP endpoint (`docs/adr/0015-mcp-companion-endpoint.md`)
 * is parked here. It is not authority: it is a piece of text waiting for a human
 * to load it into the visible Agent Command inbox and press Run. Everything in
 * this module is pure — no DOM, no React, no I/O, no ambient clock (callers pass
 * `now`), and no route string, so it is safe to import from shipped code even
 * though the surface it describes exists only under a dev companion.
 *
 * Fail-closed posture: every parser returns either a value or a code from a
 * closed refusal union. Nothing is repaired, coerced, or truncated — an
 * oversized result is refused whole rather than stored as a prefix.
 */

/** Statuses a parked request moves through. Closed and terminal-aware. */
export const MCP_INBOX_STATUSES = [
  'queued',
  'delivered',
  'completed',
  'dismissed',
  'cancelled',
  'expired',
] as const;
export type McpInboxStatusV1 = typeof MCP_INBOX_STATUSES[number];

/** The only outcomes a browser may report back for a request it showed. */
export const MCP_INBOX_OUTCOMES = ['completed', 'dismissed'] as const;
export type McpInboxOutcomeV1 = typeof MCP_INBOX_OUTCOMES[number];

/** Closed refusal vocabulary. A caller never sees free-form parser prose. */
export const MCP_INBOX_REFUSAL_CODES = [
  'command-too-large',
  'invalid-command-json',
  'invalid-request',
  'queue-full',
  'request-not-cancellable',
  'result-too-large',
  'unknown-request',
] as const;
export type McpInboxRefusalCodeV1 = typeof MCP_INBOX_REFUSAL_CODES[number];

/** Bytes of command JSON accepted for one enqueue. */
export const MCP_INBOX_MAX_COMMAND_BYTES = 1_048_576;
/** Parked commands the companion holds at once. */
export const MCP_INBOX_QUEUE_DEPTH = 8;
/** How long a parked command waits for a human before it expires. */
export const MCP_INBOX_PENDING_TTL_MS = 600_000;
/** Parked results awaiting a client poll. */
export const MCP_INBOX_MAX_PARKED_RESULTS = 16;
/** Bytes of result text parked for one request. */
export const MCP_INBOX_MAX_RESULT_BYTES = 262_144;
/** How long a terminal result stays pollable. */
export const MCP_INBOX_RESULT_TTL_MS = 600_000;
/** Concurrent MCP sessions the companion admits. */
export const MCP_INBOX_MAX_SESSIONS = 4;
/** Idle time after which a session is dropped. */
export const MCP_INBOX_SESSION_IDLE_TTL_MS = 1_800_000;
/** Browser poll cadence while the AI & Automation panel is mounted. */
export const MCP_INBOX_POLL_INTERVAL_MS = 3_000;
/** Entries one snapshot may carry; the queue depth is the natural ceiling. */
export const MCP_INBOX_MAX_SNAPSHOT_ENTRIES = MCP_INBOX_QUEUE_DEPTH;
/** Wire ceiling for one poll: a full queue plus envelope slack. */
export const MCP_INBOX_MAX_SNAPSHOT_BYTES = MCP_INBOX_QUEUE_DEPTH * MCP_INBOX_MAX_COMMAND_BYTES + 65_536;
/** Characters of an opaque request id. */
export const MCP_INBOX_REQUEST_ID_CHARS = 32;

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/** One parked command, as the browser sees it. Never carries session identity. */
export interface McpInboxSnapshotEntryV1 {
  /** Manifest command name; the browser shows it as the arrival's label. */
  readonly command: string;
  /** Exact JSON the operator will load into the Agent Command textarea. */
  readonly commandJson: string;
  readonly expiresAt: number;
  readonly id: string;
  readonly receivedAt: number;
}

export interface McpInboxSnapshotV1 {
  readonly entries: readonly McpInboxSnapshotEntryV1[];
  readonly generatedAt: number;
}

/** What the browser posts back once a human ran or dismissed an arrival. */
export interface McpInboxResultReportV1 {
  readonly id: string;
  readonly outcome: McpInboxOutcomeV1;
  readonly resultText?: string;
}

export interface McpInboxParseFailureV1 {
  readonly code: McpInboxRefusalCodeV1;
  readonly value: null;
}

export interface McpInboxParseSuccessV1<T> {
  readonly code: null;
  readonly value: T;
}

export type McpInboxParseResultV1<T> = McpInboxParseFailureV1 | McpInboxParseSuccessV1<T>;

function refuse(code: McpInboxRefusalCodeV1): McpInboxParseFailureV1 {
  return Object.freeze({ code, value: null });
}

function accept<T>(value: T): McpInboxParseSuccessV1<T> {
  return Object.freeze({ code: null, value });
}

/**
 * Own-property, prototype-clean record probe. Inherited accessors and symbol
 * keys are rejected outright rather than read.
 */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (prototype !== Object.prototype && prototype !== null) return false;
  if (Object.getOwnPropertySymbols(value).length !== 0) return false;
  return Object.values(Object.getOwnPropertyDescriptors(value))
    .every((descriptor) => 'value' in descriptor && descriptor.enumerable);
}

function hasOnlyKeys(record: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(record).every((key) => allowed.includes(key));
}

function isSafeTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Opaque and shape-checked: an id is never parsed for meaning. */
export function isMcpInboxRequestIdV1(value: unknown): value is string {
  // Check the type before the regex: a regex coerces, and a coerced match is a
  // silent guess.
  return typeof value === 'string' && REQUEST_ID_PATTERN.test(value);
}

export function isMcpInboxStatusV1(value: unknown): value is McpInboxStatusV1 {
  return typeof value === 'string' && (MCP_INBOX_STATUSES as readonly string[]).includes(value);
}

export function isMcpInboxOutcomeV1(value: unknown): value is McpInboxOutcomeV1 {
  return typeof value === 'string' && (MCP_INBOX_OUTCOMES as readonly string[]).includes(value);
}

export function isMcpInboxRefusalCodeV1(value: unknown): value is McpInboxRefusalCodeV1 {
  return typeof value === 'string' && (MCP_INBOX_REFUSAL_CODES as readonly string[]).includes(value);
}

/** UTF-8 byte length without allocating a Buffer; used by both sides of the wire. */
export function mcpInboxByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(value).length;

  let bytes = 0;
  for (const character of value) {
    const point = character.codePointAt(0) ?? 0;
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
  }
  return bytes;
}

const SNAPSHOT_ENTRY_KEYS = ['command', 'commandJson', 'expiresAt', 'id', 'receivedAt'] as const;
const SNAPSHOT_KEYS = ['entries', 'generatedAt'] as const;
const RESULT_REPORT_KEYS = ['id', 'outcome', 'resultText'] as const;

function parseSnapshotEntry(value: unknown): McpInboxSnapshotEntryV1 | null {
  if (!isPlainRecord(value) || !hasOnlyKeys(value, SNAPSHOT_ENTRY_KEYS)) return null;
  if (typeof value.command !== 'string' || value.command.length === 0) return null;
  if (typeof value.commandJson !== 'string' || value.commandJson.length === 0) return null;
  if (!isMcpInboxRequestIdV1(value.id)) return null;
  if (!isSafeTimestamp(value.expiresAt) || !isSafeTimestamp(value.receivedAt)) return null;
  if (value.expiresAt < value.receivedAt) return null;
  if (mcpInboxByteLength(value.commandJson) > MCP_INBOX_MAX_COMMAND_BYTES) return null;

  return Object.freeze({
    command: value.command,
    commandJson: value.commandJson,
    expiresAt: value.expiresAt,
    id: value.id,
    receivedAt: value.receivedAt,
  });
}

/**
 * Fail-closed snapshot parser. One malformed entry refuses the whole snapshot:
 * a partially-read inbox would silently hide external work from the operator.
 */
export function parseMcpInboxSnapshotV1(value: unknown): McpInboxParseResultV1<McpInboxSnapshotV1> {
  if (!isPlainRecord(value) || !hasOnlyKeys(value, SNAPSHOT_KEYS)) return refuse('invalid-request');
  if (!isSafeTimestamp(value.generatedAt)) return refuse('invalid-request');
  if (!Array.isArray(value.entries)) return refuse('invalid-request');
  if (value.entries.length > MCP_INBOX_MAX_SNAPSHOT_ENTRIES) return refuse('queue-full');

  const entries: McpInboxSnapshotEntryV1[] = [];
  const seen = new Set<string>();

  for (const raw of value.entries) {
    const entry = parseSnapshotEntry(raw);
    if (!entry || seen.has(entry.id)) return refuse('invalid-request');
    seen.add(entry.id);
    entries.push(entry);
  }

  return accept(Object.freeze({ entries: Object.freeze(entries), generatedAt: value.generatedAt }));
}

/** Fail-closed result report parser. Oversize refuses; it never truncates. */
export function parseMcpInboxResultReportV1(value: unknown): McpInboxParseResultV1<McpInboxResultReportV1> {
  if (!isPlainRecord(value) || !hasOnlyKeys(value, RESULT_REPORT_KEYS)) return refuse('invalid-request');
  if (!isMcpInboxRequestIdV1(value.id)) return refuse('invalid-request');
  if (!isMcpInboxOutcomeV1(value.outcome)) return refuse('invalid-request');

  if (value.resultText !== undefined) {
    if (typeof value.resultText !== 'string') return refuse('invalid-request');
    if (mcpInboxByteLength(value.resultText) > MCP_INBOX_MAX_RESULT_BYTES) return refuse('result-too-large');
  }

  return accept(Object.freeze({
    id: value.id,
    outcome: value.outcome,
    ...(value.resultText === undefined ? {} : { resultText: value.resultText }),
  }));
}

/**
 * Closed status transition table. `null` means "not a legal move" — callers
 * refuse rather than force a state.
 *
 * `deliver` is idempotent on purpose: the browser polls an idempotent snapshot
 * and dedupes by id, so re-delivering an already-delivered request is normal
 * and must not be an error. Terminal states never move again.
 */
export type McpInboxTransitionV1 = 'deliver' | 'complete' | 'dismiss' | 'cancel' | 'expire';

export function isMcpInboxTerminalStatusV1(status: McpInboxStatusV1): boolean {
  return status === 'completed' || status === 'dismissed' || status === 'cancelled' || status === 'expired';
}

export function nextMcpInboxStatusV1(
  current: McpInboxStatusV1,
  transition: McpInboxTransitionV1,
): McpInboxStatusV1 | null {
  if (isMcpInboxTerminalStatusV1(current)) return null;

  switch (transition) {
    case 'deliver':
      return 'delivered';
    case 'complete':
      // Only work the operator actually saw can complete.
      return current === 'delivered' ? 'completed' : null;
    case 'dismiss':
      return current === 'delivered' ? 'dismissed' : null;
    case 'cancel':
      // Withdrawal is only ever for not-yet-run work. Delivered-but-not-run
      // counts: the operator has seen the card but has not pressed Run, and
      // removing work is the one always-safe direction.
      return current === 'queued' || current === 'delivered' ? 'cancelled' : null;
    case 'expire':
      return 'expired';
    default: {
      const unhandled: never = transition;
      void unhandled;
      return null;
    }
  }
}

export function isMcpInboxExpiredV1(entry: { readonly expiresAt: number }, now: number): boolean {
  return now >= entry.expiresAt;
}

/**
 * Idempotent poll merge. The snapshot is authoritative for what is still
 * pending; anything the browser already knows keeps its identity, anything gone
 * from the snapshot or past its TTL is dropped. No ack bookkeeping exists to go
 * out of sync.
 */
export function mergeMcpInboxSnapshotV1(
  known: readonly McpInboxSnapshotEntryV1[],
  snapshot: McpInboxSnapshotV1,
  options: { readonly dismissed?: readonly string[]; readonly now?: () => number } = {},
): readonly McpInboxSnapshotEntryV1[] {
  const now = options.now ? options.now() : Date.now();
  const dismissed = new Set(options.dismissed ?? []);
  const byId = new Map<string, McpInboxSnapshotEntryV1>();

  for (const entry of known) byId.set(entry.id, entry);

  const merged: McpInboxSnapshotEntryV1[] = [];
  const seen = new Set<string>();

  for (const entry of snapshot.entries) {
    if (seen.has(entry.id) || dismissed.has(entry.id)) continue;
    if (isMcpInboxExpiredV1(entry, now)) continue;
    seen.add(entry.id);
    // Keep the first-seen object identity so React list keys stay stable.
    merged.push(byId.get(entry.id) ?? entry);
    if (merged.length >= MCP_INBOX_MAX_SNAPSHOT_ENTRIES) break;
  }

  return Object.freeze(merged);
}

/** The arrival an operator loaded into the visible Agent Command textarea. */
export interface McpInboxLoadedArrivalV1 {
  readonly commandJson: string;
  readonly id: string;
}

/**
 * Decide whether an Agent Command run may be attributed to a loaded arrival.
 *
 * Fail-closed by construction, because the answer decides what leaves the tab:
 * a result reported for the wrong arrival tells an external client that a
 * command it submitted ran when it never did, and posts whatever unrelated
 * feature produced that text to a process that never asked for it. Attribution
 * therefore requires all three of: an arrival is loaded, it is still on screen
 * (not expired, not dismissed, not gone from the snapshot), and the textarea
 * still holds its exact command JSON byte for byte. An edited textarea, a
 * stale load, or a result produced by anything other than this run attributes
 * to nothing at all.
 */
export function mcpInboxRunAttributionV1(input: {
  readonly arrivals: readonly { readonly id: string }[];
  readonly commandText: string;
  readonly loaded: McpInboxLoadedArrivalV1 | null;
}): McpInboxLoadedArrivalV1 | null {
  const loaded = input.loaded;
  if (loaded === null) return null;
  // Check the type before comparing: an unknown value must never be coerced
  // into a match.
  if (typeof input.commandText !== 'string') return null;
  if (input.commandText !== loaded.commandJson) return null;
  if (!input.arrivals.some((entry) => entry.id === loaded.id)) return null;

  return Object.freeze({ commandJson: loaded.commandJson, id: loaded.id });
}

/** A frozen view-model row; the panel renders it and computes nothing itself. */
export interface McpInboxArrivalViewV1 {
  readonly command: string;
  readonly commandJson: string;
  readonly expiresInLabel: string;
  readonly id: string;
}

function expiresInLabel(entry: McpInboxSnapshotEntryV1, now: number): string {
  const remainingMs = Math.max(0, entry.expiresAt - now);
  const minutes = Math.floor(remainingMs / 60_000);
  if (minutes >= 1) return 'Expires in ' + minutes.toString() + (minutes === 1 ? ' minute' : ' minutes');
  const seconds = Math.floor(remainingMs / 1_000);
  return seconds <= 0 ? 'Expiring now' : 'Expires in ' + seconds.toString() + ' seconds';
}

export function mcpInboxArrivalViewsV1(
  entries: readonly McpInboxSnapshotEntryV1[],
  options: { readonly now?: () => number } = {},
): readonly McpInboxArrivalViewV1[] {
  const now = options.now ? options.now() : Date.now();

  return Object.freeze(entries.map((entry) => Object.freeze({
    command: entry.command,
    commandJson: entry.commandJson,
    expiresInLabel: expiresInLabel(entry, now),
    id: entry.id,
  })));
}
