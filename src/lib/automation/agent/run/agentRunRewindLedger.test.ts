import { describe, expect, it } from 'vitest';

import { canonicalStableJson } from '@/lib/automation/core/index';
import {
  AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET,
  MAX_AGENT_RUN_HISTORY_ENTRY_BYTES,
} from './agentRunHistoryStore';
import { MAX_AGENT_MUTATIONS } from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_RUN_REWIND_LEDGER_VERSION,
  MAX_AGENT_RUN_REWIND_CHECKPOINTS,
  agentRunRewindPageSessionIdV1,
  buildAgentRunRewindLedgerV1,
  parseAgentRunRewindLedgerV1,
  proveAgentRunRewindLedgerV1,
  truncateAgentRunRewindLedgerV1,
  type AgentRunRewindCheckpointV1,
  type AgentRunRewindLedgerV1,
  type AgentRunRewindObservationV1,
} from './agentRunRewindLedger';

const SESSION = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const OTHER_SESSION = 'ffffffff-bbbb-cccc-dddd-eeeeeeeeeeee';

function checkpoints(count: number): AgentRunRewindCheckpointV1[] {
  const rows: AgentRunRewindCheckpointV1[] = [];
  for (let index = 0; index < count; index += 1) {
    rows.push({
      actionId: `action-${index}`,
      tool: 'gimpshop.add_adjustment',
      revisionBefore: 5 + index,
      revisionAfter: 6 + index,
      undoCommandId: `agent-history-${index + 1}`,
    });
  }
  return rows;
}

function ledger(count = 3): AgentRunRewindLedgerV1 {
  const built = buildAgentRunRewindLedgerV1({
    pageSessionId: SESSION,
    documentId: 'doc-1',
    generation: 0,
    checkpoints: checkpoints(count),
    undoDepthAfterFirstMutation: 4,
  });
  if (!built) throw new Error('expected a ledger');
  return built;
}

function observation(
  overrides: Partial<AgentRunRewindObservationV1> = {},
  count = 3,
): AgentRunRewindObservationV1 {
  return {
    pageSessionId: SESSION,
    documentId: 'doc-1',
    generation: 0,
    epoch: 11,
    topUndoCommandIds: checkpoints(count).map((entry) => entry.undoCommandId),
    ...overrides,
  };
}

describe('agentRunRewindPageSessionIdV1', () => {
  it('mints one stable nonce per page session', () => {
    const first = agentRunRewindPageSessionIdV1();
    expect(first).not.toBeNull();
    expect(typeof first).toBe('string');
    expect(first!.length).toBeGreaterThanOrEqual(16);
    expect(agentRunRewindPageSessionIdV1()).toBe(first);
  });
});

describe('buildAgentRunRewindLedgerV1', () => {
  it('builds a frozen ledger and offers at most mutations-plus-one checkpoints', () => {
    expect(MAX_AGENT_RUN_REWIND_CHECKPOINTS).toBe(MAX_AGENT_MUTATIONS + 1);
    // ADR 0022: the ceiling admits an approved 8-mutation plan run's rewind.
    expect(MAX_AGENT_RUN_REWIND_CHECKPOINTS).toBe(9);
    const built = ledger(4);
    expect(built.version).toBe(AGENT_RUN_REWIND_LEDGER_VERSION);
    expect(built.rewoundToIndex).toBeNull();
    expect(built.checkpoints).toHaveLength(4);
    expect(Object.isFrozen(built)).toBe(true);
    expect(Object.isFrozen(built.checkpoints)).toBe(true);
  });

  it('refuses to persist without a page-session nonce', () => {
    expect(
      buildAgentRunRewindLedgerV1({
        pageSessionId: null,
        documentId: 'doc-1',
        generation: 0,
        checkpoints: checkpoints(1),
        undoDepthAfterFirstMutation: 1,
      }),
    ).toBeNull();
  });

  it('refuses malformed, oversized, duplicate, or non-contiguous checkpoints', () => {
    const base = {
      pageSessionId: SESSION,
      documentId: 'doc-1',
      generation: 0,
      undoDepthAfterFirstMutation: 1,
    };
    expect(buildAgentRunRewindLedgerV1({ ...base, checkpoints: [] })).toBeNull();
    expect(
      buildAgentRunRewindLedgerV1({ ...base, checkpoints: checkpoints(MAX_AGENT_MUTATIONS + 1) }),
    ).toBeNull();
    const duplicate = checkpoints(2);
    duplicate[1] = { ...duplicate[1]!, actionId: duplicate[0]!.actionId };
    expect(buildAgentRunRewindLedgerV1({ ...base, checkpoints: duplicate })).toBeNull();
    const gap = checkpoints(2);
    gap[1] = { ...gap[1]!, revisionBefore: 99, revisionAfter: 100 };
    expect(buildAgentRunRewindLedgerV1({ ...base, checkpoints: gap })).toBeNull();
    const badTool = checkpoints(1);
    badTool[0] = { ...badTool[0]!, tool: 'gimpshop.definitely_not_a_tool' };
    expect(buildAgentRunRewindLedgerV1({ ...base, checkpoints: badTool })).toBeNull();
    const badCommand = checkpoints(1);
    badCommand[0] = { ...badCommand[0]!, undoCommandId: 'Sharpen layer' };
    expect(buildAgentRunRewindLedgerV1({ ...base, checkpoints: badCommand })).toBeNull();
  });
});

describe('the persisted row carries nothing but bounded identity', () => {
  it('encodes exactly the allowlisted keys and no content', () => {
    const encoded = JSON.parse(canonicalStableJson(ledger(4), AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET)) as Record<string, unknown>;
    expect(Object.keys(encoded).sort()).toEqual(
      [
        'checkpoints',
        'documentId',
        'generation',
        'pageSessionId',
        'rewoundToIndex',
        'undoDepthAfterFirstMutation',
        'version',
      ].sort(),
    );
    for (const row of encoded.checkpoints as readonly Record<string, unknown>[]) {
      expect(Object.keys(row).sort()).toEqual(
        ['actionId', 'revisionAfter', 'revisionBefore', 'tool', 'undoCommandId'].sort(),
      );
    }
    // Nothing that could be goal text, a pixel, a path, a label, or model output.
    const text = canonicalStableJson(ledger(4), AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET);
    for (const forbidden of ['goal', 'label', 'intent', 'expectation', 'data:', '/', '\\']) {
      expect(text.includes(forbidden)).toBe(false);
    }
  });

  it('stays far inside the history entry byte budget at the four-mutation cap', () => {
    const bytes = new TextEncoder().encode(
      canonicalStableJson(ledger(4), AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET),
    ).length;
    expect(bytes).toBeLessThan(1_024);
    expect(bytes).toBeLessThan(MAX_AGENT_RUN_HISTORY_ENTRY_BYTES);
  });
});

describe('parseAgentRunRewindLedgerV1', () => {
  it('round-trips deterministically through canonical JSON', () => {
    const original = ledger(4);
    const decoded = parseAgentRunRewindLedgerV1(JSON.parse(canonicalStableJson(original, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET)));
    expect(decoded).toEqual(original);
    expect(canonicalStableJson(decoded!, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET)).toBe(canonicalStableJson(original, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET));
    expect(
      parseAgentRunRewindLedgerV1(JSON.parse(canonicalStableJson(original, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET))),
    ).not.toBeNull();
  });

  it('round-trips a truncated ledger, keeping the depth base unchanged', () => {
    const truncated = truncateAgentRunRewindLedgerV1(ledger(4), 2);
    expect(truncated).not.toBeNull();
    expect(truncated!.checkpoints).toHaveLength(2);
    expect(truncated!.rewoundToIndex).toBe(2);
    expect(truncated!.undoDepthAfterFirstMutation).toBe(4);
    expect(parseAgentRunRewindLedgerV1(JSON.parse(canonicalStableJson(truncated!, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET)))).toEqual(
      truncated,
    );
    // A rewind to checkpoint 0 leaves nothing to offer.
    expect(truncateAgentRunRewindLedgerV1(ledger(4), 0)).toBeNull();
    expect(truncateAgentRunRewindLedgerV1(ledger(4), 5)).toBeNull();
  });

  it('fails closed on any shape that is not exactly the documented record', () => {
    const good = JSON.parse(canonicalStableJson(ledger(2), AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET)) as Record<string, unknown>;
    expect(parseAgentRunRewindLedgerV1(null)).toBeNull();
    expect(parseAgentRunRewindLedgerV1('nope')).toBeNull();
    expect(parseAgentRunRewindLedgerV1([])).toBeNull();
    expect(parseAgentRunRewindLedgerV1({ ...good, version: 'agent-run-rewind-ledger-v2' })).toBeNull();
    expect(parseAgentRunRewindLedgerV1({ ...good, extra: 1 })).toBeNull();
    const { pageSessionId: _dropped, ...missing } = good;
    expect(parseAgentRunRewindLedgerV1(missing)).toBeNull();
    expect(parseAgentRunRewindLedgerV1({ ...good, pageSessionId: 'short' })).toBeNull();
    expect(parseAgentRunRewindLedgerV1({ ...good, generation: -1 })).toBeNull();
    expect(parseAgentRunRewindLedgerV1({ ...good, generation: '0' })).toBeNull();
    expect(parseAgentRunRewindLedgerV1({ ...good, rewoundToIndex: 9 })).toBeNull();
    expect(parseAgentRunRewindLedgerV1({ ...good, checkpoints: 'nope' })).toBeNull();
    expect(parseAgentRunRewindLedgerV1({ ...good, checkpoints: [{ actionId: 'action-0' }] })).toBeNull();
    expect(parseAgentRunRewindLedgerV1({ version: 1 })).toBeNull();
    // `rewoundToIndex` is load-bearing: it must equal the number of checkpoints
    // that remain, so a row claiming a rewind to 2 while offering four
    // checkpoints refuses instead of being offered as a full four-step rewind.
    const rewound = JSON.parse(
      canonicalStableJson(ledger(4), AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET),
    ) as Record<string, unknown>;
    expect(parseAgentRunRewindLedgerV1({ ...rewound, rewoundToIndex: 2 })).toBeNull();
    expect(parseAgentRunRewindLedgerV1({ ...rewound, rewoundToIndex: 4 })).not.toBeNull();
    expect(parseAgentRunRewindLedgerV1({ ...good, rewoundToIndex: 1 })).toBeNull();
    expect(parseAgentRunRewindLedgerV1({ ...good, rewoundToIndex: 2 })).not.toBeNull();
  });
});

describe('proveAgentRunRewindLedgerV1', () => {
  it('proves a live ledger and re-anchors the epoch instead of restoring one', () => {
    const proof = proveAgentRunRewindLedgerV1(ledger(3), observation());
    expect(proof.ok).toBe(true);
    if (!proof.ok) throw new Error('expected a proof');
    expect(proof.run.fence).toEqual({ documentId: 'doc-1', epoch: 11, generation: 0 });
    expect(proof.run.firstMutationActionId).toBe('action-0');
    expect(proof.run.lastMutationActionId).toBe('action-2');
    expect(proof.undoDepthAfterFirstMutation).toBe(4);
    expect(proof.ledger).toEqual([
      { actionId: 'action-0', revisionBefore: 5, revisionAfter: 6, tool: 'gimpshop.add_adjustment', sideEffect: 'mutation' },
      { actionId: 'action-1', revisionBefore: 6, revisionAfter: 7, tool: 'gimpshop.add_adjustment', sideEffect: 'mutation' },
      { actionId: 'action-2', revisionBefore: 7, revisionAfter: 8, tool: 'gimpshop.add_adjustment', sideEffect: 'mutation' },
    ]);
    expect(Object.isFrozen(proof)).toBe(true);
  });

  it('refuses a foreign page session FIRST, before any identity arithmetic', () => {
    // The hazard this ordering exists for: after a reload the generation map
    // restarts at 0 and sessionRecovery restores the same id and revision, so
    // every other fence would match. Everything below is otherwise valid.
    const foreign = proveAgentRunRewindLedgerV1(
      ledger(3),
      observation({ pageSessionId: OTHER_SESSION }),
    );
    expect(foreign).toEqual({ ok: false, reason: 'checkpoint-ledger-foreign-session' });
    expect(
      proveAgentRunRewindLedgerV1(ledger(3), observation({ pageSessionId: null })),
    ).toEqual({ ok: false, reason: 'checkpoint-ledger-foreign-session' });
    // Even with every other fence simultaneously wrong, the session code wins.
    expect(
      proveAgentRunRewindLedgerV1(
        ledger(3),
        observation({
          pageSessionId: OTHER_SESSION,
          documentId: 'doc-2',
          generation: 9,
          topUndoCommandIds: [],
        }),
      ),
    ).toEqual({ ok: false, reason: 'checkpoint-ledger-foreign-session' });
  });

  it('refuses a different document, a different generation, or a lying observation', () => {
    expect(proveAgentRunRewindLedgerV1(ledger(3), observation({ documentId: 'doc-2' }))).toEqual({
      ok: false,
      reason: 'document-identity-changed',
    });
    expect(proveAgentRunRewindLedgerV1(ledger(3), observation({ documentId: null }))).toEqual({
      ok: false,
      reason: 'document-identity-changed',
    });
    expect(proveAgentRunRewindLedgerV1(ledger(3), observation({ generation: 1 }))).toEqual({
      ok: false,
      reason: 'document-generation-changed',
    });
    expect(proveAgentRunRewindLedgerV1(ledger(3), observation({ generation: null }))).toEqual({
      ok: false,
      reason: 'checkpoint-ledger-unproven',
    });
    expect(proveAgentRunRewindLedgerV1(ledger(3), observation({ epoch: -1 }))).toEqual({
      ok: false,
      reason: 'checkpoint-ledger-unproven',
    });
  });

  it('refuses when the live commands are not the ones the run pushed', () => {
    // The page-reload shape: the minting WeakMap is empty, so every live
    // command mints a fresh id and nothing matches.
    expect(
      proveAgentRunRewindLedgerV1(
        ledger(3),
        observation({ topUndoCommandIds: ['agent-history-9', 'agent-history-10', 'agent-history-11'] }),
      ),
    ).toEqual({ ok: false, reason: 'checkpoint-ledger-unproven' });
    expect(
      proveAgentRunRewindLedgerV1(ledger(3), observation({ topUndoCommandIds: [] })),
    ).toEqual({ ok: false, reason: 'checkpoint-ledger-unproven' });
    // Order matters: the same ids in a different order are not a proof.
    expect(
      proveAgentRunRewindLedgerV1(
        ledger(3),
        observation({ topUndoCommandIds: ['agent-history-2', 'agent-history-1', 'agent-history-3'] }),
      ),
    ).toEqual({ ok: false, reason: 'checkpoint-ledger-unproven' });
  });

  it('proves a truncated ledger against the shallower live stack', () => {
    const truncated = truncateAgentRunRewindLedgerV1(ledger(3), 2)!;
    const proof = proveAgentRunRewindLedgerV1(
      truncated,
      observation({ topUndoCommandIds: ['agent-history-1', 'agent-history-2'] }),
    );
    expect(proof.ok).toBe(true);
    if (!proof.ok) throw new Error('expected a proof');
    expect(proof.ledger).toHaveLength(2);
    expect(proof.run.lastMutationActionId).toBe('action-1');
  });

  it('never throws on a type-lying observation', () => {
    const prove = proveAgentRunRewindLedgerV1 as (
      value: AgentRunRewindLedgerV1,
      observed: unknown,
    ) => { ok: boolean; reason?: string };
    for (const lie of [null, undefined, 'nope', 42, []]) {
      expect(() => prove(ledger(2), lie)).not.toThrow();
    }
    expect(
      prove(ledger(2), { ...observation({}, 2), topUndoCommandIds: 'agent-history-1' }),
    ).toEqual({ ok: false, reason: 'checkpoint-ledger-unproven' });
  });
});
