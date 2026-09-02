import { describe, expect, it } from 'vitest';

import {
  MCP_INBOX_MAX_COMMAND_BYTES,
  MCP_INBOX_MAX_RESULT_BYTES,
  MCP_INBOX_MAX_SNAPSHOT_ENTRIES,
  MCP_INBOX_QUEUE_DEPTH,
  MCP_INBOX_STATUSES,
  isMcpInboxExpiredV1,
  isMcpInboxRequestIdV1,
  isMcpInboxTerminalStatusV1,
  mcpInboxArrivalViewsV1,
  mcpInboxByteLength,
  mcpInboxRunAttributionV1,
  mergeMcpInboxSnapshotV1,
  nextMcpInboxStatusV1,
  parseMcpInboxResultReportV1,
  parseMcpInboxSnapshotV1,
  type McpInboxSnapshotEntryV1,
  type McpInboxStatusV1,
} from './mcpInboxProtocol';

function entry(id: string, receivedAt = 1_000, expiresAt = 601_000): McpInboxSnapshotEntryV1 {
  return {
    command: 'get-status',
    commandJson: '{"command":"get-status"}',
    expiresAt,
    id,
    receivedAt,
  };
}

function snapshot(entries: readonly McpInboxSnapshotEntryV1[], generatedAt = 1_000) {
  return { entries: [...entries], generatedAt };
}

describe('parseMcpInboxSnapshotV1', () => {
  it('accepts a well-formed snapshot and freezes it', () => {
    const result = parseMcpInboxSnapshotV1(snapshot([entry('abcdefgh')]));

    expect(result.code).toBeNull();
    expect(result.value?.entries).toHaveLength(1);
    expect(Object.isFrozen(result.value)).toBe(true);
    expect(Object.isFrozen(result.value?.entries[0])).toBe(true);
  });

  it('refuses unknown fields rather than ignoring them', () => {
    expect(parseMcpInboxSnapshotV1({ entries: [], extra: 1, generatedAt: 1 }).code).toBe('invalid-request');
    expect(parseMcpInboxSnapshotV1(snapshot([{ ...entry('abcdefgh'), sessionId: 'x' } as unknown as McpInboxSnapshotEntryV1])).code)
      .toBe('invalid-request');
  });

  it('refuses wrong types without coercing them', () => {
    expect(parseMcpInboxSnapshotV1(null).code).toBe('invalid-request');
    expect(parseMcpInboxSnapshotV1([]).code).toBe('invalid-request');
    expect(parseMcpInboxSnapshotV1('{"entries":[]}').code).toBe('invalid-request');
    expect(parseMcpInboxSnapshotV1({ entries: {}, generatedAt: 1 }).code).toBe('invalid-request');
    expect(parseMcpInboxSnapshotV1({ entries: [], generatedAt: '1' }).code).toBe('invalid-request');
    expect(parseMcpInboxSnapshotV1({ entries: [], generatedAt: 1.5 }).code).toBe('invalid-request');
    expect(parseMcpInboxSnapshotV1({ entries: [], generatedAt: -1 }).code).toBe('invalid-request');
  });

  it('refuses a prototype-polluted or accessor-backed record', () => {
    const accessor = { entries: [], generatedAt: 1 };
    Object.defineProperty(accessor, 'entries', { enumerable: true, get: () => [] });

    expect(parseMcpInboxSnapshotV1(accessor).code).toBe('invalid-request');
    expect(parseMcpInboxSnapshotV1(Object.assign(Object.create({ poisoned: true }), { entries: [], generatedAt: 1 })).code)
      .toBe('invalid-request');
  });

  it('refuses one bad entry by refusing the whole snapshot', () => {
    expect(parseMcpInboxSnapshotV1(snapshot([entry('abcdefgh'), { ...entry('ijklmnop'), command: '' }])).code)
      .toBe('invalid-request');
    expect(parseMcpInboxSnapshotV1(snapshot([{ ...entry('abcdefgh'), expiresAt: 0 }])).code).toBe('invalid-request');
    expect(parseMcpInboxSnapshotV1(snapshot([{ ...entry('abcdefgh'), id: 'no' }])).code).toBe('invalid-request');
  });

  it('refuses duplicate ids', () => {
    expect(parseMcpInboxSnapshotV1(snapshot([entry('abcdefgh'), entry('abcdefgh')])).code).toBe('invalid-request');
  });

  it('refuses more entries than the queue depth', () => {
    const entries = Array.from({ length: MCP_INBOX_QUEUE_DEPTH + 1 }, (_, index) => entry('id000000' + index.toString()));

    expect(parseMcpInboxSnapshotV1(snapshot(entries)).code).toBe('queue-full');
  });

  it('refuses an oversized command body without truncating it', () => {
    const oversized = { ...entry('abcdefgh'), commandJson: 'x'.repeat(MCP_INBOX_MAX_COMMAND_BYTES + 1) };

    expect(parseMcpInboxSnapshotV1(snapshot([oversized])).code).toBe('invalid-request');
  });
});

describe('parseMcpInboxResultReportV1', () => {
  it('accepts a completed report with result text', () => {
    const result = parseMcpInboxResultReportV1({ id: 'abcdefgh', outcome: 'completed', resultText: 'ok' });

    expect(result.code).toBeNull();
    expect(result.value).toEqual({ id: 'abcdefgh', outcome: 'completed', resultText: 'ok' });
  });

  it('accepts a dismissal with no result text', () => {
    expect(parseMcpInboxResultReportV1({ id: 'abcdefgh', outcome: 'dismissed' }).value)
      .toEqual({ id: 'abcdefgh', outcome: 'dismissed' });
  });

  it('refuses an unknown outcome, unknown field, or bad id', () => {
    expect(parseMcpInboxResultReportV1({ id: 'abcdefgh', outcome: 'expired' }).code).toBe('invalid-request');
    expect(parseMcpInboxResultReportV1({ id: 'abcdefgh', outcome: 'completed', pixels: 'x' }).code).toBe('invalid-request');
    expect(parseMcpInboxResultReportV1({ id: '', outcome: 'completed' }).code).toBe('invalid-request');
    expect(parseMcpInboxResultReportV1({ id: 'abcdefgh', outcome: 'completed', resultText: 12 }).code).toBe('invalid-request');
  });

  it('refuses an oversized result rather than storing a prefix', () => {
    const result = parseMcpInboxResultReportV1({
      id: 'abcdefgh',
      outcome: 'completed',
      resultText: 'x'.repeat(MCP_INBOX_MAX_RESULT_BYTES + 1),
    });

    expect(result.code).toBe('result-too-large');
    expect(result.value).toBeNull();
  });

  it('measures the cap in UTF-8 bytes, not characters', () => {
    expect(mcpInboxByteLength('é')).toBe(2);
    expect(mcpInboxByteLength('😀')).toBe(4);

    const atCap = '😀'.repeat(MCP_INBOX_MAX_RESULT_BYTES / 4);
    const overCap = atCap + '😀';

    // A character count would pass both; a byte count refuses the second.
    expect(overCap.length).toBeLessThan(MCP_INBOX_MAX_RESULT_BYTES);
    expect(parseMcpInboxResultReportV1({ id: 'abcdefgh', outcome: 'completed', resultText: atCap }).code).toBeNull();
    expect(parseMcpInboxResultReportV1({ id: 'abcdefgh', outcome: 'completed', resultText: overCap }).code)
      .toBe('result-too-large');
  });
});

describe('isMcpInboxRequestIdV1', () => {
  it('checks the type before the pattern so nothing is coerced', () => {
    expect(isMcpInboxRequestIdV1('abcdefgh')).toBe(true);
    expect(isMcpInboxRequestIdV1('abcdefg')).toBe(false);
    expect(isMcpInboxRequestIdV1('x'.repeat(65))).toBe(false);
    expect(isMcpInboxRequestIdV1('has space')).toBe(false);
    expect(isMcpInboxRequestIdV1(12345678)).toBe(false);
    expect(isMcpInboxRequestIdV1({ toString: () => 'abcdefgh' })).toBe(false);
    expect(isMcpInboxRequestIdV1(null)).toBe(false);
  });
});

describe('nextMcpInboxStatusV1', () => {
  it('moves queued work only to delivered, cancelled, or expired', () => {
    expect(nextMcpInboxStatusV1('queued', 'deliver')).toBe('delivered');
    expect(nextMcpInboxStatusV1('queued', 'cancel')).toBe('cancelled');
    expect(nextMcpInboxStatusV1('queued', 'expire')).toBe('expired');
    expect(nextMcpInboxStatusV1('queued', 'complete')).toBeNull();
    expect(nextMcpInboxStatusV1('queued', 'dismiss')).toBeNull();
  });

  it('completes or dismisses only work the operator saw', () => {
    expect(nextMcpInboxStatusV1('delivered', 'complete')).toBe('completed');
    expect(nextMcpInboxStatusV1('delivered', 'dismiss')).toBe('dismissed');
    expect(nextMcpInboxStatusV1('delivered', 'deliver')).toBe('delivered');
  });

  it('withdraws not-yet-run work whether or not the operator has seen it', () => {
    expect(nextMcpInboxStatusV1('delivered', 'cancel')).toBe('cancelled');
    expect(nextMcpInboxStatusV1('completed', 'cancel')).toBeNull();
  });

  it('never moves a terminal status again', () => {
    for (const status of MCP_INBOX_STATUSES) {
      if (!isMcpInboxTerminalStatusV1(status)) continue;
      for (const transition of ['deliver', 'complete', 'dismiss', 'cancel', 'expire'] as const) {
        expect(nextMcpInboxStatusV1(status, transition)).toBeNull();
      }
    }
  });

  it('treats exactly four statuses as terminal', () => {
    const terminal = MCP_INBOX_STATUSES.filter((status: McpInboxStatusV1) => isMcpInboxTerminalStatusV1(status));

    expect([...terminal]).toEqual(['completed', 'dismissed', 'cancelled', 'expired']);
  });
});

describe('mergeMcpInboxSnapshotV1', () => {
  const now = () => 2_000;

  it('dedupes by id and keeps first-seen identity', () => {
    const known = [entry('abcdefgh')];
    const merged = mergeMcpInboxSnapshotV1(known, snapshot([entry('abcdefgh'), entry('ijklmnop')]), { now });

    expect(merged).toHaveLength(2);
    expect(merged[0]).toBe(known[0]);
  });

  it('is idempotent across repeated polls', () => {
    const first = mergeMcpInboxSnapshotV1([], snapshot([entry('abcdefgh')]), { now });
    const second = mergeMcpInboxSnapshotV1(first, snapshot([entry('abcdefgh')]), { now });

    expect(second).toEqual(first);
    expect(second[0]).toBe(first[0]);
  });

  it('drops entries the snapshot no longer lists', () => {
    const merged = mergeMcpInboxSnapshotV1([entry('abcdefgh')], snapshot([entry('ijklmnop')]), { now });

    expect(merged.map((item) => item.id)).toEqual(['ijklmnop']);
  });

  it('drops entries the operator dismissed locally', () => {
    const merged = mergeMcpInboxSnapshotV1([], snapshot([entry('abcdefgh')]), { dismissed: ['abcdefgh'], now });

    expect(merged).toHaveLength(0);
  });

  it('drops expired entries using the injected clock', () => {
    const expiring = entry('abcdefgh', 1_000, 5_000);

    expect(mergeMcpInboxSnapshotV1([], snapshot([expiring]), { now: () => 4_999 })).toHaveLength(1);
    expect(mergeMcpInboxSnapshotV1([], snapshot([expiring]), { now: () => 5_000 })).toHaveLength(0);
    expect(isMcpInboxExpiredV1(expiring, 5_000)).toBe(true);
  });

  it('never returns more than the snapshot cap and freezes its output', () => {
    const entries = Array.from({ length: MCP_INBOX_MAX_SNAPSHOT_ENTRIES }, (_, index) => entry('id000000' + index.toString()));
    const merged = mergeMcpInboxSnapshotV1([], snapshot(entries), { now });

    expect(merged).toHaveLength(MCP_INBOX_MAX_SNAPSHOT_ENTRIES);
    expect(Object.isFrozen(merged)).toBe(true);
  });
});

describe('mcpInboxArrivalViewsV1', () => {
  it('renders a frozen view-model with a human expiry label', () => {
    const views = mcpInboxArrivalViewsV1([entry('abcdefgh', 0, 600_000)], { now: () => 0 });

    expect(views).toHaveLength(1);
    expect(views[0]).toEqual({
      command: 'get-status',
      commandJson: '{"command":"get-status"}',
      expiresInLabel: 'Expires in 10 minutes',
      id: 'abcdefgh',
    });
    expect(Object.isFrozen(views)).toBe(true);
    expect(Object.isFrozen(views[0])).toBe(true);
  });

  it('degrades the label through minutes, seconds, and now', () => {
    const one = mcpInboxArrivalViewsV1([entry('abcdefgh', 0, 60_000)], { now: () => 0 });
    const seconds = mcpInboxArrivalViewsV1([entry('abcdefgh', 0, 30_000)], { now: () => 0 });
    const done = mcpInboxArrivalViewsV1([entry('abcdefgh', 0, 30_000)], { now: () => 30_000 });

    expect(one[0].expiresInLabel).toBe('Expires in 1 minute');
    expect(seconds[0].expiresInLabel).toBe('Expires in 30 seconds');
    expect(done[0].expiresInLabel).toBe('Expiring now');
  });
});

describe('mcpInboxRunAttributionV1', () => {
  const loaded = { commandJson: '{"command":"get-status"}', id: 'abcdefgh' };
  const arrivals = [entry('abcdefgh')];

  it('attributes a run to the arrival that is loaded, parked, and verbatim in the textarea', () => {
    const attribution = mcpInboxRunAttributionV1({
      arrivals,
      commandText: loaded.commandJson,
      loaded,
    });

    expect(attribution).toEqual(loaded);
    expect(Object.isFrozen(attribution)).toBe(true);
  });

  it('attributes nothing when no arrival is loaded', () => {
    expect(mcpInboxRunAttributionV1({ arrivals, commandText: loaded.commandJson, loaded: null })).toBeNull();
  });

  it('attributes nothing once the textarea no longer holds the arrival verbatim', () => {
    expect(mcpInboxRunAttributionV1({ arrivals, commandText: '{"command":"list-projects"}', loaded })).toBeNull();
    expect(mcpInboxRunAttributionV1({ arrivals, commandText: loaded.commandJson + ' ', loaded })).toBeNull();
    expect(mcpInboxRunAttributionV1({ arrivals, commandText: '', loaded })).toBeNull();
  });

  it('attributes nothing once the arrival has left the inbox', () => {
    expect(mcpInboxRunAttributionV1({ arrivals: [], commandText: loaded.commandJson, loaded })).toBeNull();
    expect(mcpInboxRunAttributionV1({
      arrivals: [entry('ijklmnop')],
      commandText: loaded.commandJson,
      loaded,
    })).toBeNull();
  });

  it('checks the command text type before comparing, so nothing is coerced into a match', () => {
    expect(mcpInboxRunAttributionV1({
      arrivals,
      commandText: { toString: () => loaded.commandJson } as unknown as string,
      loaded,
    })).toBeNull();
  });
});
