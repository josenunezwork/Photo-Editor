import { describe, expect, it } from 'vitest';

import { AGENT_OPERATION_CLASS_IDS_V1 } from './operation/agentOperationAllowlist';
import {
  AGENT_TASTE_LEDGER_KIND_V1,
  AGENT_TASTE_LEDGER_SCHEMA_V1,
  AGENT_TASTE_MIN_SAMPLE_V1,
  EMPTY_AGENT_TASTE_LEDGER_V1,
  MAX_AGENT_TASTE_COUNT_V1,
  agentTasteDirectionV1,
  agentTasteStrengthLeanV1,
  parseAgentTasteLedgerTextV1,
  recordAgentTasteStrengthPickV1,
  recordAgentTasteVerdictV1,
  serializeAgentTasteLedgerV1,
  type AgentTasteLedgerV1,
  type AgentTasteVerdictV1,
} from './agentTasteLedger';

function documentText(rows: readonly unknown[], overrides?: Record<string, unknown>): string {
  return JSON.stringify({
    schemaVersion: AGENT_TASTE_LEDGER_SCHEMA_V1,
    kind: AGENT_TASTE_LEDGER_KIND_V1,
    rows,
    ...(overrides ?? {}),
  });
}

function rawRow(overrides?: Record<string, unknown>): Record<string, unknown> {
  return {
    operationClass: 'photo-actions',
    kept: 1,
    undone: 0,
    picks50: 0,
    picks100: 0,
    picks150: 0,
    ...(overrides ?? {}),
  };
}

function recordVerdicts(
  ledger: AgentTasteLedgerV1 | null,
  operationClass: string,
  verdict: AgentTasteVerdictV1,
  times: number,
): AgentTasteLedgerV1 {
  let next = ledger ?? EMPTY_AGENT_TASTE_LEDGER_V1;
  for (let index = 0; index < times; index += 1) {
    next = recordAgentTasteVerdictV1(next, operationClass, verdict);
  }
  return next;
}

describe('taste ledger document (criterion 1: closed and numeric)', () => {
  it('serializes a fully-populated ledger to closed-vocabulary integers only', () => {
    let ledger = EMPTY_AGENT_TASTE_LEDGER_V1;
    for (const operationClass of AGENT_OPERATION_CLASS_IDS_V1) {
      ledger = recordAgentTasteVerdictV1(ledger, operationClass, 'kept');
      ledger = recordAgentTasteVerdictV1(ledger, operationClass, 'undone');
      ledger = recordAgentTasteStrengthPickV1(ledger, operationClass, 50);
      ledger = recordAgentTasteStrengthPickV1(ledger, operationClass, 100);
      ledger = recordAgentTasteStrengthPickV1(ledger, operationClass, 150);
    }
    expect(ledger.rows).toHaveLength(AGENT_OPERATION_CLASS_IDS_V1.length);
    const serialized = serializeAgentTasteLedgerV1(ledger);
    expect(serialized).toMatch(/^[-0-9a-zA-Z_":,{}[\] ]+$/);
    // The closed operation-class vocabulary itself contains 'layer' and
    // 'document' ('layer-stack', 'inspect-document', ...), so the forbidden
    // substrings are asserted on the serialization with every closed id
    // removed: nothing outside the closed vocabulary may carry them.
    const outsideClosedVocabulary = AGENT_OPERATION_CLASS_IDS_V1.reduce(
      (text, id) => text.split('"' + id + '"').join('""'),
      serialized,
    );
    for (const forbidden of ['goal', 'prompt', 'layer', 'document', 'run-', 'action-', 'sha256']) {
      expect(outsideClosedVocabulary).not.toContain(forbidden);
    }
  });

  it('round-trips through serialize and parse', () => {
    let ledger = recordVerdicts(null, 'photo-actions', 'kept', 3);
    ledger = recordVerdicts(ledger, 'layer-stack', 'undone', 2);
    ledger = recordAgentTasteStrengthPickV1(ledger, 'photo-actions', 150);
    const reparsed = parseAgentTasteLedgerTextV1(serializeAgentTasteLedgerV1(ledger));
    expect(reparsed).toEqual(ledger);
  });

  it('keeps rows in the canonical class order regardless of recording order', () => {
    // 'open-save' sits after 'inspect-document' in AGENT_OPERATION_CLASS_IDS_V1.
    const lateFirst = recordAgentTasteVerdictV1(
      recordAgentTasteVerdictV1(null, 'open-save', 'kept'),
      'inspect-document',
      'undone',
    );
    expect(lateFirst.rows.map((row) => row.operationClass)).toEqual([
      'inspect-document',
      'open-save',
    ]);
    const earlyFirst = recordAgentTasteVerdictV1(
      recordAgentTasteVerdictV1(null, 'inspect-document', 'undone'),
      'open-save',
      'kept',
    );
    expect(earlyFirst).toEqual(lateFirst);
  });

  it('is deep-frozen and never mutates its input', () => {
    const before = recordVerdicts(null, 'photo-actions', 'kept', 2);
    const after = recordAgentTasteVerdictV1(before, 'photo-actions', 'undone');
    expect(Object.isFrozen(after)).toBe(true);
    expect(Object.isFrozen(after.rows)).toBe(true);
    expect(after.rows.every((row) => Object.isFrozen(row))).toBe(true);
    expect(before.rows[0]?.kept).toBe(2);
    expect(before.rows[0]?.undone).toBe(0);
    expect(after.rows[0]?.undone).toBe(1);
  });

  it('drops an unknown operation class by returning the same reference', () => {
    const ledger = recordVerdicts(null, 'photo-actions', 'kept', 1);
    expect(recordAgentTasteVerdictV1(ledger, 'watercolor', 'kept')).toBe(ledger);
    expect(recordAgentTasteVerdictV1(ledger, 42, 'undone')).toBe(ledger);
    expect(recordAgentTasteStrengthPickV1(ledger, 'watercolor', 100)).toBe(ledger);
  });

  it('drops a strength pick outside the closed {50, 100, 150} triple', () => {
    const ledger = recordVerdicts(null, 'photo-actions', 'kept', 1);
    expect(recordAgentTasteStrengthPickV1(ledger, 'photo-actions', 75)).toBe(ledger);
    expect(recordAgentTasteStrengthPickV1(ledger, 'photo-actions', '100')).toBe(ledger);
    const picked = recordAgentTasteStrengthPickV1(ledger, 'photo-actions', 150);
    expect(picked.rows[0]?.picks150).toBe(1);
  });
});

describe('taste ledger parse (criterion 2: reject, never coerce)', () => {
  it('rejects an unknown operation class', () => {
    expect(parseAgentTasteLedgerTextV1(documentText([rawRow({ operationClass: 'watercolor' })])))
      .toBeNull();
  });

  it('rejects a negative count', () => {
    expect(parseAgentTasteLedgerTextV1(documentText([rawRow({ undone: -1 })]))).toBeNull();
  });

  it('rejects a non-integer count', () => {
    expect(parseAgentTasteLedgerTextV1(documentText([rawRow({ kept: 1.5 })]))).toBeNull();
  });

  it('rejects a count above the saturating cap', () => {
    expect(
      parseAgentTasteLedgerTextV1(
        documentText([rawRow({ kept: MAX_AGENT_TASTE_COUNT_V1 + 1 })]),
      ),
    ).toBeNull();
  });

  it('rejects a duplicated class row', () => {
    expect(parseAgentTasteLedgerTextV1(documentText([rawRow(), rawRow()]))).toBeNull();
  });

  it('rejects a wrong schemaVersion', () => {
    expect(
      parseAgentTasteLedgerTextV1(documentText([rawRow()], { schemaVersion: 2 })),
    ).toBeNull();
  });

  it('rejects a wrong kind, non-JSON, a non-string, and a non-array rows field', () => {
    expect(parseAgentTasteLedgerTextV1(documentText([rawRow()], { kind: 'other' }))).toBeNull();
    expect(parseAgentTasteLedgerTextV1('{ not json')).toBeNull();
    expect(parseAgentTasteLedgerTextV1(42)).toBeNull();
    expect(parseAgentTasteLedgerTextV1(null)).toBeNull();
    expect(parseAgentTasteLedgerTextV1(documentText([rawRow()], { rows: {} }))).toBeNull();
  });

  it('rejects any field outside the closed shape, on the envelope and on a row', () => {
    expect(
      parseAgentTasteLedgerTextV1(documentText([rawRow()], { note: 'free text' })),
    ).toBeNull();
    expect(
      parseAgentTasteLedgerTextV1(documentText([rawRow({ goalText: 'free text' })])),
    ).toBeNull();
    expect(parseAgentTasteLedgerTextV1(documentText([rawRow({ kept: '3' })]))).toBeNull();
  });

  it('accepts a valid document and normalizes away all-zero rows', () => {
    const parsed = parseAgentTasteLedgerTextV1(
      documentText([
        rawRow({ operationClass: 'open-save', kept: 2 }),
        rawRow({ operationClass: 'photo-actions', kept: 0, undone: 0 }),
      ]),
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((row) => row.operationClass)).toEqual(['open-save']);
  });
});

describe('taste direction (criterion 3: fences before verdicts)', () => {
  it('reports unknown below the minimum sample of five decisions', () => {
    // Asymmetric on purpose: 3 kept / 1 undone would read net-kept if only
    // the tie guard stood, so this assertion is killed by removing the
    // minimum-sample fence alone — no equivalent mutant over layered guards.
    let ledger = recordVerdicts(null, 'photo-actions', 'kept', 3);
    ledger = recordVerdicts(ledger, 'photo-actions', 'undone', 1);
    expect(ledger.rows[0]?.kept).toBe(3);
    expect(ledger.rows[0]?.undone).toBe(1);
    expect(agentTasteDirectionV1(ledger, 'photo-actions')).toBe('unknown');
  });

  it('reports unknown on a tie, even above the minimum sample', () => {
    let ledger = recordVerdicts(null, 'photo-actions', 'kept', 3);
    ledger = recordVerdicts(ledger, 'photo-actions', 'undone', 3);
    expect(agentTasteDirectionV1(ledger, 'photo-actions')).toBe('unknown');
  });

  it('reports net-undone at 2 kept / 4 undone', () => {
    let ledger = recordVerdicts(null, 'photo-actions', 'kept', 2);
    ledger = recordVerdicts(ledger, 'photo-actions', 'undone', 4);
    expect(agentTasteDirectionV1(ledger, 'photo-actions')).toBe('net-undone');
  });

  it('reports net-kept at 4 kept / 2 undone', () => {
    let ledger = recordVerdicts(null, 'photo-actions', 'kept', 4);
    ledger = recordVerdicts(ledger, 'photo-actions', 'undone', 2);
    expect(agentTasteDirectionV1(ledger, 'photo-actions')).toBe('net-kept');
  });

  it('reports unknown for a null ledger, an absent class, and an unrecorded class', () => {
    expect(agentTasteDirectionV1(null, 'photo-actions')).toBe('unknown');
    expect(agentTasteDirectionV1(EMPTY_AGENT_TASTE_LEDGER_V1, 'photo-actions')).toBe('unknown');
    const ledger = recordVerdicts(null, 'photo-actions', 'undone', AGENT_TASTE_MIN_SAMPLE_V1);
    expect(agentTasteDirectionV1(ledger, 'layer-stack')).toBe('unknown');
    expect(agentTasteDirectionV1(ledger, 'photo-actions')).toBe('net-undone');
  });
});

describe('taste strength lean', () => {
  function pickTimes(
    ledger: AgentTasteLedgerV1 | null,
    scalePercent: 50 | 100 | 150,
    times: number,
  ): AgentTasteLedgerV1 {
    let next = ledger ?? EMPTY_AGENT_TASTE_LEDGER_V1;
    for (let index = 0; index < times; index += 1) {
      next = recordAgentTasteStrengthPickV1(next, 'photo-actions', scalePercent);
    }
    return next;
  }

  it('reports unknown below the minimum sample', () => {
    const ledger = pickTimes(null, 50, AGENT_TASTE_MIN_SAMPLE_V1 - 1);
    expect(agentTasteStrengthLeanV1(ledger, 'photo-actions')).toBe('unknown');
  });

  it('reports unknown when no tier is a strict plurality', () => {
    const ledger = pickTimes(pickTimes(null, 50, 3), 150, 3);
    expect(agentTasteStrengthLeanV1(ledger, 'photo-actions')).toBe('unknown');
  });

  it('maps each strict plurality to its tier word', () => {
    expect(agentTasteStrengthLeanV1(pickTimes(null, 50, 5), 'photo-actions'))
      .toBe('prefers-subtle');
    expect(agentTasteStrengthLeanV1(pickTimes(null, 100, 5), 'photo-actions'))
      .toBe('prefers-proposed');
    expect(agentTasteStrengthLeanV1(pickTimes(null, 150, 5), 'photo-actions'))
      .toBe('prefers-stronger');
    expect(agentTasteStrengthLeanV1(null, 'photo-actions')).toBe('unknown');
  });
});

describe('taste ledger saturation (criterion 4: halve, never clamp)', () => {
  it('floor-halves every counter in the row when a counter at the cap is recorded', () => {
    const atCap = parseAgentTasteLedgerTextV1(
      documentText([
        rawRow({
          kept: MAX_AGENT_TASTE_COUNT_V1,
          undone: 100,
          picks50: 41,
          picks100: 11,
          picks150: 6,
        }),
      ]),
    );
    expect(atCap).not.toBeNull();
    if (atCap === null) return;
    expect(agentTasteDirectionV1(atCap, 'photo-actions')).toBe('net-kept');
    const halved = recordAgentTasteVerdictV1(atCap, 'photo-actions', 'kept');
    expect(halved.rows[0]).toEqual({
      operationClass: 'photo-actions',
      kept: Math.floor(MAX_AGENT_TASTE_COUNT_V1 / 2),
      undone: 50,
      picks50: 20,
      picks100: 5,
      picks150: 3,
    });
    // The direction survives the halving.
    expect(agentTasteDirectionV1(halved, 'photo-actions')).toBe('net-kept');
    // The next recording is an ordinary increment again.
    const next = recordAgentTasteVerdictV1(halved, 'photo-actions', 'kept');
    expect(next.rows[0]?.kept).toBe(Math.floor(MAX_AGENT_TASTE_COUNT_V1 / 2) + 1);
  });

  it('halves on a saturated pick counter too', () => {
    const atCap = parseAgentTasteLedgerTextV1(
      documentText([rawRow({ kept: 8, picks100: MAX_AGENT_TASTE_COUNT_V1 })]),
    );
    expect(atCap).not.toBeNull();
    if (atCap === null) return;
    const halved = recordAgentTasteStrengthPickV1(atCap, 'photo-actions', 100);
    expect(halved.rows[0]?.picks100).toBe(Math.floor(MAX_AGENT_TASTE_COUNT_V1 / 2));
    expect(halved.rows[0]?.kept).toBe(4);
  });
});
