import { describe, expect, it } from 'vitest';

import type { IncomingMessage, ServerResponse } from 'node:http';

import { parseAutomationCommand } from '@/lib/automation/recipe/commands';
import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import {
  MCP_INBOX_MAX_COMMAND_BYTES,
  MCP_INBOX_MAX_PARKED_RESULTS,
  MCP_INBOX_MAX_RESULT_BYTES,
  MCP_INBOX_MAX_SESSIONS,
  MCP_INBOX_PENDING_TTL_MS,
  MCP_INBOX_QUEUE_DEPTH,
  MCP_INBOX_RESULT_TTL_MS,
  MCP_INBOX_SESSION_IDLE_TTL_MS,
  nextMcpInboxStatusV1,
  parseMcpInboxResultReportV1,
  parseMcpInboxSnapshotV1,
} from '@/lib/automation/agent/mcp/mcpInboxProtocol';
import {
  MCP_PROTOCOL_VERSION,
  MCP_REQUEST_CANCEL_TOOL_NAME,
  MCP_REQUEST_STATUS_TOOL_NAME,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  mcpInstructionsTextV1,
  mcpToolCatalogV1,
} from '@/lib/automation/agent/mcp/mcpToolCatalog';
import { isLoopbackAddress } from './local-ai-companion-plugin';
import {
  MCP_JSON_RPC_INVALID_PARAMS,
  MCP_JSON_RPC_INVALID_REQUEST,
  MCP_JSON_RPC_METHOD_NOT_FOUND,
  MCP_JSON_RPC_PARSE_ERROR,
  MCP_JSON_RPC_SERVER_BUSY,
  MCP_SESSION_ID_HEADER,
  createMcpCompanion,
  isLoopbackHostHeader,
  isLoopbackSocketAddress,
  mcpCompanionGate,
  type McpCompanionModulesV1,
} from './mcp-companion';

function modules(): McpCompanionModulesV1 {
  return {
    bounds: {
      maxCommandBytes: MCP_INBOX_MAX_COMMAND_BYTES,
      maxParkedResults: MCP_INBOX_MAX_PARKED_RESULTS,
      maxResultBytes: MCP_INBOX_MAX_RESULT_BYTES,
      maxSessions: MCP_INBOX_MAX_SESSIONS,
      pendingTtlMs: MCP_INBOX_PENDING_TTL_MS,
      queueDepth: MCP_INBOX_QUEUE_DEPTH,
      resultTtlMs: MCP_INBOX_RESULT_TTL_MS,
      sessionIdleTtlMs: MCP_INBOX_SESSION_IDLE_TTL_MS,
    },
    cancelToolName: MCP_REQUEST_CANCEL_TOOL_NAME,
    instructions: mcpInstructionsTextV1(),
    isKnownEditorCommandId: (value) =>
      PINNED_EDITOR_COMMANDS.some((command) => command.id === value),
    nextStatus: nextMcpInboxStatusV1,
    parseCommand: parseAutomationCommand,
    parseResultReport: parseMcpInboxResultReportV1,
    protocolVersion: MCP_PROTOCOL_VERSION,
    serverName: MCP_SERVER_NAME,
    serverVersion: MCP_SERVER_VERSION,
    tools: mcpToolCatalogV1(),
  };
}

interface CapturedResponse {
  body: string;
  headers: Record<string, string>;
  json: () => Record<string, unknown>;
  status: number;
}

function response(): CapturedResponse & ServerResponse {
  const captured = {
    body: '',
    headers: {} as Record<string, string>,
    status: 0,
    json: () => JSON.parse(captured.body || '{}') as Record<string, unknown>,
    writeHead(status: number, headers?: Record<string, string>) {
      captured.status = status;
      captured.headers = { ...headers };
      return captured;
    },
    end(chunk?: string) {
      captured.body = chunk ?? '';
      return captured;
    },
  };

  return captured as unknown as CapturedResponse & ServerResponse;
}

function request(overrides: {
  headers?: Record<string, string>;
  method?: string;
  remoteAddress?: string | undefined;
} = {}): IncomingMessage {
  return {
    headers: {
      'content-type': 'application/json',
      host: '127.0.0.1:5173',
      ...overrides.headers,
    },
    method: overrides.method ?? 'POST',
    socket: {
      remoteAddress: 'remoteAddress' in overrides ? overrides.remoteAddress : '127.0.0.1',
    },
  } as unknown as IncomingMessage;
}

function harness(options: { now?: () => number } = {}) {
  let counter = 0;
  const companion = createMcpCompanion({
    loadModules: async () => modules(),
    now: options.now,
    randomId: () => {
      counter += 1;
      return 'testrequestid' + counter.toString().padStart(4, '0');
    },
  });

  async function post(
    body: unknown,
    init: { headers?: Record<string, string>; method?: string } = {},
  ): Promise<CapturedResponse> {
    const res = response();
    await companion.handle(
      request({ headers: init.headers, method: init.method }),
      res,
      async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    );
    return res as unknown as CapturedResponse;
  }

  async function initialize(): Promise<string> {
    const res = await post({ id: 1, jsonrpc: '2.0', method: 'initialize', params: {} });
    return res.headers['Mcp-Session-Id'] ?? '';
  }

  function withSession(session: string): Record<string, string> {
    return { [MCP_SESSION_ID_HEADER]: session };
  }

  return { companion, initialize, post, withSession };
}

describe('mcpCompanionGate', () => {
  it('admits a loopback client that sends no Origin', () => {
    expect(mcpCompanionGate(request())).toBeNull();
  });

  it('refuses a non-loopback socket address', () => {
    expect(mcpCompanionGate(request({ remoteAddress: '10.0.0.5' }))).toBe('non-loopback-address');
    expect(mcpCompanionGate(request({ remoteAddress: undefined }))).toBe('non-loopback-address');
  });

  it('refuses a foreign Host header, the DNS-rebinding defense', () => {
    expect(mcpCompanionGate(request({ headers: { host: 'evil.example' } }))).toBe('non-loopback-host');
    expect(mcpCompanionGate(request({ headers: { host: '127.0.0.1.evil.example' } }))).toBe('non-loopback-host');
  });

  it('refuses any request bearing an Origin at all', () => {
    expect(mcpCompanionGate(request({ headers: { origin: 'http://127.0.0.1:5173' } }))).toBe('browser-origin-present');
    expect(mcpCompanionGate(request({ headers: { origin: 'null' } }))).toBe('browser-origin-present');
    expect(mcpCompanionGate(request({ headers: { origin: '' } }))).toBe('browser-origin-present');
  });

  it('checks the Host type before the pattern so nothing is coerced', () => {
    expect(isLoopbackHostHeader(undefined)).toBe(false);
    expect(isLoopbackHostHeader(['127.0.0.1'])).toBe(false);
    expect(isLoopbackHostHeader('localhost:5173')).toBe(true);
    expect(isLoopbackHostHeader('[::1]:5173')).toBe(true);
  });

  it('agrees with the companion plugin on every loopback socket address', () => {
    for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '10.0.0.5', '0.0.0.0', undefined]) {
      expect(isLoopbackSocketAddress(address)).toBe(isLoopbackAddress(address));
    }
  });

  it('refuses at the transport before any body is read', async () => {
    const { companion } = harness();
    const res = response();
    let read = false;
    await companion.handle(request({ remoteAddress: '10.0.0.5' }), res, async () => {
      read = true;
      return '{}';
    });

    expect((res as unknown as CapturedResponse).status).toBe(403);
    expect(read).toBe(false);
  });
});

describe('JSON-RPC lifecycle', () => {
  it('runs initialize, initialized, tools/list, tools/call, and ping', async () => {
    const { initialize, post, withSession } = harness();
    const session = await initialize();

    expect(session.length).toBeGreaterThan(0);

    const initialized = await post(
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { headers: withSession(session) },
    );
    expect(initialized.status).toBe(202);
    expect(initialized.body).toBe('');

    const list = await post(
      { id: 2, jsonrpc: '2.0', method: 'tools/list' },
      { headers: withSession(session) },
    );
    const tools = (list.json().result as { tools: { name: string }[] }).tools;
    // 33 agent capabilities, the 21 project-management capabilities added with project triage, and the four saved-look commands.
    expect(tools).toHaveLength(59);
    expect(tools.map((tool) => tool.name)).toContain('get-status');

    const call = await post(
      { id: 3, jsonrpc: '2.0', method: 'tools/call', params: { arguments: {}, name: 'get-status' } },
      { headers: withSession(session) },
    );
    const payload = (call.json().result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(payload.outcome).toBe('pending-human-review');
    expect(typeof payload.requestId).toBe('string');

    const ping = await post({ id: 4, jsonrpc: '2.0', method: 'ping' }, { headers: withSession(session) });
    expect(ping.json().result).toEqual({});
  });

  it('returns the protocol revision, tool capability, and disclosing instructions', async () => {
    const { post } = harness();
    const res = await post({ id: 1, jsonrpc: '2.0', method: 'initialize' });
    const result = res.json().result as Record<string, unknown>;

    expect(result.protocolVersion).toBe('2025-03-26');
    expect(result.capabilities).toEqual({ tools: {} });
    expect(result.serverInfo).toEqual({ name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION });
    expect(String(result.instructions)).toContain('does not run it');
  });

  it('answers -32700 for malformed JSON', async () => {
    const { post } = harness();
    const res = await post('{not json');

    expect(res.status).toBe(400);
    expect((res.json().error as { code: number }).code).toBe(MCP_JSON_RPC_PARSE_ERROR);
  });

  it('answers -32600 for a JSON-RPC batch and names the subset', async () => {
    const { post } = harness();
    const res = await post([{ id: 1, jsonrpc: '2.0', method: 'ping' }]);
    const error = res.json().error as { code: number; message: string };

    expect(error.code).toBe(MCP_JSON_RPC_INVALID_REQUEST);
    expect(error.message).toContain('batching is not supported');
    expect(error.message).toContain('tools/call');
  });

  it('answers -32600 for a non-JSON-RPC object', async () => {
    const { post } = harness();

    expect(((await post({ method: 'ping' })).json().error as { code: number }).code).toBe(MCP_JSON_RPC_INVALID_REQUEST);
    expect(((await post({ jsonrpc: '1.0', method: 'ping' })).json().error as { code: number }).code)
      .toBe(MCP_JSON_RPC_INVALID_REQUEST);
    expect(((await post(null)).json().error as { code: number }).code).toBe(MCP_JSON_RPC_INVALID_REQUEST);
  });

  it('answers -32601 for an unsupported method', async () => {
    const { initialize, post, withSession } = harness();
    const session = await initialize();
    const res = await post(
      { id: 9, jsonrpc: '2.0', method: 'resources/list' },
      { headers: withSession(session) },
    );

    expect((res.json().error as { code: number }).code).toBe(MCP_JSON_RPC_METHOD_NOT_FOUND);
  });

  it('answers -32602 when tools/call has no params object', async () => {
    const { initialize, post, withSession } = harness();
    const session = await initialize();
    const res = await post(
      { id: 9, jsonrpc: '2.0', method: 'tools/call', params: 'get-status' },
      { headers: withSession(session) },
    );

    expect((res.json().error as { code: number }).code).toBe(MCP_JSON_RPC_INVALID_PARAMS);
  });

  it('refuses GET with 405 and offers no server-initiated stream', async () => {
    const { post } = harness();
    const res = await post({}, { method: 'GET' });

    expect(res.status).toBe(405);
    expect(res.headers.Allow).toBe('POST, DELETE');
  });

  it('refuses a non-JSON content type', async () => {
    const { post } = harness();
    const res = await post({}, { headers: { 'content-type': 'text/plain' } });

    expect(res.status).toBe(415);
  });

  it('refuses an oversized body with 413 rather than a prefix', async () => {
    const { companion } = harness();
    const res = response();
    await companion.handle(request(), res, async () => {
      throw new Error('body-too-large');
    });

    expect((res as unknown as CapturedResponse).status).toBe(413);
    expect((res as unknown as CapturedResponse).json().code).toBe('body-too-large');
  });
});

describe('sessions', () => {
  it('requires a session id after initialize', async () => {
    const { post } = harness();
    const res = await post({ id: 1, jsonrpc: '2.0', method: 'ping' });

    expect(res.status).toBe(400);
    expect((res.json().error as { message: string }).message).toContain('Mcp-Session-Id');
  });

  it('answers 404 for an unknown session', async () => {
    const { post, withSession } = harness();
    const res = await post({ id: 1, jsonrpc: '2.0', method: 'ping' }, { headers: withSession('nope') });

    expect(res.status).toBe(404);
  });

  it('caps live sessions and refuses the surplus', async () => {
    const { companion, initialize, post } = harness();

    for (let index = 0; index < MCP_INBOX_MAX_SESSIONS; index += 1) await initialize();
    expect(companion.sessionsForTest()).toHaveLength(MCP_INBOX_MAX_SESSIONS);

    const res = await post({ id: 99, jsonrpc: '2.0', method: 'initialize' });
    expect(res.status).toBe(503);
    expect((res.json().error as { code: number }).code).toBe(MCP_JSON_RPC_SERVER_BUSY);
  });

  it('ends one session with DELETE', async () => {
    const { companion, initialize, post, withSession } = harness();
    const session = await initialize();

    const res = await post({}, { headers: withSession(session), method: 'DELETE' });
    expect(res.status).toBe(204);
    expect(companion.sessionsForTest()).toHaveLength(0);
  });

  it('drops an idle session after its TTL', async () => {
    let clock = 1_000;
    const { companion, initialize, post, withSession } = harness({ now: () => clock });
    const session = await initialize();

    clock += MCP_INBOX_SESSION_IDLE_TTL_MS;
    const res = await post({ id: 1, jsonrpc: '2.0', method: 'ping' }, { headers: withSession(session) });

    expect(res.status).toBe(404);
    expect(companion.sessionsForTest()).toHaveLength(0);
  });

  it('scopes parked requests to their own session', async () => {
    const { initialize, post, withSession } = harness();
    const first = await initialize();
    const second = await initialize();

    const call = await post(
      { id: 1, jsonrpc: '2.0', method: 'tools/call', params: { arguments: {}, name: 'get-status' } },
      { headers: withSession(first) },
    );
    const requestId = ((call.json().result as { structuredContent: Record<string, unknown> }).structuredContent
      .requestId) as string;

    const foreign = await post(
      {
        id: 2,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { arguments: { requestId }, name: MCP_REQUEST_STATUS_TOOL_NAME },
      },
      { headers: withSession(second) },
    );
    const payload = (foreign.json().result as { structuredContent: Record<string, unknown> }).structuredContent;

    expect(payload.code).toBe('unknown-request');
  });
});

describe('tools/call bounds and refusals', () => {
  it('refuses an unknown editor command id at enqueue while retaining valid commands', async () => {
    const { companion, initialize, post, withSession } = harness();
    const session = await initialize();

    const rejected = await post(
      {
        id: 1,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: {
          arguments: { id: 'editor.not-a-real-command' },
          name: 'preview-editor-command',
        },
      },
      { headers: withSession(session) },
    );
    const rejectedResult = rejected.json().result as {
      isError: boolean;
      structuredContent: Record<string, unknown>;
    };
    expect(rejectedResult.isError).toBe(true);
    expect(rejectedResult.structuredContent).toEqual({
      code: 'invalid-command-json',
      outcome: 'refused',
      tool: 'preview-editor-command',
    });
    expect(companion.inboxSnapshot().entries).toEqual([]);

    const admitted = await post(
      {
        id: 2,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: {
          arguments: { id: PINNED_EDITOR_COMMANDS[0]!.id },
          name: 'preview-editor-command',
        },
      },
      { headers: withSession(session) },
    );
    const admittedResult = admitted.json().result as {
      isError: boolean;
      structuredContent: Record<string, unknown>;
    };
    expect(admittedResult.isError).toBe(false);
    expect(admittedResult.structuredContent.outcome).toBe('pending-human-review');
    expect(companion.inboxSnapshot().entries).toHaveLength(1);
  });

  it('refuses an unknown tool', async () => {
    const { initialize, post, withSession } = harness();
    const session = await initialize();
    const res = await post(
      { id: 1, jsonrpc: '2.0', method: 'tools/call', params: { name: 'listRecentFiles' } },
      { headers: withSession(session) },
    );
    const result = res.json().result as { isError: boolean; structuredContent: Record<string, unknown> };

    expect(result.isError).toBe(true);
    expect(result.structuredContent.code).toBe('unknown-tool');
  });

  it('refuses a payload the browser parser rejects, before parking it', async () => {
    const { companion, initialize, post, withSession } = harness();
    const session = await initialize();
    const res = await post(
      {
        id: 1,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { arguments: { id: '' }, name: 'run-recipe-by-id' },
      },
      { headers: withSession(session) },
    );
    const result = res.json().result as { isError: boolean; structuredContent: Record<string, unknown> };

    expect(result.isError).toBe(true);
    expect(result.structuredContent.code).toBe('invalid-command-json');
    expect(companion.entriesForTest()).toHaveLength(0);
  });

  it('refuses an oversized command without truncating it', async () => {
    const { companion, initialize, post, withSession } = harness();
    const session = await initialize();
    const res = await post(
      {
        id: 1,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: {
          arguments: { dataUrl: 'data:image/png;base64,' + 'A'.repeat(MCP_INBOX_MAX_COMMAND_BYTES) },
          name: 'open-image-data-url',
        },
      },
      { headers: withSession(session) },
    );
    const result = res.json().result as { structuredContent: Record<string, unknown> };

    expect(result.structuredContent.code).toBe('command-too-large');
    expect(companion.entriesForTest()).toHaveLength(0);
  });

  it('refuses beyond the queue depth with queue-full', async () => {
    const { companion, initialize, post, withSession } = harness();
    const session = await initialize();

    for (let index = 0; index < MCP_INBOX_QUEUE_DEPTH; index += 1) {
      const res = await post(
        { id: index, jsonrpc: '2.0', method: 'tools/call', params: { arguments: {}, name: 'get-status' } },
        { headers: withSession(session) },
      );
      expect((res.json().result as { isError: boolean }).isError).toBe(false);
    }

    const overflow = await post(
      { id: 99, jsonrpc: '2.0', method: 'tools/call', params: { arguments: {}, name: 'get-status' } },
      { headers: withSession(session) },
    );

    expect((overflow.json().result as { structuredContent: Record<string, unknown> }).structuredContent.code)
      .toBe('queue-full');
    expect(companion.entriesForTest()).toHaveLength(MCP_INBOX_QUEUE_DEPTH);
  });

  it('never executes: a call only ever parks a command JSON', async () => {
    const { companion, initialize, post, withSession } = harness();
    const session = await initialize();

    await post(
      {
        id: 1,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { arguments: { id: 'portrait-polish' }, name: 'run-recipe-by-id' },
      },
      { headers: withSession(session) },
    );

    const [entry] = companion.entriesForTest();
    expect(entry?.status).toBe('queued');
    expect(JSON.parse(entry?.commandJson ?? '{}')).toEqual({
      command: 'run-recipe-by-id',
      payload: { id: 'portrait-polish' },
    });
  });
});

describe('inbox lifecycle', () => {
  async function parked() {
    const kit = harness();
    const session = await kit.initialize();
    const call = await kit.post(
      { id: 1, jsonrpc: '2.0', method: 'tools/call', params: { arguments: {}, name: 'get-status' } },
      { headers: kit.withSession(session) },
    );
    const requestId = ((call.json().result as { structuredContent: Record<string, unknown> }).structuredContent
      .requestId) as string;
    return { ...kit, requestId, session };
  }

  async function status(kit: Awaited<ReturnType<typeof parked>>) {
    const res = await kit.post(
      {
        id: 5,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { arguments: { requestId: kit.requestId }, name: MCP_REQUEST_STATUS_TOOL_NAME },
      },
      { headers: kit.withSession(kit.session) },
    );
    return (res.json().result as { structuredContent: Record<string, unknown> }).structuredContent;
  }

  it('moves queued to delivered when the browser polls, and it is idempotent', async () => {
    const kit = await parked();

    expect((await status(kit)).status).toBe('queued');

    const first = kit.companion.inboxSnapshot();
    const second = kit.companion.inboxSnapshot();

    expect(first.entries).toHaveLength(1);
    expect(second.entries).toHaveLength(1);
    expect(parseMcpInboxSnapshotV1(first).code).toBeNull();
    expect((await status(kit)).status).toBe('delivered');
  });

  it("completes with the operator's result text", async () => {
    const kit = await parked();
    kit.companion.inboxSnapshot();

    expect(await kit.companion.reportInboxResult({ id: kit.requestId, outcome: 'completed', resultText: '{}' }))
      .toEqual({ code: null });

    const payload = await status(kit);
    expect(payload.status).toBe('completed');
    expect(payload.resultText).toBe('{}');
  });

  it('records a dismissal with no result text', async () => {
    const kit = await parked();
    kit.companion.inboxSnapshot();

    expect(await kit.companion.reportInboxResult({ id: kit.requestId, outcome: 'dismissed' })).toEqual({ code: null });
    expect((await status(kit)).status).toBe('dismissed');
  });

  it('refuses a result for work the operator never saw', async () => {
    const kit = await parked();

    expect(await kit.companion.reportInboxResult({ id: kit.requestId, outcome: 'completed' }))
      .toEqual({ code: 'invalid-request' });
  });

  it('refuses an oversized result without truncating it', async () => {
    const kit = await parked();
    kit.companion.inboxSnapshot();

    const outcome = await kit.companion.reportInboxResult({
      id: kit.requestId,
      outcome: 'completed',
      resultText: 'x'.repeat(MCP_INBOX_MAX_RESULT_BYTES + 1),
    });

    expect(outcome).toEqual({ code: 'result-too-large' });
    expect((await status(kit)).status).toBe('delivered');
    expect(kit.companion.entriesForTest()[0]?.resultText).toBeNull();
  });

  it('refuses a malformed or unknown result report', async () => {
    const kit = await parked();

    expect(await kit.companion.reportInboxResult({ id: kit.requestId, outcome: 'cancelled' }))
      .toEqual({ code: 'invalid-request' });
    expect(await kit.companion.reportInboxResult({ id: 'unknownrequestid', outcome: 'completed' }))
      .toEqual({ code: 'unknown-request' });
  });

  it('cancels not-yet-run work and refuses to cancel anything else', async () => {
    const kit = await parked();

    const cancel = await kit.post(
      {
        id: 6,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { arguments: { requestId: kit.requestId }, name: MCP_REQUEST_CANCEL_TOOL_NAME },
      },
      { headers: kit.withSession(kit.session) },
    );
    expect((cancel.json().result as { structuredContent: Record<string, unknown> }).structuredContent.outcome)
      .toBe('cancelled');

    const again = await kit.post(
      {
        id: 7,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { arguments: { requestId: kit.requestId }, name: MCP_REQUEST_CANCEL_TOOL_NAME },
      },
      { headers: kit.withSession(kit.session) },
    );
    expect((again.json().result as { structuredContent: Record<string, unknown> }).structuredContent.code)
      .toBe('request-not-cancellable');
  });

  it('expires parked work the operator never opened', async () => {
    let clock = 1_000;
    const kit = harness({ now: () => clock });
    const session = await kit.initialize();
    const call = await kit.post(
      { id: 1, jsonrpc: '2.0', method: 'tools/call', params: { arguments: {}, name: 'get-status' } },
      { headers: kit.withSession(session) },
    );
    const requestId = ((call.json().result as { structuredContent: Record<string, unknown> }).structuredContent
      .requestId) as string;

    clock += MCP_INBOX_PENDING_TTL_MS;
    expect(kit.companion.inboxSnapshot().entries).toHaveLength(0);

    const res = await kit.post(
      {
        id: 2,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { arguments: { requestId }, name: MCP_REQUEST_STATUS_TOOL_NAME },
      },
      { headers: kit.withSession(session) },
    );

    expect((res.json().result as { structuredContent: Record<string, unknown> }).structuredContent.status)
      .toBe('expired');
  });

  it('evicts expired work once its retention window closes, so entries stay bounded', async () => {
    let clock = 1_000;
    const kit = harness({ now: () => clock });
    const session = await kit.initialize();

    /** Drive one sweep without enqueueing anything of its own. */
    const sweep = () => kit.post(
      {
        id: 9,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { arguments: { requestId: 'testrequestidnone' }, name: MCP_REQUEST_STATUS_TOOL_NAME },
      },
      { headers: kit.withSession(session) },
    );

    // A full queue submitted to a tab whose panel is never opened. Every entry
    // expires unseen; nothing is ever delivered, completed, or cancelled.
    for (let index = 0; index < MCP_INBOX_QUEUE_DEPTH; index += 1) {
      const res = await kit.post(
        { id: 1, jsonrpc: '2.0', method: 'tools/call', params: { arguments: {}, name: 'get-status' } },
        { headers: kit.withSession(session) },
      );
      expect((res.json().result as { structuredContent: Record<string, unknown> }).structuredContent.outcome)
        .toBe('pending-human-review');
    }

    // Inside the retention window: expired work stays queryable, exactly as the
    // lifecycle case above asserts. The queue-depth counter is already free.
    clock += MCP_INBOX_PENDING_TTL_MS;
    await sweep();
    expect(kit.companion.entriesForTest().length).toBe(MCP_INBOX_QUEUE_DEPTH);
    expect(kit.companion.entriesForTest().every((entry) => entry.status === 'expired')).toBe(true);

    // The window has now closed. Without a retention stamp on the expire path
    // these entries were retained forever, because the eviction pass only ever
    // evicts an entry that has one — so a scripted client cycling a full queue
    // every TTL grew `entries` without limit for the dev server's lifetime.
    clock += MCP_INBOX_RESULT_TTL_MS;
    await sweep();
    expect(kit.companion.entriesForTest()).toHaveLength(0);
  });

  it('caps retained terminal entries whichever terminal path a client drives', async () => {
    let clock = 1_000;
    const kit = harness({ now: () => clock });
    const session = await kit.initialize();
    const submissions = MCP_INBOX_MAX_PARKED_RESULTS + MCP_INBOX_QUEUE_DEPTH;

    // Cancel, not complete: a cancelled entry carries no result text, so a cap
    // that counted only parked results would never bind on this path.
    for (let index = 0; index < submissions; index += 1) {
      const call = await kit.post(
        { id: 1, jsonrpc: '2.0', method: 'tools/call', params: { arguments: {}, name: 'get-status' } },
        { headers: kit.withSession(session) },
      );
      const requestId = ((call.json().result as { structuredContent: Record<string, unknown> }).structuredContent
        .requestId) as string;
      await kit.post(
        {
          id: 2,
          jsonrpc: '2.0',
          method: 'tools/call',
          params: { arguments: { requestId }, name: MCP_REQUEST_CANCEL_TOOL_NAME },
        },
        { headers: kit.withSession(session) },
      );
      clock += 1;
    }

    await kit.post(
      {
        id: 9,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { arguments: { requestId: 'testrequestidnone' }, name: MCP_REQUEST_STATUS_TOOL_NAME },
      },
      { headers: kit.withSession(session) },
    );

    expect(kit.companion.entriesForTest().length).toBeLessThanOrEqual(MCP_INBOX_MAX_PARKED_RESULTS);
  });

  it('drops a terminal request once its result window closes', async () => {
    let clock = 1_000;
    const kit = harness({ now: () => clock });
    const session = await kit.initialize();
    const call = await kit.post(
      { id: 1, jsonrpc: '2.0', method: 'tools/call', params: { arguments: {}, name: 'get-status' } },
      { headers: kit.withSession(session) },
    );
    const requestId = ((call.json().result as { structuredContent: Record<string, unknown> }).structuredContent
      .requestId) as string;

    kit.companion.inboxSnapshot();
    await kit.companion.reportInboxResult({ id: requestId, outcome: 'completed', resultText: '{}' });
    clock += MCP_INBOX_RESULT_TTL_MS;

    const res = await kit.post(
      {
        id: 2,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { arguments: { requestId }, name: MCP_REQUEST_STATUS_TOOL_NAME },
      },
      { headers: kit.withSession(session) },
    );

    expect((res.json().result as { structuredContent: Record<string, unknown> }).structuredContent.code)
      .toBe('unknown-request');
    expect(kit.companion.entriesForTest()).toHaveLength(0);
  });

  it("emits a snapshot the browser's fail-closed parser accepts", async () => {
    const kit = await parked();
    const snapshot = kit.companion.inboxSnapshot();
    const parsedSnapshot = parseMcpInboxSnapshotV1(snapshot);

    expect(parsedSnapshot.code).toBeNull();
    expect(parsedSnapshot.value?.entries[0]?.command).toBe('get-status');
    // The snapshot carries no session identity to the browser.
    expect(JSON.stringify(snapshot)).not.toContain(kit.session);
  });
});
