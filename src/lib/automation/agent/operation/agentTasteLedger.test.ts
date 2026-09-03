import { describe, expect, it } from 'vitest';

import { AGENT_OPERATION_CLASS_IDS_V1 } from './agentOperationAllowlist';
import {
  AGENT_TASTE_LEDGER_KIND_V1,
  AGENT_TASTE_LEDGER_KIND_V2,
  AGENT_TASTE_LEDGER_SCHEMA_V1,
  AGENT_TASTE_LEDGER_SCHEMA_V2,
  AGENT_TASTE_MAX_STRENGTH_PERMILLE_V2,
  AGENT_TASTE_MAX_STRENGTH_SUM_PERMILLE_V2,
  AGENT_TASTE_MIN_SAMPLE_V1,
  EMPTY_AGENT_TASTE_LEDGER_V1,
  EMPTY_AGENT_TASTE_LEDGER_V2,
  MAX_AGENT_TASTE_COUNT_V1,
  agentTasteDirectionV1,
  agentTasteDirectionV2,
  agentTasteStrengthLeanV1,
  agentTasteUsualStrengthPermilleV2,
  migrateAgentTasteLedgerV1ToV2,
  parseAgentTasteLedgerTextV1,
  parseAgentTasteLedgerTextV2,
  readAgentTasteLedgerTextV2,
  recordAgentTasteStrengthPermilleV2,
  recordAgentTasteStrengthPickV1,
  recordAgentTasteVerdictV1,
  recordAgentTasteVerdictV2,
  resetAgentTasteStrengthV2,
  serializeAgentTasteLedgerV1,
  serializeAgentTasteLedgerV2,
  type AgentTasteLedgerV1,
  type AgentTasteLedgerV2,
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

// ---------------------------------------------------------------------------
// V2 — the per-mille strength aggregate (CR3)
// ---------------------------------------------------------------------------

function documentTextV2(rows: readonly unknown[], overrides?: Record<string, unknown>): string {
  return JSON.stringify({
    schemaVersion: AGENT_TASTE_LEDGER_SCHEMA_V2,
    kind: AGENT_TASTE_LEDGER_KIND_V2,
    rows,
    ...(overrides ?? {}),
  });
}

function rawRowV2(overrides?: Record<string, unknown>): Record<string, unknown> {
  return {
    operationClass: 'photo-actions',
    kept: 1,
    undone: 0,
    strength: { samples: 0, sumPermille: 0 },
    ...(overrides ?? {}),
  };
}

function withStrength(samples: number, sumPermille: number): AgentTasteLedgerV2 {
  const parsed = parseAgentTasteLedgerTextV2(
    documentTextV2([rawRowV2({ kept: 0, strength: { samples, sumPermille } })]),
  );
  if (parsed === null) throw new Error('expected a valid V2 fixture');
  return parsed;
}

describe('agent taste ledger V2', () => {
  it('records one per-mille strength per class and holds nothing but integers', () => {
    let ledger = recordAgentTasteStrengthPermilleV2(null, 'photo-actions', 1_700);
    ledger = recordAgentTasteStrengthPermilleV2(ledger, 'photo-actions', 0);
    expect(ledger.schemaVersion).toBe(AGENT_TASTE_LEDGER_SCHEMA_V2);
    expect(ledger.kind).toBe(AGENT_TASTE_LEDGER_KIND_V2);
    expect(ledger.rows).toEqual([
      { operationClass: 'photo-actions', kept: 0, undone: 0, strength: { samples: 2, sumPermille: 1_700 } },
    ]);
    // A witnessed 0-per-mille commit is a real sample, not a skipped one.
    expect(ledger.rows[0]!.strength.samples).toBe(2);
  });

  it('drops an unknown class or an out-of-band strength by returning the same reference', () => {
    const base = recordAgentTasteStrengthPermilleV2(null, 'photo-actions', 1_000);
    for (const bad of [-1, 2_001, 1.5, Number.NaN, '1000', null, undefined, true]) {
      expect(recordAgentTasteStrengthPermilleV2(base, 'photo-actions', bad)).toBe(base);
    }
    expect(recordAgentTasteStrengthPermilleV2(base, 'not-a-class', 1_000)).toBe(base);
    expect(recordAgentTasteStrengthPermilleV2(base, 'photo-actions', 2_000)).not.toBe(base);
  });

  it('withholds a usual position below the five-sample floor and rounds it above', () => {
    let ledger: AgentTasteLedgerV2 | null = null;
    for (let index = 0; index < AGENT_TASTE_MIN_SAMPLE_V1 - 1; index += 1) {
      ledger = recordAgentTasteStrengthPermilleV2(ledger, 'photo-actions', 1_500);
      expect(agentTasteUsualStrengthPermilleV2(ledger, 'photo-actions')).toBeNull();
    }
    ledger = recordAgentTasteStrengthPermilleV2(ledger, 'photo-actions', 1_500);
    expect(agentTasteUsualStrengthPermilleV2(ledger, 'photo-actions')).toBe(1_500);
    expect(agentTasteUsualStrengthPermilleV2(ledger, 'layer-properties')).toBeNull();
    expect(agentTasteUsualStrengthPermilleV2(null, 'photo-actions')).toBeNull();

    // 5 samples summing 5_003 rounds to 1_001, never a fraction.
    const uneven = withStrength(5, 5_003);
    expect(agentTasteUsualStrengthPermilleV2(uneven, 'photo-actions')).toBe(1_001);
  });

  it('decays a saturated aggregate as one bounded pair, never two independent halvings', () => {
    const saturated = withStrength(MAX_AGENT_TASTE_COUNT_V1, AGENT_TASTE_MAX_STRENGTH_SUM_PERMILLE_V2);
    expect(saturated.rows[0]!.strength).toEqual({ samples: 255, sumPermille: 510_000 });

    const next = recordAgentTasteStrengthPermilleV2(saturated, 'photo-actions', 2_000);
    // Halving both counters independently would give the invalid 127 / 255_000,
    // a row claiming a 2_008-per-mille mean.
    expect(next.rows[0]!.strength).toEqual({ samples: 128, sumPermille: 256_000 });
    expect(next.rows[0]!.strength.sumPermille)
      .toBeLessThanOrEqual(next.rows[0]!.strength.samples * AGENT_TASTE_MAX_STRENGTH_PERMILLE_V2);
    expect(agentTasteUsualStrengthPermilleV2(next, 'photo-actions')).toBe(2_000);
    // The decayed document is still exactly parseable.
    expect(parseAgentTasteLedgerTextV2(serializeAgentTasteLedgerV2(next))).toEqual(next);

    // A nonuniform saturation keeps its rounded mean within one per mille.
    const nonuniform = withStrength(MAX_AGENT_TASTE_COUNT_V1, 172_431);
    const meanBefore = Math.round(172_431 / 255);
    const decayed = recordAgentTasteStrengthPermilleV2(nonuniform, 'photo-actions', meanBefore);
    const meanAfter = agentTasteUsualStrengthPermilleV2(decayed, 'photo-actions');
    expect(meanAfter).not.toBeNull();
    expect(Math.abs((meanAfter as number) - meanBefore)).toBeLessThanOrEqual(1);
  });

  it('keeps verdict saturation away from the strength aggregate', () => {
    const seeded = parseAgentTasteLedgerTextV2(
      documentTextV2([
        rawRowV2({ kept: MAX_AGENT_TASTE_COUNT_V1, undone: 10, strength: { samples: 9, sumPermille: 9_000 } }),
      ]),
    );
    if (seeded === null) throw new Error('expected a valid V2 fixture');
    const next = recordAgentTasteVerdictV2(seeded, 'photo-actions', 'kept');
    expect(next.rows[0]!.kept).toBe(127);
    expect(next.rows[0]!.undone).toBe(5);
    // Strength evidence survives an unrelated counter filling up.
    expect(next.rows[0]!.strength).toEqual({ samples: 9, sumPermille: 9_000 });
    expect(agentTasteDirectionV2(next, 'photo-actions')).toBe('net-kept');
    expect(agentTasteDirectionV2(next, 'layer-properties')).toBe('unknown');
  });

  it('resets only one class strength aggregate, keeping its verdicts and every other class', () => {
    let ledger = recordAgentTasteVerdictV2(null, 'photo-actions', 'kept');
    ledger = recordAgentTasteStrengthPermilleV2(ledger, 'photo-actions', 1_800);
    ledger = recordAgentTasteStrengthPermilleV2(ledger, 'layer-properties', 600);

    const reset = resetAgentTasteStrengthV2(ledger, 'photo-actions');
    expect(reset.rows).toEqual([
      { operationClass: 'photo-actions', kept: 1, undone: 0, strength: { samples: 0, sumPermille: 0 } },
      { operationClass: 'layer-properties', kept: 0, undone: 0, strength: { samples: 1, sumPermille: 600 } },
    ].sort((left, right) =>
      AGENT_OPERATION_CLASS_IDS_V1.indexOf(left.operationClass as never)
      - AGENT_OPERATION_CLASS_IDS_V1.indexOf(right.operationClass as never)));

    // Nothing to clear returns the same reference, so a caller can tell.
    expect(resetAgentTasteStrengthV2(reset, 'photo-actions')).toBe(reset);
    expect(resetAgentTasteStrengthV2(reset, 'not-a-class')).toBe(reset);
    // A class whose only evidence was strength drops out of the document.
    const onlyStrength = recordAgentTasteStrengthPermilleV2(null, 'photo-actions', 700);
    expect(resetAgentTasteStrengthV2(onlyStrength, 'photo-actions').rows).toEqual([]);
  });

  it('migrates a V1 document in memory, reading each legacy pick as its per-mille value', () => {
    const v1 = parseAgentTasteLedgerTextV1(
      documentText([rawRow({ kept: 3, undone: 1, picks50: 2, picks100: 1, picks150: 1 })]),
    );
    if (v1 === null) throw new Error('expected a valid V1 fixture');
    const migrated = migrateAgentTasteLedgerV1ToV2(v1);
    // 2×500 + 1×1000 + 1×1500 = 3_500 over 4 samples.
    expect(migrated.rows).toEqual([
      { operationClass: 'photo-actions', kept: 3, undone: 1, strength: { samples: 4, sumPermille: 3_500 } },
    ]);
    expect(agentTasteUsualStrengthPermilleV2(migrated, 'photo-actions')).toBeNull();

    // A V1 row whose picks exceed the sample cap floor-halves all three
    // together until they fit, preserving the mean the counts describe.
    const heavy = parseAgentTasteLedgerTextV1(
      documentText([rawRow({ kept: 0, picks50: 200, picks100: 100, picks150: 50 })]),
    );
    if (heavy === null) throw new Error('expected a valid V1 fixture');
    const heavyMigrated = migrateAgentTasteLedgerV1ToV2(heavy);
    const strength = heavyMigrated.rows[0]!.strength;
    expect(strength.samples).toBeLessThanOrEqual(MAX_AGENT_TASTE_COUNT_V1);
    expect(strength.sumPermille).toBeLessThanOrEqual(strength.samples * AGENT_TASTE_MAX_STRENGTH_PERMILLE_V2);
    expect(strength).toEqual({ samples: 175, sumPermille: 137_500 });
    expect(agentTasteUsualStrengthPermilleV2(heavyMigrated, 'photo-actions')).toBe(786);
  });

  it('reads either version through one entry point and reports which it found', () => {
    const v2Text = serializeAgentTasteLedgerV2(
      recordAgentTasteStrengthPermilleV2(null, 'photo-actions', 1_200),
    );
    expect(readAgentTasteLedgerTextV2(v2Text)?.origin).toBe('v2');
    const v1Text = documentText([rawRow({ picks100: 2 })]);
    const migrated = readAgentTasteLedgerTextV2(v1Text);
    expect(migrated?.origin).toBe('migrated-v1');
    expect(migrated?.ledger.rows[0]!.strength).toEqual({ samples: 2, sumPermille: 2_000 });
    expect(readAgentTasteLedgerTextV2('{')).toBeNull();
    expect(readAgentTasteLedgerTextV2(null)).toBeNull();
  });

  it('rejects a malformed V2 document wholesale rather than repairing it', () => {
    expect(parseAgentTasteLedgerTextV2(documentTextV2([rawRowV2()]))).not.toBeNull();
    const rejected: string[] = [
      documentTextV2([rawRowV2()], { schemaVersion: 1 }),
      documentTextV2([rawRowV2()], { kind: AGENT_TASTE_LEDGER_KIND_V1 }),
      documentTextV2([rawRowV2({ extra: 1 })]),
      documentTextV2([rawRowV2({ picks50: 0 })]),
      documentTextV2([rawRowV2({ operationClass: 'not-a-class' })]),
      documentTextV2([rawRowV2({ kept: -1 })]),
      documentTextV2([rawRowV2({ kept: 1.5 })]),
      documentTextV2([rawRowV2({ kept: MAX_AGENT_TASTE_COUNT_V1 + 1 })]),
      documentTextV2([rawRowV2({ strength: { samples: 1 } })]),
      documentTextV2([rawRowV2({ strength: { samples: 1, sumPermille: 1_000, extra: 0 } })]),
      documentTextV2([rawRowV2({ strength: { samples: 1, sumPermille: -1 } })]),
      documentTextV2([rawRowV2({ strength: { samples: 1, sumPermille: 1.5 } })]),
      // The cross-field invariant: no row may claim a mean above the ceiling.
      documentTextV2([rawRowV2({ strength: { samples: 1, sumPermille: 2_001 } })]),
      documentTextV2([rawRowV2({ strength: { samples: 0, sumPermille: 1 } })]),
      documentTextV2([rawRowV2({ strength: { samples: 256, sumPermille: 0 } })]),
      documentTextV2([
        rawRowV2({ strength: { samples: MAX_AGENT_TASTE_COUNT_V1, sumPermille: AGENT_TASTE_MAX_STRENGTH_SUM_PERMILLE_V2 + 1 } }),
      ]),
      documentTextV2([rawRowV2(), rawRowV2()]),
      documentTextV2([]) .replace('"rows":[]', '"rows":{}'),
      '{',
      'null',
      '[]',
    ];
    for (const text of rejected) expect(parseAgentTasteLedgerTextV2(text)).toBeNull();
    // A V1 document is not a V2 document for the strict parser.
    expect(parseAgentTasteLedgerTextV2(documentText([rawRow()]))).toBeNull();
  });

  it('round-trips exactly and serializes in canonical class order', () => {
    let ledger = recordAgentTasteStrengthPermilleV2(null, 'layer-properties', 400);
    ledger = recordAgentTasteVerdictV2(ledger, 'photo-actions', 'undone');
    const text = serializeAgentTasteLedgerV2(ledger);
    expect(parseAgentTasteLedgerTextV2(text)).toEqual(ledger);
    const order = (JSON.parse(text) as { rows: { operationClass: string }[] }).rows
      .map((row) => AGENT_OPERATION_CLASS_IDS_V1.indexOf(row.operationClass as never));
    expect(order).toEqual([...order].sort((left, right) => left - right));
    expect(serializeAgentTasteLedgerV2(EMPTY_AGENT_TASTE_LEDGER_V2))
      .toBe(JSON.stringify({ schemaVersion: 2, kind: AGENT_TASTE_LEDGER_KIND_V2, rows: [] }));
  });

  it('leaves the V1 contract byte-unchanged beside it', () => {
    const v1 = recordAgentTasteStrengthPickV1(null, 'photo-actions', 150);
    expect(v1.schemaVersion).toBe(AGENT_TASTE_LEDGER_SCHEMA_V1);
    expect(v1.rows[0]).toEqual({
      operationClass: 'photo-actions', kept: 0, undone: 0, picks50: 0, picks100: 0, picks150: 1,
    });
    expect(agentTasteStrengthLeanV1(EMPTY_AGENT_TASTE_LEDGER_V1, 'photo-actions')).toBe('unknown');
    expect(agentTasteDirectionV1(EMPTY_AGENT_TASTE_LEDGER_V1, 'photo-actions')).toBe('unknown');
  });
});
