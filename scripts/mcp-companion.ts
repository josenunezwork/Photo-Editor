/**
 * A hand-rolled MCP subset over the development-only loopback companion.
 *
 * See `docs/adr/0015-mcp-companion-endpoint.md`. Everything here is transport:
 * JSON-RPC 2.0 framing, a bounded session table, and a bounded queue of parked
 * commands. It executes nothing. A `tools/call` bound-checks, parses, and
 * enqueues; a human then loads the command into the visible Agent Command inbox
 * in the browser tab and runs it through the unchanged browser gates.
 *
 * Like `local-ai-companion-plugin.ts`, this module is loaded by Vite's config
 * before the `@` alias resolver exists. The binding constraint is therefore the
 * **alias**, not the import kind: a relative runtime import is fine as long as the
 * imported module and its whole transitive graph avoid `@/` too. `../src/lib/guards`
 * qualifies — it is a leaf with zero imports — which is why the record guard here is
 * shared rather than a 26th local copy. `@/lib/automation/guards` does NOT qualify,
 * because it reaches its base tier through the alias. Every runtime bound, tool, and
 * parser is still injected by the
 * plugin from `server.ssrLoadModule`, so no cap is maintained twice.
 *
 * No npm dependency is used. The protocol subset is:
 * `initialize`, `notifications/initialized`, `tools/list`, `tools/call`, `ping`.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

import type {
  McpInboxOutcomeV1,
  McpInboxResultReportV1,
  McpInboxStatusV1,
  McpInboxTransitionV1,
} from '../src/lib/automation/agent/mcp/mcpInboxProtocol';
import type { McpToolV1 } from '../src/lib/automation/agent/mcp/mcpToolCatalog';
import { isRecord } from '../src/lib/guards';

/** The inbound MCP route. Deliberately outside `LOCAL_AI_COMPANION_PATH`. */
export const MCP_COMPANION_ROUTE = '/__gimpshop/mcp';
/** Node-only switch, re-checked per request. Requires GIMPSHOP_LOCAL_AI=1 too. */
export const MCP_COMPANION_FLAG = 'GIMPSHOP_MCP';
export const MCP_SESSION_ID_HEADER = 'mcp-session-id';
/** Browser-facing inbox routes, relative to LOCAL_AI_COMPANION_PATH. */
export const MCP_INBOX_SNAPSHOT_ROUTE = '/agent/inbox';
export const MCP_INBOX_RESULT_ROUTE = '/agent/inbox/result';

export const MCP_JSON_RPC_PARSE_ERROR = -32700;
export const MCP_JSON_RPC_INVALID_REQUEST = -32600;
export const MCP_JSON_RPC_METHOD_NOT_FOUND = -32601;
export const MCP_JSON_RPC_INVALID_PARAMS = -32602;
/** Implementation-defined server error, used only for the session cap. */
export const MCP_JSON_RPC_SERVER_BUSY = -32000;

/** The methods this subset implements. Anything else is -32601. */
export const MCP_SUPPORTED_METHODS = [
  'initialize',
  'notifications/initialized',
  'tools/list',
  'tools/call',
  'ping',
] as const;

/**
 * Loopback checks are deliberately this module's own, not borrowed from the
 * companion plugin's same-origin gate. That gate is on another route's hot path
 * and answers a different question (is this our own tab?); an MCP client is not
 * a browser and must be judged on its own terms. `mcp-companion.test.ts` asserts
 * the two agree on every address they both classify.
 */
export function isLoopbackSocketAddress(address: string | undefined): boolean {
  return (
    address === '127.0.0.1' ||
    address === '::1' ||
    address === '::ffff:127.0.0.1'
  );
}

const LOOPBACK_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;

/** DNS-rebinding defense: the MCP specification requires validating Host. */
export function isLoopbackHostHeader(host: string | string[] | undefined): boolean {
  // Check the type before the regex: a regex coerces, and a coerced match is a
  // silent guess.
  return typeof host === 'string' && LOOPBACK_HOST.test(host);
}

/** Closed gate vocabulary; each maps to one HTTP refusal with no detail body. */
export type McpGateRefusalV1 =
  | 'browser-origin-present'
  | 'non-loopback-address'
  | 'non-loopback-host';

/**
 * The MCP route's admission gate. A request bearing ANY `Origin` came from a
 * browser context that the companion's HTML nonce cannot protect on this route,
 * so browser-originated traffic is refused wholesale rather than half-trusted.
 */
export function mcpCompanionGate(request: {
  readonly headers: IncomingMessage['headers'];
  readonly socket: { readonly remoteAddress?: string | undefined };
}): McpGateRefusalV1 | null {
  if (!isLoopbackSocketAddress(request.socket.remoteAddress)) return 'non-loopback-address';
  if (!isLoopbackHostHeader(request.headers.host)) return 'non-loopback-host';
  if (request.headers.origin !== undefined) return 'browser-origin-present';
  return null;
}

export interface McpCompanionBoundsV1 {
  readonly maxCommandBytes: number;
  readonly maxParkedResults: number;
  readonly maxResultBytes: number;
  readonly maxSessions: number;
  readonly pendingTtlMs: number;
  readonly queueDepth: number;
  readonly resultTtlMs: number;
  readonly sessionIdleTtlMs: number;
}

export interface McpInboxParseOutcomeV1 {
  readonly code: string | null;
  readonly value: McpInboxResultReportV1 | null;
}

/**
 * Everything the transport needs from application code, injected by the plugin
 * through `server.ssrLoadModule`. Bounds, tools, and parsers all come from the
 * pure modules so nothing is maintained twice.
 */
export interface McpCompanionModulesV1 {
  readonly bounds: McpCompanionBoundsV1;
  /**
   * The generated cancel tool's exact name. Dispatch compares against this
   * rather than testing a suffix of the caller-supplied name: a suffix test is
   * a guess about what a name means, and a guess is how a future generated tool
   * ending in the same characters silently acquires cancel semantics.
   */
  readonly cancelToolName: string;
  readonly instructions: string;
  /**
   * The pinned editor-command catalog is injected by the companion plugin.
   * Parser success only proves an id is well-formed; this proof prevents a
   * stale or invented id from occupying the human-review inbox.
   */
  readonly isKnownEditorCommandId: (value: string) => boolean;
  readonly nextStatus: (
    current: McpInboxStatusV1,
    transition: McpInboxTransitionV1,
  ) => McpInboxStatusV1 | null;
  readonly parseCommand: (value: unknown) => { command: unknown; errors: string[] };
  readonly parseResultReport: (value: unknown) => McpInboxParseOutcomeV1;
  readonly protocolVersion: string;
  readonly serverName: string;
  readonly serverVersion: string;
  readonly tools: readonly McpToolV1[];
}

export interface McpCompanionOptionsV1 {
  readonly loadModules: () => Promise<McpCompanionModulesV1>;
  /** Injectable clock; production passes none and gets `Date.now`. */
  readonly now?: () => number;
  /** Injectable id source; production passes a CSPRNG-backed generator. */
  readonly randomId?: () => string;
}

interface McpQueueEntry {
  command: string;
  commandJson: string;
  expiresAt: number;
  id: string;
  receivedAt: number;
  resultExpiresAt: number | null;
  resultText: string | null;
  sessionId: string;
  status: McpInboxStatusV1;
}

/**
 * Terminal entries are done moving and only occupy retention budget. Kept as
 * one predicate so the sweep's eviction pass and the queue-depth counter can
 * never disagree about which entries are still live.
 */
function isTerminalEntry(entry: McpQueueEntry): boolean {
  return entry.status !== 'queued' && entry.status !== 'delivered';
}

interface McpSession {
  createdAt: number;
  id: string;
  lastSeenAt: number;
}

interface JsonRpcError {
  readonly code: number;
  readonly message: string;
}

export interface McpInboxSnapshotWireV1 {
  readonly entries: readonly {
    readonly command: string;
    readonly commandJson: string;
    readonly expiresAt: number;
    readonly id: string;
    readonly receivedAt: number;
  }[];
  readonly generatedAt: number;
}

export interface McpCompanionV1 {
  /** Handle one `/__gimpshop/mcp` request. The gate runs inside. */
  handle(
    request: IncomingMessage,
    response: ServerResponse,
    readBody: () => Promise<string>,
  ): Promise<void>;
  /** Idempotent snapshot for the browser poll; marks queued work delivered. */
  inboxSnapshot(): McpInboxSnapshotWireV1;
  /** Record what the operator did with an arrival. Fail-closed. */
  reportInboxResult(value: unknown): Promise<{ code: string | null }>;
  /** Test seam: the parked entries, newest last. */
  entriesForTest(): readonly McpQueueEntry[];
  /** Test seam: live session ids. */
  sessionsForTest(): readonly string[];
}


function jsonResponse(
  response: ServerResponse,
  status: number,
  value: Record<string, unknown> | null,
  headers?: Record<string, string>,
): void {
  const body = value === null ? '' : JSON.stringify(value);
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  response.end(body);
}

function rpcError(id: unknown, error: JsonRpcError): Record<string, unknown> {
  return {
    error: { code: error.code, message: error.message },
    id: id === undefined ? null : id,
    jsonrpc: '2.0',
  };
}

function rpcResult(id: unknown, result: Record<string, unknown>): Record<string, unknown> {
  return { id: id === undefined ? null : id, jsonrpc: '2.0', result };
}

function toolResult(payload: Record<string, unknown>, isError: boolean): Record<string, unknown> {
  return {
    content: [{ text: JSON.stringify(payload), type: 'text' }],
    isError,
    structuredContent: payload,
  };
}

function utf8Bytes(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

/**
 * Read the raw request body under a hard byte cap. Raw text, not parsed JSON:
 * the transport needs to answer `-32700` itself when the body is malformed.
 * Throws `body-too-large`; it never returns a prefix.
 */
export async function readMcpCompanionBody(
  request: IncomingMessage,
  maxBytes: number,
): Promise<string> {
  const declared = Number(request.headers['content-length'] ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error('body-too-large');

  const chunks: Buffer[] = [];
  let length = 0;
  for await (const part of request) {
    const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part as string);
    length += chunk.length;
    if (length > maxBytes) throw new Error('body-too-large');
    chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString('utf8');
}

export function createMcpCompanion(options: McpCompanionOptionsV1): McpCompanionV1 {
  const now = options.now ?? (() => Date.now());
  const randomId =
    options.randomId ??
    (() => {
      // Node's webcrypto is available on every supported runtime; this stays a
      // dependency-free CSPRNG. Ids are opaque and carry no meaning.
      const bytes = new Uint8Array(24);
      globalThis.crypto.getRandomValues(bytes);
      return Buffer.from(bytes).toString('base64url');
    });

  const entries: McpQueueEntry[] = [];
  const sessions = new Map<string, McpSession>();
  let modulesPromise: Promise<McpCompanionModulesV1> | null = null;

  function modules(): Promise<McpCompanionModulesV1> {
    modulesPromise ??= options.loadModules();
    return modulesPromise;
  }

  function sweep(bounds: McpCompanionBoundsV1, nextStatus: McpCompanionModulesV1['nextStatus']): void {
    const stamp = now();

    for (const entry of entries) {
      if (entry.status !== 'queued' && entry.status !== 'delivered') continue;
      if (stamp < entry.expiresAt) continue;
      const moved = nextStatus(entry.status, 'expire');
      if (!moved) continue;
      entry.status = moved;
      // Expiry is a terminal state like any other, so it gets the same bounded
      // result window. Without this the retention pass below — which only ever
      // evicts an entry that has one — could never reclaim it, and a scripted
      // client submitting to an unattended tab would grow `entries` without
      // limit for the life of the dev server.
      entry.resultExpiresAt = stamp + bounds.resultTtlMs;
    }

    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index]!;
      if (isTerminalEntry(entry) && entry.resultExpiresAt !== null && stamp >= entry.resultExpiresAt) {
        entries.splice(index, 1);
      }
    }

    // Bounded retention, not truncation: a terminal entry that has already had
    // its full result window is evicted oldest-first once the parked cap binds.
    // Every terminal entry counts, not only the ones carrying result text — a
    // cancelled or expired request retains its command JSON exactly as a
    // completed one retains its result, so the ceiling has to hold whichever
    // terminal path a client drives.
    let parked = entries.filter(isTerminalEntry).length;
    for (let index = 0; index < entries.length && parked > bounds.maxParkedResults; index += 1) {
      if (!isTerminalEntry(entries[index]!)) continue;
      entries.splice(index, 1);
      index -= 1;
      parked -= 1;
    }

    for (const [id, session] of sessions) {
      if (stamp - session.lastSeenAt >= bounds.sessionIdleTtlMs) sessions.delete(id);
    }
  }

  function pendingCount(): number {
    return entries.filter((entry) => !isTerminalEntry(entry)).length;
  }

  function findEntry(id: unknown, sessionId: string): McpQueueEntry | null {
    if (typeof id !== 'string') return null;
    // Session scoping is also privacy: another session's request is reported as
    // unknown rather than as forbidden, so existence never leaks.
    return entries.find((entry) => entry.id === id && entry.sessionId === sessionId) ?? null;
  }

  async function callTool(
    sessionId: string,
    name: unknown,
    args: unknown,
  ): Promise<Record<string, unknown>> {
    const loaded = await modules();
    sweep(loaded.bounds, loaded.nextStatus);

    if (typeof name !== 'string') return toolResult({ code: 'invalid-request', outcome: 'refused' }, true);

    const tool = loaded.tools.find((candidate) => candidate.name === name);
    if (!tool) return toolResult({ code: 'unknown-tool', outcome: 'refused', tool: name }, true);

    if (args !== undefined && !isRecord(args)) {
      return toolResult({ code: 'invalid-request', outcome: 'refused', tool: name }, true);
    }

    if (tool.command === null) return transportTool(sessionId, name, args ?? {}, loaded);

    const commandValue = args === undefined || Object.keys(args).length === 0
      ? { command: tool.command }
      : { command: tool.command, payload: args };
    const commandJson = JSON.stringify(commandValue, null, 2);

    if (utf8Bytes(commandJson) > loaded.bounds.maxCommandBytes) {
      return toolResult({ code: 'command-too-large', outcome: 'refused', tool: name }, true);
    }

    // Parse with the browser's own parser before anything is parked, so an
    // unparseable payload is refused here instead of wasting an operator's
    // attention later.
    const parsed = loaded.parseCommand(commandValue);
    if (parsed.command === null) {
      return toolResult(
        { code: 'invalid-command-json', errors: parsed.errors.slice(0, 3), outcome: 'refused', tool: name },
        true,
      );
    }

    const editorCommandId = editorCommandIdFromParsedCommand(parsed.command);
    if (
      editorCommandId !== null &&
      !loaded.isKnownEditorCommandId(editorCommandId)
    ) {
      // Keep the parser's established public refusal shape. In particular, do
      // not reflect an unknown id: whether a particular editor command exists
      // is not an MCP discovery API.
      return toolResult(
        { code: 'invalid-command-json', outcome: 'refused', tool: name },
        true,
      );
    }

    if (pendingCount() >= loaded.bounds.queueDepth) {
      return toolResult({ code: 'queue-full', outcome: 'refused', tool: name }, true);
    }

    const receivedAt = now();
    const entry: McpQueueEntry = {
      command: tool.command,
      commandJson,
      expiresAt: receivedAt + loaded.bounds.pendingTtlMs,
      id: randomId(),
      receivedAt,
      resultExpiresAt: null,
      resultText: null,
      sessionId,
      status: 'queued',
    };
    entries.push(entry);

    return toolResult(
      {
        expiresAt: entry.expiresAt,
        outcome: 'pending-human-review',
        requestId: entry.id,
        review: 'An operator must load and run this command in the GIMPshop Web tab. Nothing runs automatically.',
        status: entry.status,
        tool: name,
      },
      false,
    );
  }

  function transportTool(
    sessionId: string,
    name: string,
    args: Record<string, unknown>,
    loaded: McpCompanionModulesV1,
  ): Record<string, unknown> {
    const entry = findEntry(args.requestId, sessionId);
    if (!entry) return toolResult({ code: 'unknown-request', outcome: 'refused', tool: name }, true);

    if (name === loaded.cancelToolName) {
      const moved = loaded.nextStatus(entry.status, 'cancel');
      if (!moved) {
        return toolResult(
          { code: 'request-not-cancellable', outcome: 'refused', requestId: entry.id, status: entry.status },
          true,
        );
      }
      entry.status = moved;
      entry.resultExpiresAt = now() + loaded.bounds.resultTtlMs;
      return toolResult({ outcome: 'cancelled', requestId: entry.id, status: entry.status }, false);
    }

    return toolResult(
      {
        outcome: 'status',
        requestId: entry.id,
        status: entry.status,
        ...(entry.resultText === null ? {} : { resultText: entry.resultText }),
      },
      false,
    );
  }

  async function dispatch(
    sessionId: string,
    method: string,
    params: unknown,
  ): Promise<Record<string, unknown> | JsonRpcError> {
    const loaded = await modules();

    switch (method) {
      case 'ping':
        return {};
      case 'tools/list':
        return {
          tools: loaded.tools.map((tool) => ({
            annotations: tool.annotations,
            description: tool.description,
            inputSchema: tool.inputSchema,
            name: tool.name,
          })),
        };
      case 'tools/call': {
        if (!isRecord(params)) {
          return { code: MCP_JSON_RPC_INVALID_PARAMS, message: 'tools/call requires a params object.' };
        }
        return await callTool(sessionId, params.name, params.arguments);
      }
      default:
        return { code: MCP_JSON_RPC_METHOD_NOT_FOUND, message: 'Unsupported method: ' + method };
    }
  }

  function isJsonRpcError(value: Record<string, unknown> | JsonRpcError): value is JsonRpcError {
    return typeof (value as JsonRpcError).code === 'number' && typeof (value as JsonRpcError).message === 'string';
  }

  async function handle(
    request: IncomingMessage,
    response: ServerResponse,
    readBody: () => Promise<string>,
  ): Promise<void> {
    const refusal = mcpCompanionGate(request);
    if (refusal) {
      jsonResponse(response, 403, { code: refusal });
      return;
    }

    const method = request.method ?? '';

    if (method === 'DELETE') {
      const sessionId = request.headers[MCP_SESSION_ID_HEADER];
      if (typeof sessionId === 'string') sessions.delete(sessionId);
      jsonResponse(response, 204, null);
      return;
    }

    if (method !== 'POST') {
      // No server-initiated stream: this endpoint answers JSON, never SSE.
      jsonResponse(response, 405, { code: 'method-not-allowed' }, { Allow: 'POST, DELETE' });
      return;
    }

    if (!/^application\/json(?:;|$)/i.test(String(request.headers['content-type'] ?? ''))) {
      jsonResponse(response, 415, { code: 'unsupported-media-type' });
      return;
    }

    let raw: string;
    try {
      raw = await readBody();
    } catch {
      jsonResponse(response, 413, { code: 'body-too-large' });
      return;
    }

    let body: unknown;
    try {
      body = JSON.parse(raw) as unknown;
    } catch {
      jsonResponse(response, 400, rpcError(null, { code: MCP_JSON_RPC_PARSE_ERROR, message: 'Malformed JSON.' }));
      return;
    }

    if (Array.isArray(body)) {
      jsonResponse(
        response,
        400,
        rpcError(null, {
          code: MCP_JSON_RPC_INVALID_REQUEST,
          message:
            'JSON-RPC batching is not supported. This subset accepts one request per POST: ' +
            MCP_SUPPORTED_METHODS.join(', ') + '.',
        }),
      );
      return;
    }

    if (!isRecord(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
      jsonResponse(
        response,
        400,
        rpcError(isRecord(body) ? body.id : null, {
          code: MCP_JSON_RPC_INVALID_REQUEST,
          message: 'Expected a JSON-RPC 2.0 request object.',
        }),
      );
      return;
    }

    const loaded = await modules();
    sweep(loaded.bounds, loaded.nextStatus);

    if (body.method === 'initialize') {
      if (sessions.size >= loaded.bounds.maxSessions) {
        jsonResponse(
          response,
          503,
          rpcError(body.id, {
            code: MCP_JSON_RPC_SERVER_BUSY,
            message: 'This companion admits at most ' + loaded.bounds.maxSessions.toString() + ' MCP sessions.',
          }),
        );
        return;
      }

      const stamp = now();
      const session: McpSession = { createdAt: stamp, id: randomId(), lastSeenAt: stamp };
      sessions.set(session.id, session);

      jsonResponse(
        response,
        200,
        rpcResult(body.id, {
          capabilities: { tools: {} },
          instructions: loaded.instructions,
          protocolVersion: loaded.protocolVersion,
          serverInfo: { name: loaded.serverName, version: loaded.serverVersion },
        }),
        { 'Mcp-Session-Id': session.id },
      );
      return;
    }

    const suppliedSession = request.headers[MCP_SESSION_ID_HEADER];
    if (typeof suppliedSession !== 'string' || suppliedSession.length === 0) {
      jsonResponse(
        response,
        400,
        rpcError(body.id, {
          code: MCP_JSON_RPC_INVALID_REQUEST,
          message: 'Mcp-Session-Id is required after initialize.',
        }),
      );
      return;
    }

    const session = sessions.get(suppliedSession);
    if (!session) {
      jsonResponse(
        response,
        404,
        rpcError(body.id, { code: MCP_JSON_RPC_INVALID_REQUEST, message: 'Unknown or expired session.' }),
      );
      return;
    }
    session.lastSeenAt = now();

    if (body.method === 'notifications/initialized') {
      // Notification-only POST: streamable HTTP answers 202 with no body.
      jsonResponse(response, 202, null);
      return;
    }

    const outcome = await dispatch(session.id, body.method, body.params);

    if (isJsonRpcError(outcome)) {
      jsonResponse(response, 200, rpcError(body.id, outcome));
      return;
    }

    jsonResponse(response, 200, rpcResult(body.id, outcome));
  }

  function inboxSnapshot(): McpInboxSnapshotWireV1 {
    const stamp = now();
    const wire: McpInboxSnapshotWireV1['entries'][number][] = [];

    for (const entry of entries) {
      if (entry.status === 'queued' && stamp >= entry.expiresAt) continue;
      if (entry.status !== 'queued' && entry.status !== 'delivered') continue;
      if (stamp >= entry.expiresAt) continue;
      if (entry.status === 'queued') entry.status = 'delivered';
      wire.push({
        command: entry.command,
        commandJson: entry.commandJson,
        expiresAt: entry.expiresAt,
        id: entry.id,
        receivedAt: entry.receivedAt,
      });
    }

    return { entries: wire, generatedAt: stamp };
  }

  async function reportInboxResult(value: unknown): Promise<{ code: string | null }> {
    const loaded = await modules();
    const parsed = loaded.parseResultReport(value);
    if (parsed.code !== null || parsed.value === null) {
      return { code: parsed.code ?? 'invalid-request' };
    }

    const report = parsed.value;
    const entry = entries.find((candidate) => candidate.id === report.id) ?? null;
    if (!entry) return { code: 'unknown-request' };

    const transition: McpInboxTransitionV1 = report.outcome === 'completed' ? 'complete' : 'dismiss';
    const moved = loaded.nextStatus(entry.status, transition);
    if (!moved) return { code: 'invalid-request' };

    if (report.resultText !== undefined && utf8Bytes(report.resultText) > loaded.bounds.maxResultBytes) {
      return { code: 'result-too-large' };
    }

    entry.status = moved satisfies McpInboxStatusV1;
    entry.resultText = report.resultText ?? null;
    entry.resultExpiresAt = now() + loaded.bounds.resultTtlMs;

    return { code: null };
  }

  return {
    entriesForTest: () => entries,
    handle,
    inboxSnapshot,
    reportInboxResult,
    sessionsForTest: () => [...sessions.keys()],
  };
}

/** Extract only the two parsed payload shapes that carry an editor command id. */
function editorCommandIdFromParsedCommand(value: unknown): string | null {
  if (value === null || typeof value !== 'object') return null;
  const command = value as {
    readonly command?: unknown;
    readonly request?: { readonly id?: unknown };
  };
  if (
    (command.command !== 'preview-editor-command' &&
      command.command !== 'run-editor-command') ||
    typeof command.request?.id !== 'string'
  ) {
    return null;
  }
  return command.request.id;
}

/** Outcomes a browser may report; mirrored here only for the plugin's typing. */
export type McpCompanionOutcomeV1 = McpInboxOutcomeV1;
