import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import { codeOnly } from '@/test/sourceText';

import {
  buildAgentDelegationTrackRecordV1,
  type AgentDelegationTrackRecordClassRowV1,
  type AgentDelegationTrackRecordV1,
} from '@/lib/automation/agent/delegation/agentDelegationTrackRecord';
import {
  AGENT_OPERATION_CLASS_IDS_V1,
  createAgentOperationAllowlistV1,
  grantAgentOperationClassV1,
  type AgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import type { AgentRunHistoryEntryV1 } from '@/lib/automation/agent/run/agentRunHistoryStore';
import {
  AGENT_TRUST_GRADUATION_DECLINED_SUPPRESSION_MS,
  AGENT_TRUST_GRADUATION_DOCUMENT_MAX_BYTES,
  AGENT_TRUST_GRADUATION_DOCUMENT_VERSION,
  AGENT_TRUST_GRADUATION_EVIDENCE_WINDOW_MS,
  AGENT_TRUST_GRADUATION_MIN_APPLIED_V1,
  AGENT_TRUST_GRADUATION_MIN_RUNS_V1,
  AGENT_TRUST_GRADUATION_SUPPRESSION_MS,
  AGENT_TRUST_GRADUATION_VERSION,
  computeAgentTrustGraduationOfferPlanV1,
  createAgentTrustGraduationDocumentV1,
  isAgentTrustGraduationClassSuppressedV1,
  parseAgentTrustGraduationDocumentTextV1,
  recordAgentTrustGraduationSuppressionV1,
  selectAgentTrustGraduationEvidenceWindowV1,
  serializeAgentTrustGraduationDocumentV1,
  type AgentTrustGraduationOfferPlanInputV1,
  type AgentTrustGraduationSuppressionV1,
} from './agentTrustGraduation';

const NOW = 1_700_000_000_000;
const MANUAL: readonly AgentOperationClassV1[] = [
  'non-destructive-effects',
  'layer-properties',
];

function classRow(
  operationClass: AgentOperationClassV1,
  overrides: Partial<AgentDelegationTrackRecordClassRowV1> = {},
): AgentDelegationTrackRecordClassRowV1 {
  return {
    operationClass,
    allowlistable: false,
    mutationAttempts: 0,
    applied: 0,
    rejected: 0,
    failed: 0,
    skipped: 0,
    repairReverted: 0,
    runs: 0,
    appliedShareBp: 0,
    repairRevertedShareBp: 0,
    ...overrides,
  };
}

function recordWith(
  perClass: Partial<Record<AgentOperationClassV1, Partial<AgentDelegationTrackRecordClassRowV1>>> = {},
  top: Partial<Omit<AgentDelegationTrackRecordV1, 'classes' | 'version'>> = {},
): AgentDelegationTrackRecordV1 {
  return {
    version: 'agent-delegation-track-record-v1',
    runsAnalyzed: 5,
    excludedEntries: 0,
    ignoredBeyondCap: 0,
    unclassifiedMutationRows: 0,
    unpairedRepairReverts: 0,
    rewoundRuns: 0,
    humanUndoneRuns: 0,
    ...top,
    classes: AGENT_OPERATION_CLASS_IDS_V1.map((operationClass) =>
      classRow(operationClass, perClass[operationClass]),
    ),
  };
}

/** Evidence that clears every bar for the given classes. */
function earnedRecord(
  classes: readonly AgentOperationClassV1[] = MANUAL,
): AgentDelegationTrackRecordV1 {
  const perClass: Partial<
    Record<AgentOperationClassV1, Partial<AgentDelegationTrackRecordClassRowV1>>
  > = {};
  for (const operationClass of classes) {
    perClass[operationClass] = { mutationAttempts: 12, applied: 12, runs: 3 };
  }
  return recordWith(perClass);
}

function planInput(
  overrides: Partial<AgentTrustGraduationOfferPlanInputV1> = {},
): AgentTrustGraduationOfferPlanInputV1 {
  return {
    trackRecord: earnedRecord(),
    anomalousEntries: 0,
    manuallyGrantableClasses: MANUAL,
    suppressions: [],
    nowMs: NOW,
    ...overrides,
  };
}

function offerFor(
  plan: ReturnType<typeof computeAgentTrustGraduationOfferPlanV1>,
  operationClass: AgentOperationClassV1,
) {
  return plan.offers.find((offer) => offer.operationClass === operationClass);
}

function suppressed(
  operationClass: AgentOperationClassV1,
  untilMs: number,
  reason: AgentTrustGraduationSuppressionV1['reason'] = 'revoked',
): AgentTrustGraduationSuppressionV1 {
  return { operationClass, reason, suppressedFromMs: 0, suppressedUntilMs: untilMs };
}

describe('graduation constants (ADR 0065 implementation decisions)', () => {
  it('pins the threshold, windows, and byte bound', () => {
    expect(AGENT_TRUST_GRADUATION_MIN_APPLIED_V1).toBe(12);
    expect(AGENT_TRUST_GRADUATION_MIN_RUNS_V1).toBe(3);
    expect(AGENT_TRUST_GRADUATION_EVIDENCE_WINDOW_MS).toBe(30 * 24 * 60 * 60_000);
    expect(AGENT_TRUST_GRADUATION_SUPPRESSION_MS).toBe(30 * 24 * 60 * 60_000);
    expect(AGENT_TRUST_GRADUATION_DECLINED_SUPPRESSION_MS).toBe(7 * 24 * 60 * 60_000);
    expect(AGENT_TRUST_GRADUATION_DOCUMENT_MAX_BYTES).toBe(8_192);
    expect(AGENT_TRUST_GRADUATION_VERSION).toBe('agent-trust-graduation-v1');
    expect(AGENT_TRUST_GRADUATION_DOCUMENT_VERSION).toBe('agent-trust-graduation-document-v1');
  });
});

describe('suppression-document codec', () => {
  it('round-trips a populated document and freezes the result', () => {
    const base = createAgentTrustGraduationDocumentV1();
    const first = recordAgentTrustGraduationSuppressionV1(base, 'layer-properties', 'revoked', NOW);
    if (!first.ok) throw new Error('expected write to succeed');
    const second = recordAgentTrustGraduationSuppressionV1(
      first.document,
      'non-destructive-effects',
      'declined',
      NOW + 1,
    );
    if (!second.ok) throw new Error('expected write to succeed');
    const parsed = parseAgentTrustGraduationDocumentTextV1(
      serializeAgentTrustGraduationDocumentV1(second.document),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.document).toEqual(second.document);
    expect(Object.isFrozen(parsed.document)).toBe(true);
    expect(Object.isFrozen(parsed.document.suppressions)).toBe(true);
    expect(Object.isFrozen(parsed.document.suppressions[0])).toBe(true);
    // Vocabulary order, not insertion order.
    expect(parsed.document.suppressions.map((row) => row.operationClass)).toEqual([
      'non-destructive-effects',
      'layer-properties',
    ]);
  });

  it('refuses every malformed document whole, never repairing it', () => {
    const good = JSON.parse(
      serializeAgentTrustGraduationDocumentV1(
        (() => {
          const written = recordAgentTrustGraduationSuppressionV1(
            createAgentTrustGraduationDocumentV1(),
            'layer-properties',
            'degraded',
            NOW,
          );
          if (!written.ok) throw new Error('expected write to succeed');
          return written.document;
        })(),
      ),
    ) as Record<string, unknown>;
    const row = (good.suppressions as Record<string, unknown>[])[0]!;
    const rejects = (value: unknown) => {
      const result = parseAgentTrustGraduationDocumentTextV1(JSON.stringify(value));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe('graduation-document-invalid');
    };
    rejects({ ...good, version: 'agent-trust-graduation-document-v2' });
    rejects({ ...good, direction: 'allow' });
    rejects({ ...good, carriesGrant: true });
    rejects({ ...good, authorityGranted: true });
    rejects({ ...good, extra: 1 });
    rejects({ version: good.version });
    rejects({ ...good, suppressions: {} });
    rejects({ ...good, suppressions: [{ ...row, extra: 1 }] });
    rejects({ ...good, suppressions: [{ ...row, operationClass: 'not-a-class' }] });
    rejects({ ...good, suppressions: [{ ...row, reason: 'expired' }] });
    rejects({ ...good, suppressions: [{ ...row, suppressedFromMs: -1 }] });
    rejects({ ...good, suppressions: [{ ...row, suppressedUntilMs: 0.5 }] });
    rejects({ ...good, suppressions: [{ ...row, suppressedFromMs: 10, suppressedUntilMs: 9 }] });
    rejects({ ...good, suppressions: [row, row] });
    expect(parseAgentTrustGraduationDocumentTextV1('not json').ok).toBe(false);
    const oversized = JSON.stringify({
      ...good,
      version: `${'x'.repeat(AGENT_TRUST_GRADUATION_DOCUMENT_MAX_BYTES)}`,
    });
    const tooLarge = parseAgentTrustGraduationDocumentTextV1(oversized);
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) expect(tooLarge.code).toBe('graduation-document-too-large');
  });

  it('refuses unknown classes, reasons, and clocks at the write transition', () => {
    const base = createAgentTrustGraduationDocumentV1();
    expect(
      recordAgentTrustGraduationSuppressionV1(base, 'not-a-class', 'revoked', NOW),
    ).toMatchObject({ ok: false, code: 'unknown-class' });
    expect(
      recordAgentTrustGraduationSuppressionV1(
        base,
        'layer-properties',
        'expired' as never,
        NOW,
      ),
    ).toMatchObject({ ok: false, code: 'unknown-class' });
    for (const bad of [Number.NaN, -1, 0.5, Number.POSITIVE_INFINITY]) {
      expect(
        recordAgentTrustGraduationSuppressionV1(base, 'layer-properties', 'revoked', bad),
      ).toMatchObject({ ok: false, code: 'invalid-clock' });
    }
  });

  it('re-suppressing a class replaces its row with the newest window', () => {
    const first = recordAgentTrustGraduationSuppressionV1(
      createAgentTrustGraduationDocumentV1(),
      'layer-properties',
      'declined',
      NOW,
    );
    if (!first.ok) throw new Error('expected write to succeed');
    const second = recordAgentTrustGraduationSuppressionV1(
      first.document,
      'layer-properties',
      'revoked',
      NOW + 5,
    );
    if (!second.ok) throw new Error('expected write to succeed');
    expect(second.document.suppressions).toEqual([
      {
        operationClass: 'layer-properties',
        reason: 'revoked',
        suppressedFromMs: NOW + 5,
        suppressedUntilMs: NOW + 5 + AGENT_TRUST_GRADUATION_SUPPRESSION_MS,
      },
    ]);
  });

  it('gives declined the 7-day window and revoked/degraded the 30-day window', () => {
    for (const [reason, windowMs] of [
      ['declined', AGENT_TRUST_GRADUATION_DECLINED_SUPPRESSION_MS],
      ['revoked', AGENT_TRUST_GRADUATION_SUPPRESSION_MS],
      ['degraded', AGENT_TRUST_GRADUATION_SUPPRESSION_MS],
    ] as const) {
      const written = recordAgentTrustGraduationSuppressionV1(
        createAgentTrustGraduationDocumentV1(),
        'non-destructive-effects',
        reason,
        NOW,
      );
      if (!written.ok) throw new Error('expected write to succeed');
      expect(written.document.suppressions[0]!.suppressedUntilMs).toBe(NOW + windowMs);
    }
  });

  it('keeps a suppression live through its final instant (fail toward no offer)', () => {
    const written = recordAgentTrustGraduationSuppressionV1(
      createAgentTrustGraduationDocumentV1(),
      'layer-properties',
      'revoked',
      NOW,
    );
    if (!written.ok) throw new Error('expected write to succeed');
    const untilMs = NOW + AGENT_TRUST_GRADUATION_SUPPRESSION_MS;
    expect(isAgentTrustGraduationClassSuppressedV1(written.document, 'layer-properties', untilMs)).toBe(true);
    expect(
      isAgentTrustGraduationClassSuppressedV1(written.document, 'layer-properties', untilMs + 1),
    ).toBe(false);
    // A future-dated suppression (clock skew) suppresses anyway.
    expect(isAgentTrustGraduationClassSuppressedV1(written.document, 'layer-properties', 1)).toBe(true);
    // An invalid clock reads as suppressed: uncertainty never loosens.
    expect(
      isAgentTrustGraduationClassSuppressedV1(written.document, 'layer-properties', Number.NaN),
    ).toBe(true);
  });
});

describe('evidence window selection', () => {
  const entryAt = (endedAt: unknown) => ({ endedAt }) as unknown as AgentRunHistoryEntryV1;

  it('is inclusive at the old edge and drops only what aged out', () => {
    const edge = NOW - AGENT_TRUST_GRADUATION_EVIDENCE_WINDOW_MS;
    const window = selectAgentTrustGraduationEvidenceWindowV1(
      [entryAt(NOW), entryAt(edge), entryAt(edge - 1)],
      NOW,
    );
    expect(window.entries.map((entry) => (entry as { endedAt: number }).endedAt)).toEqual([
      NOW,
      edge,
    ]);
    expect(window.anomalousEntries).toBe(0);
  });

  it('counts future-dated and unreadable entries as anomalies, never as evidence', () => {
    const window = selectAgentTrustGraduationEvidenceWindowV1(
      [entryAt(NOW + 1), entryAt('yesterday'), entryAt(Number.NaN), null as never, entryAt(NOW)],
      NOW,
    );
    expect(window.entries).toHaveLength(1);
    expect(window.anomalousEntries).toBe(4);
  });

  it('treats an invalid clock as fully anomalous', () => {
    const window = selectAgentTrustGraduationEvidenceWindowV1([entryAt(NOW)], Number.NaN);
    expect(window.entries).toEqual([]);
    expect(window.anomalousEntries).toBeGreaterThan(0);
  });
});

describe('offer plan — the ADR 0014 subset bound', () => {
  it('offers only classes that are both allowlistable and manually grantable', () => {
    const plan = computeAgentTrustGraduationOfferPlanV1(
      planInput({
        trackRecord: earnedRecord([
          'non-destructive-effects',
          'layer-properties',
          'selection-algebra',
          'layer-mask-authoring',
          'text-creation',
        ]),
      }),
    );
    expect(plan.offers.map((offer) => offer.operationClass)).toEqual(MANUAL);
    expect(plan.offerableClasses).toEqual(MANUAL);
  });

  it('never emits a row for an allowlistable class the manual surface does not render', () => {
    // selection-algebra is in the library's five (ADR 0021) but has no manual
    // grant row today; the graduation ceiling is the MANUAL surface.
    const plan = computeAgentTrustGraduationOfferPlanV1(
      planInput({ trackRecord: earnedRecord(['selection-algebra']) }),
    );
    expect(offerFor(plan, 'selection-algebra')).toBeUndefined();
    expect(plan.offerableClasses).not.toContain('selection-algebra');
  });

  it('never emits a row for a destructive class even when the caller asks for one', () => {
    const plan = computeAgentTrustGraduationOfferPlanV1(
      planInput({
        trackRecord: earnedRecord(['crop-and-pixel-transform']),
        manuallyGrantableClasses: ['crop-and-pixel-transform', 'layer-properties'],
      }),
    );
    expect(offerFor(plan, 'crop-and-pixel-transform')).toBeUndefined();
    expect(plan.offers.map((offer) => offer.operationClass)).toEqual(['layer-properties']);
  });

  it('carries the non-authority markers, frozen', () => {
    const plan = computeAgentTrustGraduationOfferPlanV1(planInput());
    expect(plan.carriesGrant).toBe(false);
    expect(plan.authorityGranted).toBe(false);
    expect(Object.isFrozen(plan)).toBe(true);
    expect(Object.isFrozen(plan.offers)).toBe(true);
    expect(Object.isFrozen(plan.offers[0])).toBe(true);
    expect(Object.isFrozen(plan.degradeNow)).toBe(true);
  });
});

describe('offer plan — threshold boundaries', () => {
  it('11 applied over 3 runs does not graduate', () => {
    const plan = computeAgentTrustGraduationOfferPlanV1(
      planInput({
        trackRecord: recordWith({
          'non-destructive-effects': { mutationAttempts: 11, applied: 11, runs: 3 },
        }),
      }),
    );
    expect(offerFor(plan, 'non-destructive-effects')).toMatchObject({
      offerable: false,
      reason: 'below-threshold',
    });
  });

  it('12 applied over 3 runs graduates, with the counts shown back', () => {
    const plan = computeAgentTrustGraduationOfferPlanV1(
      planInput({
        trackRecord: recordWith({
          'non-destructive-effects': { mutationAttempts: 12, applied: 12, runs: 3 },
        }),
      }),
    );
    expect(offerFor(plan, 'non-destructive-effects')).toMatchObject({
      offerable: true,
      reason: 'earned',
      evidence: {
        applied: 12,
        rejected: 0,
        failed: 0,
        repairReverted: 0,
        runs: 3,
        windowMs: AGENT_TRUST_GRADUATION_EVIDENCE_WINDOW_MS,
      },
    });
    expect(plan.offerableClasses).toEqual(['non-destructive-effects']);
  });

  it('12 applied over 2 runs does not graduate (one lucky session is not trust)', () => {
    const plan = computeAgentTrustGraduationOfferPlanV1(
      planInput({
        trackRecord: recordWith({
          'non-destructive-effects': { mutationAttempts: 12, applied: 12, runs: 2 },
        }),
      }),
    );
    expect(offerFor(plan, 'non-destructive-effects')).toMatchObject({
      offerable: false,
      reason: 'below-threshold',
    });
  });
});

describe('offer plan — the down-path', () => {
  it('a repair-reverted mutation of the class blocks the offer and demands a degraded suppression', () => {
    const plan = computeAgentTrustGraduationOfferPlanV1(
      planInput({
        trackRecord: recordWith({
          'non-destructive-effects': {
            mutationAttempts: 13,
            applied: 12,
            repairReverted: 1,
            runs: 3,
          },
          'layer-properties': { mutationAttempts: 12, applied: 12, runs: 3 },
        }),
      }),
    );
    expect(offerFor(plan, 'non-destructive-effects')).toMatchObject({
      offerable: false,
      reason: 'revert-observed',
    });
    expect(plan.degradeNow).toEqual(['non-destructive-effects']);
    // The clean sibling class is untouched by an attributable signal.
    expect(offerFor(plan, 'layer-properties')).toMatchObject({ offerable: true });
  });

  it.each([
    ['rewoundRuns'],
    ['humanUndoneRuns'],
    ['unpairedRepairReverts'],
    ['unclassifiedMutationRows'],
  ] as const)('a run-level revert signal (%s) holds every candidate class', (field) => {
    const plan = computeAgentTrustGraduationOfferPlanV1(
      planInput({ trackRecord: recordWith(
        {
          'non-destructive-effects': { mutationAttempts: 12, applied: 12, runs: 3 },
          'layer-properties': { mutationAttempts: 12, applied: 12, runs: 3 },
        },
        { [field]: 1 },
      ) }),
    );
    for (const operationClass of MANUAL) {
      expect(offerFor(plan, operationClass)).toMatchObject({
        offerable: false,
        reason: 'revert-observed',
      });
    }
    expect(plan.degradeNow).toEqual(MANUAL);
    expect(plan.offerableClasses).toEqual([]);
  });

  it('does not re-demand a degraded suppression for a class already suppressed', () => {
    const plan = computeAgentTrustGraduationOfferPlanV1(
      planInput({
        trackRecord: recordWith({
          'non-destructive-effects': {
            mutationAttempts: 13,
            applied: 12,
            repairReverted: 1,
            runs: 3,
          },
        }),
        suppressions: [suppressed('non-destructive-effects', NOW + 1, 'degraded')],
      }),
    );
    expect(plan.degradeNow).toEqual([]);
  });

  it('a live suppression blocks the offer even over clean evidence', () => {
    const plan = computeAgentTrustGraduationOfferPlanV1(
      planInput({ suppressions: [suppressed('layer-properties', NOW)] }),
    );
    expect(offerFor(plan, 'layer-properties')).toMatchObject({
      offerable: false,
      reason: 'suppressed',
    });
    expect(plan.offerableClasses).toEqual(['non-destructive-effects']);
  });

  it('an elapsed suppression lets a still-clean class be re-earned, not resurrected', () => {
    const plan = computeAgentTrustGraduationOfferPlanV1(
      planInput({ suppressions: [suppressed('layer-properties', NOW - 1)] }),
    );
    expect(offerFor(plan, 'layer-properties')).toMatchObject({ offerable: true, reason: 'earned' });
  });

  it('failed or rejected mutations block without suppressing (review working is not betrayal)', () => {
    for (const blemish of [{ failed: 1 }, { rejected: 1 }]) {
      const plan = computeAgentTrustGraduationOfferPlanV1(
        planInput({
          trackRecord: recordWith({
            'non-destructive-effects': {
              mutationAttempts: 13,
              applied: 12,
              runs: 3,
              ...blemish,
            },
          }),
        }),
      );
      expect(offerFor(plan, 'non-destructive-effects')).toMatchObject({
        offerable: false,
        reason: 'refusals-observed',
      });
      expect(plan.degradeNow).toEqual([]);
    }
  });
});

describe('offer plan — fail-closed input handling', () => {
  it('an unreadable suppression memory offers nothing (never "no suppressions")', () => {
    const plan = computeAgentTrustGraduationOfferPlanV1(planInput({ suppressions: null }));
    for (const offer of plan.offers) {
      expect(offer).toMatchObject({ offerable: false, reason: 'memory-unreadable' });
    }
    expect(plan.offerableClasses).toEqual([]);
    expect(plan.degradeNow).toEqual([]);
  });

  it.each([
    ['excluded entries', { excludedEntries: 1 }, 0],
    ['truncated analysis', { ignoredBeyondCap: 1 }, 0],
    ['anomalous window entries', {}, 1],
  ] as const)('%s refuse every offer as untrustworthy', (_name, top, anomalousEntries) => {
    const plan = computeAgentTrustGraduationOfferPlanV1(
      planInput({ trackRecord: recordWith({}, top), anomalousEntries }),
    );
    for (const offer of plan.offers) {
      expect(offer).toMatchObject({ offerable: false, reason: 'evidence-untrustworthy' });
    }
  });

  it('a version-drifted track record refuses every offer', () => {
    const drifted = {
      ...earnedRecord(),
      version: 'agent-delegation-track-record-v2',
    } as unknown as AgentDelegationTrackRecordV1;
    const plan = computeAgentTrustGraduationOfferPlanV1(planInput({ trackRecord: drifted }));
    for (const offer of plan.offers) {
      expect(offer).toMatchObject({ offerable: false, reason: 'evidence-untrustworthy' });
    }
  });

  it('an invalid clock refuses every offer', () => {
    const plan = computeAgentTrustGraduationOfferPlanV1(planInput({ nowMs: Number.NaN }));
    for (const offer of plan.offers) {
      expect(offer).toMatchObject({ offerable: false, reason: 'invalid-clock' });
    }
  });

  it('a genuinely empty ledger sits below threshold, end to end through AX7', () => {
    const record = buildAgentDelegationTrackRecordV1([]);
    const plan = computeAgentTrustGraduationOfferPlanV1(planInput({ trackRecord: record }));
    for (const offer of plan.offers) {
      expect(offer).toMatchObject({ offerable: false, reason: 'below-threshold' });
    }
  });
});

describe('persistence prohibition (ADR 0010/0065)', () => {
  it('no serialized graduation document or plan can carry a session grant in any spelling', () => {
    // A live ADR 0010 grant exists in session memory while these bytes are
    // produced; none of its fields may reach them (the AX7 profile-store
    // guarantee, extended to this lane's document).
    const empty = createAgentOperationAllowlistV1('doc-1', 'run-1');
    const granted = grantAgentOperationClassV1(empty, 'non-destructive-effects', {
      nowMs: () => NOW,
    });
    if (!granted.granted) throw new Error('expected grant to succeed');

    const written = recordAgentTrustGraduationSuppressionV1(
      createAgentTrustGraduationDocumentV1(),
      'layer-properties',
      'revoked',
      NOW,
    );
    if (!written.ok) throw new Error('expected write to succeed');
    const documents = [
      serializeAgentTrustGraduationDocumentV1(createAgentTrustGraduationDocumentV1()),
      serializeAgentTrustGraduationDocumentV1(written.document),
      JSON.stringify(computeAgentTrustGraduationOfferPlanV1(planInput())),
    ];
    const grantSpellings = [
      'grantedAtMs',
      'expiresAtMs',
      'gesture',
      'explicit-human-toggle',
      'in-memory-session-only',
    ];
    for (const document of documents) {
      for (const spelling of grantSpellings) {
        expect(document).not.toContain(spelling);
      }
    }
    // The structural markers say what the objects ARE instead.
    expect(documents[1]).toContain('"direction":"suppress-only"');
    expect(documents[1]).toContain('"carriesGrant":false');
    expect(documents[1]).toContain('"authorityGranted":false');
  });

  it('the codec and judgement touch no storage global across a full lifecycle', () => {
    const touches: string[] = [];
    const recordingStorage = (name: string) =>
      new Proxy(Object.create(null) as Record<string, unknown>, {
        get: (_target, property) => {
          touches.push(`${name}.${String(property)}`);
          return () => undefined;
        },
        set: (_target, property) => {
          touches.push(`${name}.${String(property)}=`);
          return true;
        },
        has: (_target, property) => {
          touches.push(`${name} in ${String(property)}`);
          return false;
        },
      });
    vi.stubGlobal('localStorage', recordingStorage('localStorage'));
    vi.stubGlobal('sessionStorage', recordingStorage('sessionStorage'));
    vi.stubGlobal('indexedDB', recordingStorage('indexedDB'));
    try {
      const written = recordAgentTrustGraduationSuppressionV1(
        createAgentTrustGraduationDocumentV1(),
        'layer-properties',
        'revoked',
        NOW,
      );
      if (!written.ok) throw new Error('expected write to succeed');
      const parsed = parseAgentTrustGraduationDocumentTextV1(
        serializeAgentTrustGraduationDocumentV1(written.document),
      );
      expect(parsed.ok).toBe(true);
      selectAgentTrustGraduationEvidenceWindowV1([], NOW);
      const plan = computeAgentTrustGraduationOfferPlanV1(planInput());
      expect(plan.carriesGrant).toBe(false);
      expect(touches).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('neither graduation module references a grant-minting symbol or a storage global it must not touch', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    // Code only: both modules cite the minting factory by name in prose to say
    // they never call it, and the ban is on the call, not the sentence.
    const graduation = codeOnly(readFileSync(join(here, 'agentTrustGraduation.ts'), 'utf8'));
    const store = codeOnly(readFileSync(join(here, 'agentTrustGraduationStore.ts'), 'utf8'));
    const minting = /grantAgentOperationClassV1|createAgentOperationAllowlistV1|AgentOperationAllowlistGrantV1|AgentOperationAllowlistStateV1/;
    // B1 as source text: an offer can be armed only by the existing
    // fail-closed factory, called from the UI on an in-session human gesture
    // — never from these modules, and never from a load path (ADR 0065's
    // "nothing restores a grant on load, under any wording").
    expect(graduation).not.toMatch(minting);
    expect(store).not.toMatch(minting);
    // The pure module also never touches a storage global.
    expect(graduation).not.toMatch(/localStorage|sessionStorage|indexedDB/);
  });
});
