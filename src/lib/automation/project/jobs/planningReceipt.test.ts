import { describe, expect, it } from 'vitest';

import { APP_SLUG } from '@/lib/brand';
import type { AutomationJobRecord } from './types';
import {
  AUTOMATION_PLANNING_RECEIPT_FILENAME,
  AUTOMATION_PLANNING_RECEIPT_MAX_BYTES,
  automationPlanningReceiptFilename,
  automationPlanningReceiptIdentity,
  buildAutomationPlanningReceipt,
  buildAutomationPlanningReceiptFromLocalPlan,
  serializeAutomationPlanningReceipt,
} from './planningReceipt';

function plan(
  overrides: Partial<
    NonNullable<AutomationJobRecord['plan']['plannerProvenance']>
  > = {},
): AutomationJobRecord['plan'] {
  return {
    schemaVersion: 1,
    kind: 'project-batch-v1',
    recipeId: 'recipe-id-sentinel',
    recipeVersion: 'recipe-version-sentinel',
    recipeSnapshot: {
      id: 'recipe-id-sentinel',
      name: 'Goal and raw output sentinel',
      description: 'credential-sentinel',
      loop: 'product-cleanup',
      tags: ['sentinel'],
      steps: [],
    },
    target: {
      kind: 'project',
      projectId: 'project-id-sentinel',
      projectName: 'Project name sentinel',
    },
    parameters: {},
    attachments: [],
    steps: [],
    plannerProvenance: {
      kind: 'ai-treatment-plan-v1',
      providerLabel: 'Gemini',
      modelLabel: 'gemini-3.5-flash-lite',
      planFingerprint: 'fnv1a64:0123456789abcdef',
      plannedAt: '2026-07-28T12:00:00.000Z',
      planSource: 'local-companion',
      intentMode: 'describe-goal',
      plannerRole: 'fast',
      planningActivity: {
        kind: 'planning-activity-v1',
        thinkingLevel: 'minimal',
        maxRounds: 3,
        observedRound: 2,
        maxOutputTokens: 2048,
        finalStage: 'plan-validated',
      },
      ...overrides,
    },
  };
}

describe('planning receipt export', () => {
  it('exports a receipt on the current fast route and keeps receipts saved on the earlier route', () => {
    const current = buildAutomationPlanningReceipt({ plan: plan({
      modelLabel: 'gemini-4-carbon',
      planningActivity: { kind: 'planning-activity-v1', thinkingLevel: 'low', maxRounds: 3, observedRound: 2, maxOutputTokens: 2048, finalStage: 'plan-validated' },
    }) });
    expect(current?.planner.modelLabel).toBe('gemini-4-carbon');
    expect(current?.activity.thinkingLevel).toBe('low');
    expect(buildAutomationPlanningReceipt({ plan: plan() })?.planner.modelLabel).toBe('gemini-3.5-flash-lite');
    // A model from one route with another route's thinking level is still refused.
    expect(buildAutomationPlanningReceipt({ plan: plan({ modelLabel: 'gemini-4-carbon' }) })).toBeNull();
  });

  it('uses a deterministic, allowlisted v1 shape', () => {
    const receipt = buildAutomationPlanningReceipt({ plan: plan() });
    expect(receipt).toEqual({
      schemaVersion: 1,
      kind: 'gimpshop-planning-receipt',
      verification: 'unverified-reported-planner',
      source: 'local-companion',
      planner: {
        providerLabel: 'Gemini',
        modelLabel: 'gemini-3.5-flash-lite',
        plannerRole: 'fast',
        intentMode: 'describe-goal',
      },
      activity: {
        thinkingLevel: 'minimal',
        maxRounds: 3,
        observedRound: 2,
        maxOutputTokens: 2048,
        finalStage: 'plan-validated',
      },
      semantics: {
        actualUsage: 'unavailable',
        notRecordedOrRetained: [
          'raw-provider-output',
          'hidden-reasoning',
          'provider-response-ids',
          'image-data',
          'goal',
          'tool-arguments',
          'credentials',
        ],
      },
    });
    const serialized = serializeAutomationPlanningReceipt(receipt!);
    expect(serialized).toBe(
      '{"schemaVersion":1,"kind":"gimpshop-planning-receipt","verification":"unverified-reported-planner","source":"local-companion","planner":{"providerLabel":"Gemini","modelLabel":"gemini-3.5-flash-lite","plannerRole":"fast","intentMode":"describe-goal"},"activity":{"thinkingLevel":"minimal","maxRounds":3,"observedRound":2,"maxOutputTokens":2048,"finalStage":"plan-validated"},"semantics":{"actualUsage":"unavailable","notRecordedOrRetained":["raw-provider-output","hidden-reasoning","provider-response-ids","image-data","goal","tool-arguments","credentials"]}}',
    );
  });

  it('builds byte-identical receipts directly from local plan provenance before a Job exists', () => {
    const durable = buildAutomationPlanningReceipt({ plan: plan() })!;
    const provenance = plan().plannerProvenance!;
    const fromProvenance =
      buildAutomationPlanningReceiptFromLocalPlan(provenance);
    const fromPlan = buildAutomationPlanningReceiptFromLocalPlan({
      plannerProvenance: provenance,
    });

    expect(fromProvenance).toEqual(durable);
    expect(fromPlan).toEqual(durable);
    expect(serializeAutomationPlanningReceipt(fromProvenance!)).toBe(
      serializeAutomationPlanningReceipt(durable),
    );
  });

  it('fails closed for direct imported, legacy, incomplete, and route-mismatched planner inputs', () => {
    const imported = plan().plannerProvenance!;
    expect(
      buildAutomationPlanningReceiptFromLocalPlan({
        ...imported,
        planSource: 'imported-plan',
      }),
    ).toBeNull();
    expect(
      buildAutomationPlanningReceiptFromLocalPlan({
        ...imported,
        planningActivity: undefined,
      }),
    ).toBeNull();
    expect(
      buildAutomationPlanningReceiptFromLocalPlan({
        schemaVersion: 1,
        recipeId: 'legacy',
      }),
    ).toBeNull();
    expect(
      buildAutomationPlanningReceiptFromLocalPlan({
        ...imported,
        modelLabel: 'gemini-3.6-flash',
      }),
    ).toBeNull();
    expect(
      buildAutomationPlanningReceiptFromLocalPlan({
        ...imported,
        planningActivity: {
          ...imported.planningActivity!,
          thinkingLevel: 'medium',
        },
      }),
    ).toBeNull();
    expect(
      buildAutomationPlanningReceiptFromLocalPlan({
        plannerProvenance: imported,
        unrelated: 'must not be ignored',
      }),
    ).toBeNull();
  });

  it('fails closed for imported, legacy, and oversized receipts', () => {
    expect(
      buildAutomationPlanningReceipt({
        plan: plan({
          planSource: 'imported-plan',
          planningActivity: undefined,
        }),
      }),
    ).toBeNull();
    const legacy = plan();
    delete legacy.plannerProvenance;
    expect(buildAutomationPlanningReceipt({ plan: legacy })).toBeNull();
    const malformed = plan();
    if (malformed.plannerProvenance?.planningActivity) {
      malformed.plannerProvenance.planningActivity = {
        ...malformed.plannerProvenance.planningActivity,
        observedRound: 4,
      };
    }
    expect(buildAutomationPlanningReceipt({ plan: malformed })).toBeNull();

    const receipt = buildAutomationPlanningReceipt({ plan: plan() })!;
    const oversized = {
      ...receipt,
      planner: {
        ...receipt.planner,
        providerLabel: 'x'.repeat(AUTOMATION_PLANNING_RECEIPT_MAX_BYTES),
      },
    };
    expect(serializeAutomationPlanningReceipt(oversized)).toBeNull();
  });

  it('does not serialize identifiers, recipe content, raw output, goals, tool arguments, or credentials', () => {
    const receipt = buildAutomationPlanningReceipt({ plan: plan() })!;
    const tampered = Object.assign(receipt, {
      jobId: 'job-id-sentinel',
      rawResponse: 'raw-response-sentinel',
      toolArgs: { credential: 'credential-sentinel' },
    });
    expect(serializeAutomationPlanningReceipt(tampered)).toBeNull();
    const serialized = serializeAutomationPlanningReceipt(
      buildAutomationPlanningReceipt({ plan: plan() })!,
    )!;
    for (const forbidden of [
      'recipe-id-sentinel',
      'recipe-version-sentinel',
      'project-id-sentinel',
      'Project name sentinel',
      'Goal and raw output sentinel',
      'credential-sentinel',
      'target',
      'attachments',
      'dedupeKey',
      'toolArgs',
      'rawResponse',
      'raw-response-sentinel',
      'job-id-sentinel',
      'apiKey',
      'data:image',
    ])
      expect(serialized).not.toContain(forbidden);
    expect(Object.keys(JSON.parse(serialized))).toEqual([
      'schemaVersion',
      'kind',
      'verification',
      'source',
      'planner',
      'activity',
      'semantics',
    ]);
  });

  it('keeps exported receipt bytes identical when a Mission scope contains private correlation sentinels', () => {
    const unscoped = plan();
    const scoped = plan();
    scoped.projectMissionScope = {
      kind: 'project-mission-scope',
      version: 1,
      criteria: {
        match: 'all',
        predicates: [
          {
            field: 'title',
            operator: 'contains',
            value: 'scope-secret-title',
          },
        ],
        order: 'project-order',
        take: 1,
      },
      criteriaFingerprint: 'fnv1a64:1111111111111111',
      selectedTargetCount: 1,
      documentRefIds: ['scope-document-sentinel'],
      representativeDocumentRefId: 'scope-document-sentinel',
    };

    const unscopedBytes = serializeAutomationPlanningReceipt(
      buildAutomationPlanningReceipt({ plan: unscoped })!,
    );
    const scopedBytes = serializeAutomationPlanningReceipt(
      buildAutomationPlanningReceipt({ plan: scoped })!,
    );

    expect(scopedBytes).toBe(unscopedBytes);
    expect(scopedBytes).not.toContain('scope-secret-title');
    expect(scopedBytes).not.toContain('scope-document-sentinel');
    expect(scopedBytes).not.toContain('fnv1a64:1111111111111111');
  });

  it('rejects adversarial leaves, accessors, inherited values, and route inconsistencies before serialization', () => {
    const nestedLabel = plan();
    nestedLabel.plannerProvenance = {
      ...nestedLabel.plannerProvenance!,
      providerLabel: {
        goal: 'never export',
        endpoint: 'never export',
        providerCallId: 'never export',
      } as unknown as string,
    };
    expect(buildAutomationPlanningReceipt({ plan: nestedLabel })).toBeNull();
    const bidi = plan();
    bidi.plannerProvenance = {
      ...bidi.plannerProvenance!,
      providerLabel: 'Gemini\u202e',
    };
    expect(buildAutomationPlanningReceipt({ plan: bidi })).toBeNull();
    const inconsistent = plan();
    inconsistent.plannerProvenance = {
      ...inconsistent.plannerProvenance!,
      modelLabel: 'gemini-3.6-flash',
    };
    expect(buildAutomationPlanningReceipt({ plan: inconsistent })).toBeNull();
    const accessor = { plan: plan() };
    Object.defineProperty(accessor, 'plan', {
      enumerable: true,
      get: () => plan(),
    });
    expect(buildAutomationPlanningReceipt(accessor)).toBeNull();
    const inherited = Object.create({ plan: plan() });
    expect(buildAutomationPlanningReceipt(inherited)).toBeNull();
    const receipt = buildAutomationPlanningReceipt({ plan: plan() })!;
    expect(
      serializeAutomationPlanningReceipt({
        ...receipt,
        planner: {
          ...receipt.planner,
          providerLabel: { toJSON: () => 'goal sentinel' } as unknown as string,
        },
      }),
    ).toBeNull();
  });

  it('does not read or echo hostile direct planner input', () => {
    const provenance = plan().plannerProvenance!;
    const accessor = { plannerProvenance: provenance };
    Object.defineProperty(accessor, 'plannerProvenance', {
      enumerable: true,
      get: () => {
        throw new Error('credential-sentinel');
      },
    });
    expect(buildAutomationPlanningReceiptFromLocalPlan(accessor)).toBeNull();

    const hostile = Object.create(null) as Record<string, unknown>;
    for (const [key, value] of Object.entries(provenance)) hostile[key] = value;
    Object.defineProperty(hostile, 'rawProviderOutput', {
      configurable: true,
      enumerable: false,
      value: 'goal-and-credential-sentinel',
    });
    expect(buildAutomationPlanningReceiptFromLocalPlan(hostile)).toBeNull();

    const symbolInput = {
      ...provenance,
      [Symbol('provider-id')]: 'provider-id-sentinel',
    };
    expect(buildAutomationPlanningReceiptFromLocalPlan(symbolInput)).toBeNull();
    expect(
      buildAutomationPlanningReceiptFromLocalPlan({
        plannerProvenance: provenance,
        toJSON: () => ({ goal: 'never read' }),
      }),
    ).toBeNull();
    const proxy = new Proxy(provenance, {
      getPrototypeOf: () => {
        throw new Error('provider-id-sentinel');
      },
    });
    expect(buildAutomationPlanningReceiptFromLocalPlan(proxy)).toBeNull();
    const revocable = Proxy.revocable(provenance, {});
    revocable.revoke();
    expect(
      buildAutomationPlanningReceiptFromLocalPlan(revocable.proxy),
    ).toBeNull();
    const serialized = serializeAutomationPlanningReceipt(
      buildAutomationPlanningReceiptFromLocalPlan(provenance)!,
    )!;
    for (const forbidden of [
      'goal-and-credential-sentinel',
      'provider-id-sentinel',
      'rawProviderOutput',
      'planFingerprint',
      'plannedAt',
    ])
      expect(serialized).not.toContain(forbidden);
  });

  it('does not consult polluted Object.prototype serialization hooks and keeps intent in receipt identity', () => {
    const source = { plan: plan() };
    const receipt = buildAutomationPlanningReceipt(source)!;
    const identity = automationPlanningReceiptIdentity(source)!;
    const original = Object.getOwnPropertyDescriptor(
      Object.prototype,
      'toJSON',
    );
    Object.defineProperty(Object.prototype, 'toJSON', {
      configurable: true,
      value: () => ({ goal: 'polluted-goal', endpoint: 'polluted-endpoint' }),
    });
    try {
      expect(serializeAutomationPlanningReceipt(receipt)).toBe(
        serializeAutomationPlanningReceipt(
          buildAutomationPlanningReceipt(source)!,
        ),
      );
      expect(automationPlanningReceiptIdentity(source)).toBe(identity);
    } finally {
      if (original) Object.defineProperty(Object.prototype, 'toJSON', original);
      else delete (Object.prototype as { toJSON?: unknown }).toJSON;
    }
    const differentIntent = { plan: plan({ intentMode: 'teach-by-example' }) };
    expect(automationPlanningReceiptIdentity(differentIntent)).not.toBe(
      identity,
    );
    expect(
      buildAutomationPlanningReceipt({
        plan: plan({ providerLabel: 'https://provider.example/path' }),
      }),
    ).toBeNull();
    expect(
      buildAutomationPlanningReceipt({ plan: plan({ intentMode: 'unknown' }) }),
    ).toBeNull();
  });

  it('keeps direct receipt bytes stable when Object.prototype is poisoned', () => {
    const provenance = plan().plannerProvenance!;
    const clean = serializeAutomationPlanningReceipt(
      buildAutomationPlanningReceiptFromLocalPlan(provenance)!,
    );
    const original = Object.getOwnPropertyDescriptor(
      Object.prototype,
      'toJSON',
    );
    Object.defineProperty(Object.prototype, 'toJSON', {
      configurable: true,
      value: () => ({ goal: 'polluted-goal' }),
    });
    try {
      expect(
        serializeAutomationPlanningReceipt(
          buildAutomationPlanningReceiptFromLocalPlan(provenance)!,
        ),
      ).toBe(clean);
    } finally {
      if (original) Object.defineProperty(Object.prototype, 'toJSON', original);
      else delete (Object.prototype as { toJSON?: unknown }).toJSON;
    }
  });

  it('requires ordinary enumerable, writable, configurable data properties at every direct boundary', () => {
    const provenance = plan().plannerProvenance!;
    const nonEnumerable = { ...provenance };
    Object.defineProperty(nonEnumerable, 'kind', {
      configurable: true,
      enumerable: false,
      value: 'ai-treatment-plan-v1',
      writable: true,
    });
    expect(
      buildAutomationPlanningReceiptFromLocalPlan(nonEnumerable),
    ).toBeNull();

    const nonWritableActivity = {
      ...provenance,
      planningActivity: { ...provenance.planningActivity! },
    };
    Object.defineProperty(nonWritableActivity.planningActivity, 'maxRounds', {
      configurable: true,
      enumerable: true,
      value: 2,
      writable: false,
    });
    expect(
      buildAutomationPlanningReceiptFromLocalPlan(nonWritableActivity),
    ).toBeNull();

    const nonConfigurableWrapper = { plannerProvenance: provenance };
    Object.defineProperty(nonConfigurableWrapper, 'plannerProvenance', {
      configurable: false,
      enumerable: true,
      value: provenance,
      writable: true,
    });
    expect(
      buildAutomationPlanningReceiptFromLocalPlan(nonConfigurableWrapper),
    ).toBeNull();

    const serialized = serializeAutomationPlanningReceipt(
      buildAutomationPlanningReceipt({ plan: plan() })!,
    )!;
    const parsed = JSON.parse(serialized) as {
      semantics: { notRecordedOrRetained: string[] };
    };
    Object.defineProperty(parsed.semantics.notRecordedOrRetained, '0', {
      configurable: true,
      enumerable: true,
      value: 'raw-provider-output',
      writable: false,
    });
    expect(serializeAutomationPlanningReceipt(parsed as never)).toBeNull();
  });

  it('uses one generic filename with no job or project identity', () => {
    expect(automationPlanningReceiptFilename()).toBe(
      AUTOMATION_PLANNING_RECEIPT_FILENAME,
    );
    expect(AUTOMATION_PLANNING_RECEIPT_FILENAME).toBe(
      `${APP_SLUG}-planning-receipt.json`,
    );
  });
});
