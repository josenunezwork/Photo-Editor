import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import * as portableStringSafety from '@/lib/automation/core/planningGoalSafety';

import { AutomationJobsDatabase } from './database';
import { methodJobJson } from './projectMethodPlan';
import {
  AUTOMATION_JOB_CRITIC_IDS,
  AUTOMATION_JOB_CRITIC_MAX_DELTA_BP,
  assertAutomationMetadataSafe,
  assertDurableAutomationMetadataSafe,
  automationJobNeedsAttention,
  decodeAutomationJobArtifact,
  decodeAutomationJobAttachment,
  decodeAutomationJobItem,
  decodeAutomationJobPlan,
  decodeAutomationJobRecord,
  hasAutomationJobAttentionCondition,
} from './types';
import { bytesToBase64 } from '@/lib/automation/generalImage/pixels';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeReplacementLogoFile } from '@/ui/projects/project-methods-lazy/projectMethodBrandMarkUi';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { captureLookPresetSnapshotV1 } from '@/lib/automation/project/captureLookPresetSnapshot';
import { PROJECT_BATCH_FORBIDDEN_PHOTO_ACTION_IDS } from '@/lib/automation/project/projectBatchActionPolicy';
import { createProjectMissionScopeV1 } from '@/lib/automation/project/validateProjectMissionScope';
import type { LibraryDocumentRef } from '@/lib/library/types';

function lookPlan(lookPresetSnapshots: unknown, includeSnapshots = true): Record<string, unknown> {
  return {
    schemaVersion: 1,
    kind: 'generic-v1',
    recipeId: 'look-job',
    recipeVersion: '1',
    recipeSnapshot: {
      id: 'look-job', name: 'Look Job', description: 'Apply a reviewed look.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'reviewed-look' }],
    },
    target: { kind: 'active-document', documentId: null },
    parameters: {}, attachments: [], steps: [],
    ...(includeSnapshots ? { lookPresetSnapshots } : {}),
  };
}

function adaptiveProjectPlan(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    kind: 'project-batch-v1',
    recipeId: 'adaptive-export',
    recipeVersion: 'project-updated-at:1',
    recipeSnapshot: { id: 'adaptive-export', name: 'Adaptive Export', description: 'Export an approved adaptive result.', loop: 'proofing-handoff', tags: ['adaptive'], steps: [{ type: 'export', export: { fileSuffix: 'adaptive', format: 'png', background: 'transparent', scale: 1 } }] },
    target: { kind: 'project', projectId: 'project-1' },
    parameters: {},
    attachments: [{ kind: 'project-document', id: 'attachment-1', projectId: 'project-1', documentRefId: 'document-1', name: 'Asset', approvedCanary: true }],
    steps: [{ id: 'preflight', label: 'Verify Project', sideEffect: 'none' }, { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' }, { id: 'record-report', label: 'Record Batch Report', sideEffect: 'none' }],
    goalEnvelopeSnapshot: { version: 'adaptive-goal-envelope-v1', profileId: 'project-l', goalDigest: 'a'.repeat(64), operations: [{ operation: 'set-layer-opacity', parameterBounds: [{ key: 'opacityBps', min: 1, max: 9999, unit: 'basis-points' }] }], requiredPostconditions: [{ metric: 'opacity-basis-points', comparator: 'gte', value: 1, tolerance: 0 }], measurement: { scope: 'active-layer', metrics: ['opacity-basis-points'], maxSamples: 1 }, maxTargets: 1, maxMutationsPerTarget: 1 },
    envelopeFingerprint: 'b'.repeat(64),
    envelopeProvenance: { kind: 'reviewed-adaptive-envelope-v1', reviewedAt: 1, approvedCanaryDocumentRefId: 'document-1' },
    ...overrides,
  };
}

it('stores a project plan with every export field a recipe may carry', () => {
  for (const resize of [{ mode: 'long-edge', value: 2000 }, { mode: 'pixels', width: 800, height: 600 }]) {
    const plan = adaptiveProjectPlan();
    const recipe = plan.recipeSnapshot as Record<string, unknown>;
    recipe.steps = [{ type: 'export', export: { fileSuffix: 'web', format: 'jpeg', background: 'white', quality: 0.8, scale: 1, resize, preset: 'web', metadataPolicy: 'strip-location' } }];
    expect(decodeAutomationJobPlan(plan)?.recipeSnapshot).toEqual(recipe);
  }
});

describe('automation job metadata safety', () => {
  it('reuses exact accepted string checks across reads and still refuses changed or durable-only violations', () => {
    const inspect = vi.spyOn(portableStringSafety, 'inspectPortableStringSafety');
    const accepted = 'Use the saved studio backdrop on catalogue photographs.';
    const refused = `${accepted} Bearer synthetic-token-123456`;
    try {
      assertAutomationMetadataSafe({ status: accepted });
      assertDurableAutomationMetadataSafe({ status: accepted });
      expect(inspect.mock.calls.filter(([value]) => value === accepted)).toHaveLength(1);
      for (let repeat = 0; repeat < 2; repeat++) {
        expect(() => assertAutomationMetadataSafe({ status: refused })).toThrow(/forbidden/u);
      }
      expect(inspect.mock.calls.filter(([value]) => value === refused)).toHaveLength(2);
      const portableOnly = 'Bearer of good news';
      assertAutomationMetadataSafe(portableOnly);
      expect(() => assertDurableAutomationMetadataSafe(portableOnly)).toThrow(/bearer/iu);
    } finally {
      inspect.mockRestore();
    }
  });

  it('rejects embedded credential and opaque payload substrings without rejecting ordinary prose', () => {
    const forbidden = [
      'note: sk-abcdefghijklmnopqrstuvwxyz1234',
      'aws AKIAIOSFODNN7EXAMPLE',
      'stripe sk_live_1234567890abcdefghijk',
      'Gemini AIza' + 'A'.repeat(35),
      'github ghp_123456789012345678901234567890123456',
      'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.signature_value',
      'header Bearer abcdefghijklmnopqrstuvwxyz.1234567890',
      'preview data:image/png;base64,AAABBBCCC',
      'link blob:https://example.test/opaque',
      `payload ${'A'.repeat(384)}`,
    ];
    forbidden.forEach((value) => expect(() => assertAutomationMetadataSafe(value)).toThrow(/forbidden/i));
    expect(() => assertAutomationMetadataSafe('Bearer of good news')).not.toThrow();
    expect(() => assertDurableAutomationMetadataSafe('Bearer not-a-log-value')).toThrow(/bearer/i);
    expect(() => assertAutomationMetadataSafe('Export the campaign image after the review is complete.')).not.toThrow();
  });
});

describe('durable look preset snapshots', () => {
  const snapshot = captureLookPresetSnapshotV1({
    id: 'reviewed-look', label: 'Reviewed Look',
    nodes: [{ type: 'brightness-contrast', params: { contrast: 0.2 } }],
  });

  it('requires complete V1 coverage while accepting legacy absence for recipes without a look', () => {
    expect(decodeAutomationJobPlan(lookPlan(undefined, false))).toBeNull();
    const noLook = lookPlan([], false);
    (noLook.recipeSnapshot as Record<string, unknown>).steps = [{ type: 'operator-note', note: 'Reviewed without a look.' }];
    expect(decodeAutomationJobPlan(noLook)?.lookPresetSnapshots).toBeUndefined();

    const explicitlyReviewedNoLook = lookPlan([], true);
    (explicitlyReviewedNoLook.recipeSnapshot as Record<string, unknown>).steps = [{ type: 'operator-note', note: 'Reviewed without a look.' }];
    const decoded = decodeAutomationJobPlan(explicitlyReviewedNoLook);
    expect(decoded).toHaveProperty('lookPresetSnapshots', []);
    expect(Object.prototype.hasOwnProperty.call(decoded, 'lookPresetSnapshots')).toBe(true);
  });

  it('rejects malformed and incompatible look snapshots', () => {
    expect(decodeAutomationJobPlan(lookPlan([{ ...snapshot, opEngineVersion: 'op-registry-v0' }]))).toBeNull();
    expect(decodeAutomationJobPlan(lookPlan([{ ...snapshot, nodes: [{ ...snapshot.nodes[0], params: { contrast: 0.2 } }] }]))).toBeNull();
    expect(decodeAutomationJobPlan(lookPlan([snapshot]))?.lookPresetSnapshots).toEqual([snapshot]);
  });
});

describe('durable project batch action policy', () => {
  it('continues to decode a normal denoise job', () => {
    const plan = lookPlan([], false);
    (plan.recipeSnapshot as Record<string, unknown>).steps = [{ type: 'apply-photo-action', action: 'denoise' }];
    expect(decodeAutomationJobPlan(plan)).not.toBeNull();
  });

  it.each(PROJECT_BATCH_FORBIDDEN_PHOTO_ACTION_IDS)('rejects persisted %s actions during durable plan decoding', (action) => {
    const plan = lookPlan([], false);
    (plan.recipeSnapshot as Record<string, unknown>).steps = [{ type: 'apply-photo-action', action }];
    expect(decodeAutomationJobPlan(plan)).toBeNull();
  });
});

describe('durable Project Mission scope', () => {
  const id = 'library-doc-ref-scope-test';
  const documents: LibraryDocumentRef[] = [{ id, title: 'Mission.png', width: 10, height: 10, layerCount: 1, thumbnail: 'data:image/png;base64,AA==', addedAt: 1, flag: 'pick', source: { kind: 'snapshot', tileDocumentId: 'never-persisted' } }];
  const scope = createProjectMissionScopeV1({ match: 'all', predicates: [{ field: 'flag', operator: 'eq', value: 'pick' }], order: 'project-order', take: null }, id, documents);

  it('accepts only a closed project-batch scope and keeps legacy omission valid', () => {
    const base = lookPlan([], false);
    (base.recipeSnapshot as Record<string, unknown>).steps = [{ type: 'operator-note', note: 'Legacy selection.' }];
    expect(decodeAutomationJobPlan(base)).not.toBeNull();
    expect(decodeAutomationJobPlan({ ...base, projectMissionScope: null })).toBeNull();
    expect(decodeAutomationJobPlan({ ...base, projectMissionScope: scope })).toBeNull();
    const batch = { ...base, kind: 'project-batch-v1', target: { kind: 'project', projectId: 'project-1' }, projectMissionScope: scope };
    expect(decodeAutomationJobPlan(batch)?.projectMissionScope).toEqual(scope);
    expect(decodeAutomationJobPlan({ ...batch, projectMissionScope: { ...scope, selectedTargetCount: 2 } })).toBeNull();
  });
});

describe('adaptive reader compatibility', () => {
  it('preserves legacy plans and strictly decodes an optional complete adaptive envelope', () => {
    const legacy = lookPlan([], false);
    (legacy.recipeSnapshot as Record<string, unknown>).steps = [{ type: 'operator-note', note: 'Legacy queued plan.' }];
    expect(decodeAutomationJobPlan(legacy)).not.toBeNull();
    const decoded = decodeAutomationJobPlan(adaptiveProjectPlan());
    expect(decoded?.goalEnvelopeSnapshot?.goalDigest).toBe('a'.repeat(64));
    expect(decoded?.envelopeFingerprint).toBe('b'.repeat(64));
  });

  it('rejects malformed, partial, and expanded adaptive persisted fields', () => {
    expect(decodeAutomationJobPlan(adaptiveProjectPlan({ envelopeFingerprint: null }))).toBeNull();
    expect(decodeAutomationJobPlan(adaptiveProjectPlan({ envelopeProvenance: { kind: 'reviewed-adaptive-envelope-v1', reviewedAt: 1, approvedCanaryDocumentRefId: 'document-1', extra: true } }))).toBeNull();
    expect(decodeAutomationJobPlan(adaptiveProjectPlan({ goalEnvelopeSnapshot: { version: 'adaptive-goal-envelope-v1', profileId: 'project-l' } }))).toBeNull();
  });

  it('decodes valid optional adaptive target receipts but rejects malformed receipt fields', () => {
    const decision = { kind: 'adaptive-resolved-decision-v1', digest: 'c'.repeat(64), measurements: { 'opacity-basis-points': 5000 }, operations: [{ operation: 'set-layer-opacity', params: { opacityBps: 6000 } }], postconditions: [{ metric: 'opacity-basis-points', passed: true, observed: 6000 }] };
    const verification = { kind: 'adaptive-verification-v1', digest: 'd'.repeat(64), measurements: { 'opacity-basis-points': 6000 }, postconditions: [{ metric: 'opacity-basis-points', passed: true, observed: 6000 }] };
    const item = { jobId: 'job-1', ordinal: 0, attachmentId: 'attachment-1', documentRefId: 'document-1', status: 'running', startedAt: 1, endedAt: null, exportCount: 0, skipReason: null, resolvedDecision: decision, adaptiveVerification: verification };
    expect(decodeAutomationJobItem(item)).toMatchObject({ resolvedDecision: decision, adaptiveVerification: verification });
    expect(decodeAutomationJobItem({ ...item, resolvedDecision: { ...decision, operations: [{ operation: 'set-layer-opacity', params: { opacityBps: 0 } }] } })).toBeNull();
    expect(decodeAutomationJobItem({ ...item, adaptiveVerification: { ...verification, extra: true } })).toBeNull();
  });
});

describe('project-document source witnesses', () => {
  it('round-trips only the strict metadata witness schema', () => {
    const attachment = { kind: 'project-document', id: 'project-document:p:a', projectId: 'p', documentRefId: 'a', name: 'Original', sourceWitness: { kind: 'file-metadata-v1', byteLength: 12, lastModified: 34 }, approvedCanary: true };
    expect(decodeAutomationJobAttachment(attachment)).toEqual(attachment);
    expect(decodeAutomationJobAttachment({ ...attachment, sourceWitness: { byteLength: 12, lastModified: 34 } })).toBeNull();
    expect(decodeAutomationJobAttachment({ ...attachment, tileDocumentId: 'never-persisted' })).toBeNull();
  });

  it('round-trips the exact v2 witness but rejects malformed or expanded metadata', () => {
    const witness = { kind: 'file-content-v2' as const, byteLength: 12, lastModified: 34, sha256: 'a'.repeat(64) };
    const attachment = { kind: 'project-document', id: 'project-document:p:a', projectId: 'p', documentRefId: 'a', name: 'Original', sourceWitness: witness };
    expect(decodeAutomationJobAttachment(attachment)).toEqual(attachment);
    expect(decodeAutomationJobAttachment({ ...attachment, sourceWitness: { ...witness, sha256: 'A'.repeat(64) } })).toBeNull();
    expect(decodeAutomationJobAttachment({ ...attachment, sourceWitness: { ...witness, path: '/private/original.png' } })).toBeNull();
    expect(JSON.stringify(attachment)).not.toContain('/private/');
  });
});

describe('automation report artifacts', () => {
  it('accepts bounded operational metrics and rejects data-bearing skipped reasons', () => {
    expect(decodeAutomationJobArtifact({ kind: 'report', id: 'report-1', name: 'Report', summary: 'Safe summary.', metrics: { processed: 1, skipped: 2, exported: 3, skippedReasons: ['Missing saved snapshot.'] }, createdAt: 1 })).toMatchObject({ kind: 'report', metrics: { processed: 1, skipped: 2, exported: 3 } });
    expect(decodeAutomationJobArtifact({ kind: 'report', id: 'report-1', name: 'Report', summary: 'Safe summary.', metrics: { processed: 1, skipped: 2, exported: 3, skippedReasons: ['data:image/png;base64,AAAA'] }, createdAt: 1 })).toBeNull();
  });
});

function attentionRecord(status: 'queued' | 'running' | 'paused' | 'failed' | 'interrupted' | 'succeeded' | 'cancelled'): Record<string, unknown> {
  const stepStatus = status === 'failed' ? 'failed' : status === 'cancelled' ? 'uncertain' : status === 'succeeded' ? 'succeeded' : status === 'running' ? 'running' : 'pending';
  const completedAt = 20;
  return {
    schemaVersion: 1, id: `attention-${status}`, dedupeKey: `attention-${status}`, createdAt: 1, updatedAt: 2,
    pinned: false,
    plan: {
      schemaVersion: 1, kind: 'generic-v1', recipeId: 'attention', recipeVersion: '1',
      recipeSnapshot: { id: 'attention', name: 'Attention', description: 'Test attention contract.', loop: 'proofing-handoff', tags: [], steps: [{ type: 'operator-note', note: 'Review the result.' }] },
      target: { kind: 'active-document', documentId: null }, parameters: {}, attachments: [], steps: [{ id: 'review', label: 'Review', sideEffect: 'external' }],
    },
    attempts: status === 'running' ? [{ status: 'running', number: 1, ownerId: 'worker', fencingEpoch: 1, startedAt: 10, endedAt: null, error: null }] : [],
    steps: [{ status: stepStatus, id: 'review', label: 'Review', sideEffect: 'external', startedAt: stepStatus === 'pending' ? null : 10, endedAt: stepStatus === 'pending' || stepStatus === 'running' ? null : completedAt, error: stepStatus === 'pending' || stepStatus === 'running' || stepStatus === 'succeeded' ? null : 'Review required.' }],
    artifacts: [], control: { kind: 'none' }, nextEventSequence: 0, fencingEpoch: status === 'running' ? 1 : 0,
    status, lease: status === 'running' ? { ownerId: 'worker', fencingEpoch: 1, expiresAt: 30 } : null,
    outcome: status === 'failed' ? { kind: 'failed', completedAt, error: 'Review required.' }
      : status === 'cancelled' ? { kind: 'cancelled', completedAt, reason: 'Review required.' }
        : status === 'succeeded' ? { kind: 'succeeded', completedAt } : null,
  };
}

describe('automation attention acknowledgement contract', () => {
  it('accepts a finite JavaScript-date marker only for durable attention-compatible states', () => {
    expect(decodeAutomationJobPlan(attentionRecord('paused').plan)).not.toBeNull();
    for (const status of ['paused', 'failed', 'interrupted', 'cancelled'] as const) {
      const decoded = decodeAutomationJobRecord({ ...attentionRecord(status), attentionReviewedAt: 100 });
      expect(decoded, status).not.toBeNull();
      expect(hasAutomationJobAttentionCondition(decoded!)).toBe(true);
      expect(automationJobNeedsAttention(decoded!)).toBe(false);
    }
    for (const status of ['queued', 'running', 'succeeded'] as const) {
      expect(decodeAutomationJobRecord({ ...attentionRecord(status), attentionReviewedAt: 10 })).toBeNull();
    }
    expect(decodeAutomationJobRecord({ ...attentionRecord('paused'), attentionReviewedAt: -1 })).toBeNull();
    expect(decodeAutomationJobRecord({ ...attentionRecord('paused'), attentionReviewedAt: Number.POSITIVE_INFINITY })).toBeNull();
    const unreviewed = decodeAutomationJobRecord(attentionRecord('paused'));
    expect(unreviewed && automationJobNeedsAttention(unreviewed)).toBe(true);
  });
});

describe('automation job not-before contract', () => {
  it('accepts only a non-negative finite integer wall-clock floor', () => {
    const scheduled = decodeAutomationJobRecord({
      ...attentionRecord('queued'),
      notBeforeAt: 1_000,
    });
    expect(scheduled?.notBeforeAt).toBe(1_000);
    expect(decodeAutomationJobRecord({ ...attentionRecord('queued'), notBeforeAt: -1 })).toBeNull();
    expect(decodeAutomationJobRecord({ ...attentionRecord('queued'), notBeforeAt: Number.POSITIVE_INFINITY })).toBeNull();
    expect(decodeAutomationJobRecord({ ...attentionRecord('queued'), notBeforeAt: 1.5 })).toBeNull();
  });
});

// ADR 0030 — durable Jobs snapshots are a trusted device-local store: a
// genuinely minted (tagged) recipe decodes back exactly; without its mint
// provenance tag the shared validator refuses the snapshot.
describe('minted-step recipe snapshots (ADR 0030)', () => {
  const mintedPlan = (tags: string[]): Record<string, unknown> => ({
    schemaVersion: 1,
    kind: 'generic-v1',
    recipeId: 'agent-run-minted-batch-recipe',
    recipeVersion: '1',
    recipeSnapshot: {
      id: 'agent-run-minted-batch-recipe',
      name: 'Reviewed Agent Run Result',
      description: 'Replay reviewed agent-run edits.',
      loop: 'product-cleanup',
      tags,
      steps: [
        { type: 'minted-effect-add', op: 'gaussian-blur', scope: 'layer', params: { stdDevX: 2, stdDevY: 2 }, opacityBps: 9000 },
        { type: 'minted-adjustment-add', op: 'brightness-contrast', scope: 'document', params: { brightness: 0.2 } },
        { type: 'minted-layer-property', visible: true, opacityBps: 8000, blendMode: 'multiply' },
      ],
    },
    target: { kind: 'active-document', documentId: null },
    parameters: {}, attachments: [], steps: [],
  });

  it('round-trips a tagged minted recipe snapshot through the durable decoder', () => {
    const decoded = decodeAutomationJobPlan(mintedPlan(['agent-run', 'agent-run-recipe-mint-v1']));
    expect(decoded).not.toBeNull();
    expect(decoded?.recipeSnapshot.steps).toEqual([
      { type: 'minted-effect-add', op: 'gaussian-blur', scope: 'layer', params: { stdDevX: 2, stdDevY: 2 }, opacityBps: 9000 },
      { type: 'minted-adjustment-add', op: 'brightness-contrast', scope: 'document', params: { brightness: 0.2 } },
      { type: 'minted-layer-property', visible: true, opacityBps: 8000, blendMode: 'multiply' },
    ]);
  });

  it('refuses a minted snapshot whose mint provenance tag is missing', () => {
    expect(decodeAutomationJobPlan(mintedPlan(['agent-run']))).toBeNull();
  });
});

describe('CR8 — the durable critic receipt', () => {
  const succeeded = (criticReceipt?: unknown): Record<string, unknown> => ({
    jobId: 'job-1', ordinal: 0, attachmentId: 'attachment-1', documentRefId: 'document-1',
    status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 1, skipReason: null,
    ...(criticReceipt === undefined ? {} : { criticReceipt }),
  });
  const receipt = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    kind: 'automation-job-critic-v1', executionAuthority: 'none', deltas: [], notMeasured: [], ...overrides,
  });

  it('freezes exactly eight unique wire ids', () => {
    // Parity with the evaluator's exported code set is proven through the
    // production compaction path in `projectBatchExecutor.test.ts`. It cannot
    // be proven here: the critic evaluator's own isolation scan allows exactly
    // one Jobs path to name that module, and this is not it.
    expect(Object.isFrozen(AUTOMATION_JOB_CRITIC_IDS)).toBe(true);
    expect(AUTOMATION_JOB_CRITIC_IDS).toHaveLength(8);
    expect(new Set(AUTOMATION_JOB_CRITIC_IDS).size).toBe(8);
  });

  it('accepts legacy absence, an empty receipt, and a full eight-id receipt', () => {
    expect(decodeAutomationJobItem(succeeded())?.criticReceipt).toBeUndefined();
    expect(decodeAutomationJobItem(succeeded(receipt()))?.criticReceipt).toEqual(receipt());
    const full = receipt({
      deltas: [{ criticId: 'highlight-clipping-introduced', deltaBp: 240 }, { criticId: 'white-balance-drifted', deltaBp: 0 }],
      notMeasured: ['perceptual-change-negligible', 'perceptual-change-large', 'zone-contrast-collapsed', 'chroma-gamut-clipped', 'tone-banding-suspected', ],
    });
    expect(decodeAutomationJobItem(succeeded(full))?.criticReceipt).toEqual(full);
    // shadow-clipping-introduced appears in neither array: measured, no finding.
    expect(decodeAutomationJobItem(succeeded(full))?.criticReceipt?.deltas.some((delta) => delta.criticId === 'shadow-clipping-introduced')).toBe(false);
  });

  it('rejects unknown keys, unknown ids, and any authority other than none', () => {
    expect(decodeAutomationJobItem(succeeded(receipt({ extra: true })))).toBeNull();
    expect(decodeAutomationJobItem(succeeded(receipt({ kind: 'automation-job-critic-v2' })))).toBeNull();
    expect(decodeAutomationJobItem(succeeded(receipt({ executionAuthority: 'local' })))).toBeNull();
    expect(decodeAutomationJobItem(succeeded(receipt({ executionAuthority: undefined })))).toBeNull();
    expect(decodeAutomationJobItem(succeeded(receipt({ notMeasured: ['not-a-critic'] })))).toBeNull();
    expect(decodeAutomationJobItem(succeeded(receipt({ deltas: [{ criticId: 'not-a-critic', deltaBp: 1 }] })))).toBeNull();
    expect(decodeAutomationJobItem(succeeded(receipt({ deltas: [{ criticId: 'white-balance-drifted', deltaBp: 1, severity: 'note' }] })))).toBeNull();
  });

  it('rejects duplicate, overlapping, out-of-order, and over-length id sets', () => {
    expect(decodeAutomationJobItem(succeeded(receipt({ notMeasured: ['white-balance-drifted', 'white-balance-drifted'] })))).toBeNull();
    expect(decodeAutomationJobItem(succeeded(receipt({
      deltas: [{ criticId: 'white-balance-drifted', deltaBp: 300 }], notMeasured: ['white-balance-drifted'],
    })))).toBeNull();
    expect(decodeAutomationJobItem(succeeded(receipt({ notMeasured: ['shadow-clipping-introduced', 'highlight-clipping-introduced'] })))).toBeNull();
    expect(decodeAutomationJobItem(succeeded(receipt({
      deltas: [{ criticId: 'shadow-clipping-introduced', deltaBp: 1 }, { criticId: 'highlight-clipping-introduced', deltaBp: 1 }],
    })))).toBeNull();
    expect(decodeAutomationJobItem(succeeded(receipt({ notMeasured: [...AUTOMATION_JOB_CRITIC_IDS, 'highlight-clipping-introduced'] })))).toBeNull();
  });

  it('bounds every delta to a safe integer from 0 through 20,000', () => {
    const withDelta = (deltaBp: unknown) => decodeAutomationJobItem(succeeded(receipt({ deltas: [{ criticId: 'zone-contrast-collapsed', deltaBp }] })));
    expect(withDelta(0)?.criticReceipt?.deltas[0]?.deltaBp).toBe(0);
    expect(withDelta(AUTOMATION_JOB_CRITIC_MAX_DELTA_BP)?.criticReceipt?.deltas[0]?.deltaBp).toBe(20_000);
    expect(withDelta(AUTOMATION_JOB_CRITIC_MAX_DELTA_BP + 1)).toBeNull();
    expect(withDelta(-1)).toBeNull();
    expect(withDelta(1.5)).toBeNull();
    expect(withDelta(Number.NaN)).toBeNull();
    expect(withDelta('240')).toBeNull();
  });

  it('permits a receipt only on a succeeded target', () => {
    const one = receipt({ deltas: [{ criticId: 'highlight-clipping-introduced', deltaBp: 240 }] });
    expect(decodeAutomationJobItem(succeeded(one))?.criticReceipt).toEqual(one);
    expect(decodeAutomationJobItem({ jobId: 'job-1', ordinal: 0, attachmentId: 'a', documentRefId: 'd', status: 'pending', startedAt: null, endedAt: null, exportCount: 0, skipReason: null, criticReceipt: one })).toBeNull();
    expect(decodeAutomationJobItem({ jobId: 'job-1', ordinal: 0, attachmentId: 'a', documentRefId: 'd', status: 'running', startedAt: 1, endedAt: null, exportCount: 0, skipReason: null, criticReceipt: one })).toBeNull();
    expect(decodeAutomationJobItem({ jobId: 'job-1', ordinal: 0, attachmentId: 'a', documentRefId: 'd', status: 'skipped', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: 'Source unavailable.', criticReceipt: one })).toBeNull();
    expect(decodeAutomationJobItem({ jobId: 'job-1', ordinal: 0, attachmentId: 'a', documentRefId: 'd', status: 'uncertain', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: 'Lost the lease.', criticReceipt: one })).toBeNull();
  });

  it('stores no prose, provider data, or image-shaped content', () => {
    const decoded = decodeAutomationJobItem(succeeded(receipt({ deltas: [{ criticId: 'chroma-gamut-clipped', deltaBp: 120 }] })));
    expect(decoded).not.toBeNull();
    expect(() => assertDurableAutomationMetadataSafe(decoded?.criticReceipt)).not.toThrow();
    expect(JSON.stringify(decoded?.criticReceipt)).not.toMatch(/Printer|Colourist|caution|note|thumbnail|pixel/i);
  });
});

describe('CR9 — the project-look rollout plan is decoded exactly', () => {
  function rolloutScope(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      kind: 'project-look-rollout-v1',
      executionAuthority: 'none',
      assignmentId: 'assignment-1',
      assignmentRecordDigest: 'digest-1',
      projectId: 'project-1',
      projectUpdatedAt: 1_000,
      canaryDocumentRefId: 'doc-canary',
      targetWitnesses: [
        { documentRefId: 'doc-a', ordinal: 0, headTileDocumentId: 'library/head-a', versionCount: 0 },
        { documentRefId: 'doc-b', ordinal: 1, headTileDocumentId: 'library/head-b', versionCount: 2 },
      ],
      recipeDigest: 'abcdef0123456789',
      excluded: [{ documentRefId: 'doc-c', reason: '“Sunset” is not a saved Library snapshot and will be skipped.' }],
      ...overrides,
    };
  }

  function rolloutPlan(scope: Record<string, unknown> = rolloutScope(), overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      schemaVersion: 1,
      kind: 'project-look-rollout-v1',
      recipeId: 'agent-run-minted',
      recipeVersion: '1',
      recipeSnapshot: {
        id: 'agent-run-minted', name: 'Minted look', description: 'One committed edit.',
        loop: 'product-cleanup', tags: ['agent-run', 'agent-run-recipe-mint-v1'],
        steps: [{ type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: 0.35 } }],
      },
      target: { kind: 'project', projectId: 'project-1' },
      parameters: {}, attachments: [], steps: [],
      projectLookRollout: scope,
      executionAuthority: 'none',
      ...overrides,
    };
  }

  it('accepts a well-formed rollout plan and keeps its literal authority', () => {
    const decoded = decodeAutomationJobPlan(rolloutPlan());

    expect(decoded?.kind).toBe('project-look-rollout-v1');
    expect(decoded?.executionAuthority).toBe('none');
    expect(decoded?.projectLookRollout?.targetWitnesses).toHaveLength(2);
  });

  it('rejects any authority other than the literal none', () => {
    expect(decodeAutomationJobPlan(rolloutPlan(rolloutScope(), { executionAuthority: undefined }))).toBeNull();
    expect(decodeAutomationJobPlan(rolloutPlan(rolloutScope({ executionAuthority: 'granted' })))).toBeNull();
    expect(decodeAutomationJobPlan(rolloutPlan(rolloutScope(), { resumePolicy: 'explicit-user-action' }))).toBeNull();
  });

  it('caps the scope at 23 others, so canary plus targets never exceeds 24', () => {
    const twentyThree = Array.from({ length: 23 }, (_unused, index) => ({
      documentRefId: `doc-${index.toString()}`, ordinal: index,
      headTileDocumentId: `library/head-${index.toString()}`, versionCount: 0,
    }));

    expect(decodeAutomationJobPlan(rolloutPlan(rolloutScope({ targetWitnesses: twentyThree })))).not.toBeNull();
    expect(decodeAutomationJobPlan(rolloutPlan(rolloutScope({
      targetWitnesses: [...twentyThree, { documentRefId: 'doc-23', ordinal: 23, headTileDocumentId: 'library/head-23', versionCount: 0 }],
    })))).toBeNull();
    expect(decodeAutomationJobPlan(rolloutPlan(rolloutScope({ targetWitnesses: [] })))).toBeNull();
  });

  it('rejects a canary listed as a target, a repeat, a gap, and a ref both run and skipped', () => {
    expect(decodeAutomationJobPlan(rolloutPlan(rolloutScope({
      targetWitnesses: [{ documentRefId: 'doc-canary', ordinal: 0, headTileDocumentId: 'library/head', versionCount: 0 }],
    })))).toBeNull();
    expect(decodeAutomationJobPlan(rolloutPlan(rolloutScope({
      targetWitnesses: [
        { documentRefId: 'doc-a', ordinal: 0, headTileDocumentId: 'library/head-a', versionCount: 0 },
        { documentRefId: 'doc-a', ordinal: 1, headTileDocumentId: 'library/head-a', versionCount: 0 },
      ],
    })))).toBeNull();
    expect(decodeAutomationJobPlan(rolloutPlan(rolloutScope({
      targetWitnesses: [{ documentRefId: 'doc-a', ordinal: 3, headTileDocumentId: 'library/head-a', versionCount: 0 }],
    })))).toBeNull();
    expect(decodeAutomationJobPlan(rolloutPlan(rolloutScope({
      excluded: [{ documentRefId: 'doc-a', reason: 'skipped' }],
    })))).toBeNull();
  });

  it('rejects a target already holding more versions than the cap allows', () => {
    expect(decodeAutomationJobPlan(rolloutPlan(rolloutScope({
      targetWitnesses: [{ documentRefId: 'doc-a', ordinal: 0, headTileDocumentId: 'library/head-a', versionCount: 6 }],
    })))).toBeNull();
  });

  it('keeps the rollout scope off every other job kind, and requires it on this one', () => {
    expect(decodeAutomationJobPlan(rolloutPlan(rolloutScope(), { kind: 'generic-v1' }))).toBeNull();
    expect(decodeAutomationJobPlan({ ...rolloutPlan(), projectLookRollout: undefined })).toBeNull();
  });

  it('rejects a scope pointing at a different project than the job target', () => {
    expect(decodeAutomationJobPlan(rolloutPlan(rolloutScope({ projectId: 'project-2' })))).toBeNull();
  });
});

describe('CR9 — the library-version receipt is evidence with exact states', () => {
  function item(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      jobId: 'job-1', ordinal: 0, attachmentId: 'attachment-1', documentRefId: 'doc-a',
      status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null,
      ...overrides,
    };
  }
  const committed = {
    version: 1, state: 'committed', versionId: 'version-1', priorTileId: 'library/head-a',
    currentTileId: 'library/head-edited', alternateVersionId: null, projectUpdatedAt: 1_001, at: 5,
  };

  it('accepts a committed receipt on a succeeded item', () => {
    expect(decodeAutomationJobItem(item({ libraryVersion: committed })))
      .toMatchObject({ libraryVersion: committed });
  });

  it('refuses a receipt whose pointers disagree with its own state', () => {
    expect(decodeAutomationJobItem(item({ libraryVersion: { ...committed, currentTileId: null } }))).toBeNull();
    expect(decodeAutomationJobItem(item({ libraryVersion: { ...committed, state: 'prepared' } }))).toBeNull();
    expect(decodeAutomationJobItem(item({ libraryVersion: { ...committed, alternateVersionId: 'v-2' } }))).toBeNull();
    // A put-back restored the pre-run version, so the head IS the prior tile.
    expect(decodeAutomationJobItem(item({
      libraryVersion: { ...committed, state: 'put-back', alternateVersionId: 'v-2' },
      reviewDecision: 'put-back',
    }))).toBeNull();
    expect(decodeAutomationJobItem(item({
      libraryVersion: { ...committed, state: 'put-back', currentTileId: 'library/head-a', alternateVersionId: 'v-2' },
      reviewDecision: 'put-back',
    }))).not.toBeNull();
  });

  it('binds receipt state to item status', () => {
    expect(decodeAutomationJobItem(item({ status: 'pending', startedAt: null, endedAt: null, libraryVersion: committed }))).toBeNull();
    expect(decodeAutomationJobItem(item({ status: 'running', endedAt: null, libraryVersion: committed }))).toBeNull();
    expect(decodeAutomationJobItem(item({
      status: 'running', endedAt: null,
      libraryVersion: { ...committed, state: 'prepared', currentTileId: null },
    }))).not.toBeNull();
    expect(decodeAutomationJobItem(item({ status: 'skipped', skipReason: 'no room', libraryVersion: committed }))).toBeNull();
  });

  it('refuses a verdict without a result, and a verdict that contradicts one', () => {
    expect(decodeAutomationJobItem(item({ reviewDecision: 'kept' }))).toBeNull();
    expect(decodeAutomationJobItem(item({ libraryVersion: committed, reviewDecision: 'put-back' }))).toBeNull();
    expect(decodeAutomationJobItem(item({ libraryVersion: committed, reviewDecision: 'maybe' }))).toBeNull();
    expect(decodeAutomationJobItem(item({ libraryVersion: committed, reviewDecision: 'kept' })))
      .toMatchObject({ reviewDecision: 'kept' });
  });

  it('refuses a receipt carrying anything but ids and times', () => {
    for (const forbidden of [
      { thumbnailTileId: 'x' }, { imageBytes: 1 }, { pixelData: [] }, { base64: 'AAA' },
    ]) {
      expect(decodeAutomationJobItem(item({ libraryVersion: { ...committed, ...forbidden } }))).toBeNull();
    }
  });
});

 it('preserves optional check counts and rejects impossible subsets while accepting legacy records', () => {
  const summary = { total: 3, completed: 3, processed: 1, skipped: 2, exported: 0, nextOrdinal: 3,
    activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe' };
  const record = { ...attentionRecord('succeeded'), batchSummary: summary };
  expect(decodeAutomationJobRecord(record)?.batchSummary?.needsCheck).toBeUndefined();
  expect(decodeAutomationJobRecord({ ...record, batchSummary: { ...summary, needsCheck: 1 } })?.batchSummary?.needsCheck).toBe(1);
  for (const needsCheck of [-1, 3, 0.5, '1'])
    expect(decodeAutomationJobRecord({ ...record, batchSummary: { ...summary, needsCheck } })).toBeNull();
  const item = { jobId: 'job', ordinal: 0, attachmentId: 'a', documentRefId: 'd', status: 'skipped',
    startedAt: 1, endedAt: 2, exportCount: 0, skipReason: 'Needs a check', needsCheck: true };
  expect(decodeAutomationJobItem(item)?.needsCheck).toBe(true);
  expect(decodeAutomationJobItem({ ...item, needsCheck: false })).toBeNull();
  expect(decodeAutomationJobItem({ ...item, status: 'succeeded', skipReason: null })).toBeNull();
 });

describe('project-method-v1 replacement-logo metadata safety', () => {
  const PNG_SIG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value >>> 0;
  });
  function crc32(bytes: Uint8Array): number {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }
  function makePngChunk(type: string, data: Uint8Array): Uint8Array {
    const out = new Uint8Array(data.length + 12);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    view.setUint32(data.length + 8, crc32(out.subarray(4, data.length + 8)), false);
    return out;
  }
  function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
    const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.byteLength; }
    return out;
  }
  function makePlainLogoPng(width = 32, height = 16): Uint8Array<ArrayBuffer> {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 20; data[i + 1] = 60; data[i + 2] = 140; data[i + 3] = 255;
    }
    return encodeRgba8Png({ width, height, data });
  }
  /** Builds a structurally valid plain PNG whose IDAT carries a literal ASCII string inside an uncompressed zlib block. */
  function makePlainPngContainingLatin1(secretText: string): Uint8Array {
    const payload = new TextEncoder().encode(secretText);
    // Stored zlib stream (CMF=0x78, FLG=0x01, final stored block 0x01 + LEN + NLEN + payload + adler32 placeholder).
    const zlib = new Uint8Array(2 + 5 + payload.length + 4);
    zlib[0] = 0x78; zlib[1] = 0x01;
    zlib[2] = 0x01;
    zlib[3] = payload.length & 0xff; zlib[4] = (payload.length >>> 8) & 0xff;
    const nlen = (~payload.length) & 0xffff;
    zlib[5] = nlen & 0xff; zlib[6] = (nlen >>> 8) & 0xff;
    zlib.set(payload, 7);
    const ihdr = new Uint8Array(13);
    const ihdrView = new DataView(ihdr.buffer);
    ihdrView.setUint32(0, 8, false);
    ihdrView.setUint32(4, 8, false);
    ihdr[8] = 8; ihdr[9] = 6;
    return concatBytes(PNG_SIG, makePngChunk('IHDR', ihdr), makePngChunk('IDAT', zlib), makePngChunk('IEND', new Uint8Array(0)));
  }

  const validPngBytes = makePlainLogoPng(32, 16);
  const validPngBase64 = bytesToBase64(validPngBytes);

  function projectMethodPlan(versionInput: Record<string, unknown> | string) {
    const hash = 'a'.repeat(64);
    return {
      schemaVersion: 1,
      kind: 'project-method-v1',
      recipeId: 'method-1',
      recipeVersion: '1',
      recipeSnapshot: {
        id: 'method-1',
        name: 'Lockers 2026',
        description: 'White background',
        loop: 'product-cleanup',
        tags: ['project-method'],
        steps: [{ type: 'fit-to-window' }],
      },
      target: { kind: 'project', projectId: 'project-1', projectName: 'Lockers' },
      parameters: {},
      attachments: [{ kind: 'project-document', id: 'method:doc-1', projectId: 'project-1', documentRefId: 'doc-1', name: 'Locker 1' }],
      steps: [
        { id: 'run-batch', label: 'Prepare results', sideEffect: 'none' },
        { id: 'record-report', label: 'Record report', sideEffect: 'none' },
      ],
      projectMethod: {
        versionJson: typeof versionInput === 'string' ? versionInput : JSON.stringify(versionInput),
        proofJson: JSON.stringify({ trials: [] }),
        projectCreatedAt: 1000,
        targets: [{
          documentRefId: 'doc-1',
          headTileDocumentId: 'tile-1',
          revisionAtAdd: 0,
          versionCount: 0,
          sourceJson: JSON.stringify({
            id: 'doc-1',
            sourceIdentity: 'doc-1',
            revision: 'snapshot:tile-1:0',
            originalByteDigest: hash,
            pixelDigest: hash,
            width: 320,
            height: 320,
            decoder: 'library-snapshot-composite-v1',
            orientation: 1,
            profile: 'srgb',
            originalProfile: null,
          }),
        }],
      },
    };
  }

  function validVersion(overrides: { purpose?: string; pngBase64?: string; width?: number; height?: number } = {}) {
    return {
      methodId: 'method-1',
      version: 1,
      definition: {
        schema: 'general-image-method-v6',
        name: 'Lockers 2026',
        purpose: overrides.purpose ?? 'White background, new logo, bottom right',
        artifact: {
          kind: 'recipe',
          limits: { steps: 64, pixels: 268435456, bytes: 1073741824, memoryBytes: 8589934592, checks: 32, milliseconds: 1200000 },
          logos: {
            policy: 'replace',
            mark: {
              pngBase64: overrides.pngBase64 ?? validPngBase64,
              sha256: 'b'.repeat(64),
              width: overrides.width ?? 32,
              height: overrides.height ?? 16,
              corner: 'bottom-right',
              size: 0.22,
              inset: 0.02,
            },
          },
        },
      },
    };
  }

  it('decodes a project-method plan and record carrying a real plain replacement-logo PNG', () => {
    const plan = projectMethodPlan(validVersion());
    const decodedPlan = decodeAutomationJobPlan(plan);
    expect(decodedPlan?.kind).toBe('project-method-v1');

    const record = {
      ...attentionRecord('succeeded'),
      plan,
      batchSummary: {
        total: 1, completed: 1, processed: 1, skipped: 0, exported: 0, nextOrdinal: 1,
        activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe',
      },
      steps: [
        { id: 'run-batch', label: 'Prepare results', sideEffect: 'none', status: 'succeeded', startedAt: 1, endedAt: 2, error: null },
        { id: 'record-report', label: 'Record report', sideEffect: 'none', status: 'succeeded', startedAt: 2, endedAt: 3, error: null },
      ],
    };
    expect(decodeAutomationJobRecord(record)?.plan.kind).toBe('project-method-v1');
  });

  it('refuses credentials inside the exempt base64 field and inside decoded Latin-1 bytes', () => {
    // Reviewer construction 1: PNG-signature string containing /AIza followed by 27 letters at the exempt path.
    const aizaInBase64 = `iVBORw0KGgoAAAA/AIza${'A'.repeat(27)}=`;
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ pngBase64: aizaInBase64 })))).toBeNull();

    // Structurally valid plain PNG whose base64 or decoded Latin-1 bytes contain credential patterns.
    const aizaInBytes = bytesToBase64(makePlainPngContainingLatin1(`prefix AIza${'B'.repeat(27)} suffix`));
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ pngBase64: aizaInBytes, width: 8, height: 8 })))).toBeNull();

    const bearerInBytes = bytesToBase64(makePlainPngContainingLatin1('Bearer synthetic-token-123'));
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ pngBase64: bearerInBytes, width: 8, height: 8 })))).toBeNull();

    const skInBytes = bytesToBase64(makePlainPngContainingLatin1('sk-synthetic1234567890'));
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ pngBase64: skInBytes, width: 8, height: 8 })))).toBeNull();
  });

  it('refuses duplicate-key or non-canonical versionJson so checked bytes always equal stored bytes', async () => {
    // Reviewer construction 2: duplicate key hiding a Bearer token before a harmless purpose.
    const baseJson = JSON.stringify(validVersion({ purpose: 'Simple background' }));
    const duplicateKeyJson = baseJson.replace(
      '"purpose":"Simple background"',
      '"purpose":"Bearer synthetic-token-123","purpose":"Simple background"',
    );
    expect(decodeAutomationJobPlan(projectMethodPlan(duplicateKeyJson))).toBeNull();

    // Non-canonical whitespace in versionJson is also refused even without a secret.
    const spacedJson = baseJson.replace('"purpose":"Simple background"', '"purpose": "Simple background"');
    expect(decodeAutomationJobPlan(projectMethodPlan(spacedJson))).toBeNull();

    // Duplicate key in a non-replace (keep) plan is also refused.
    const keepVersion = {
      methodId: 'method-1',
      version: 1,
      definition: { schema: 'general-image-method-v6', name: 'Lockers 2026', purpose: 'Simple background', artifact: { logos: { policy: 'keep' } } },
    };
    const keepDuplicateJson = JSON.stringify(keepVersion).replace(
      '"purpose":"Simple background"',
      '"purpose":"Bearer synthetic-token-123","purpose":"Simple background"',
    );
    expect(decodeAutomationJobPlan(projectMethodPlan(keepDuplicateJson))).toBeNull();

    // IndexedDB submit refuses both constructions.
    const db = new AutomationJobsDatabase({ databaseName: `brandfix-canonical-${crypto.randomUUID()}`, indexedDb: new IDBFactory() });
    await expect(db.submit({ dedupeKey: 'dup-key', plan: projectMethodPlan(duplicateKeyJson) as never })).rejects.toThrow();
    await expect(db.submit({ dedupeKey: 'aiza-key', plan: projectMethodPlan(validVersion({ pngBase64: `iVBORw0KGgoAAAA/AIza${'A'.repeat(27)}=` })) as never })).rejects.toThrow();
  });

  it('refuses invalid PNGs (32,768 and 32,769 bytes), ancillary chunks, bad CRCs, trailing bytes, and oversized IHDRs', () => {
    // Reviewer construction 3: invalid PNGs of 32,768 and 32,769 raw bytes starting with PNG signature.
    const invalid32768 = new Uint8Array(32_768);
    invalid32768.set(PNG_SIG, 0);
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ pngBase64: bytesToBase64(invalid32768) })))).toBeNull();

    const invalid32769 = new Uint8Array(32_769);
    invalid32769.set(PNG_SIG, 0);
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ pngBase64: bytesToBase64(invalid32769) })))).toBeNull();

    // Valid PNG with an ancillary tEXt chunk before IDAT must be refused.
    const textChunk = makePngChunk('tEXt', new TextEncoder().encode('Comment\0hello'));
    const withText = concatBytes(validPngBytes.subarray(0, 33), textChunk, validPngBytes.subarray(33));
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ pngBase64: bytesToBase64(withText) })))).toBeNull();

    // Corrupted CRC on IHDR must be refused.
    const badCrc = validPngBytes.slice();
    badCrc[32] = (badCrc[32]! ^ 0xff);
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ pngBase64: bytesToBase64(badCrc) })))).toBeNull();

    // Trailing byte after IEND must be refused.
    const withTrailer = concatBytes(validPngBytes, Uint8Array.of(0x00));
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ pngBase64: bytesToBase64(withTrailer) })))).toBeNull();

    // IHDR dimensions exceeding 1,024 px (or disagreeing with mark.width/height) must be refused.
    const oversizedPng = makePlainLogoPng(1025, 4);
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ pngBase64: bytesToBase64(oversizedPng), width: 1025, height: 4 })))).toBeNull();
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ pngBase64: validPngBase64, width: 64, height: 16 })))).toBeNull();

    // Original credential/format/oversize failures remain refused.
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ purpose: 'Bearer secret-token-123' })))).toBeNull();
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ pngBase64: 'Bearer secret-token-123' })))).toBeNull();
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ pngBase64: `/9j/4AAQ${'SkZJRgAB'.repeat(30)}` })))).toBeNull();
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ pngBase64: `iVBORw0KGgo${'A'.repeat(45000)}` })))).toBeNull();
  });

  it('runs credential patterns on every parsed string value of versionJson so JSON-escaped whitespace and escapes cannot hide secrets', async () => {
    // Reviewer finding 3a: Bearer followed by a tab (serialized as \\t by JSON.stringify) in definition.purpose.
    const bearerTabReplace = projectMethodPlan(validVersion({ purpose: 'Bearer\tsynthetic-token-123' }));
    expect(bearerTabReplace.projectMethod.versionJson).toContain('Bearer\\tsynthetic-token-123');
    expect(decodeAutomationJobPlan(bearerTabReplace)).toBeNull();

    // Newline-escaped Bearer and non-replace (keep) plans must also fail closed.
    expect(decodeAutomationJobPlan(projectMethodPlan(validVersion({ purpose: 'Bearer\nsynthetic-token-123' })))).toBeNull();
    const keepBearerTab = {
      methodId: 'method-1',
      version: 1,
      definition: {
        schema: 'general-image-method-v6',
        name: 'Lockers 2026',
        purpose: 'Bearer\tsynthetic-token-123',
        artifact: { logos: { policy: 'keep' } },
      },
    };
    expect(decodeAutomationJobPlan(projectMethodPlan(keepBearerTab))).toBeNull();

    // Unicode-escaped credential prefix (\u0041Iza...) inside versionJson must also be caught on parsed values.
    const unicodeEscapedJson = JSON.stringify(validVersion({ purpose: 'Simple background' })).replace(
      '"purpose":"Simple background"',
      `"purpose":"\\u0041Iza${'A'.repeat(35)}"`,
    );
    expect(decodeAutomationJobPlan(projectMethodPlan(unicodeEscapedJson))).toBeNull();

    // IndexedDB submit refuses the tab-escaped Bearer payload before persistence.
    const db = new AutomationJobsDatabase({ databaseName: `brandfix-escaped-${crypto.randomUUID()}`, indexedDb: new IDBFactory() });
    await expect(db.submit({ dedupeKey: 'bearer-tab-key', plan: bearerTabReplace as never })).rejects.toThrow();
  });

  it('accepts a look saved through the real picker path and round-trips it through IndexedDB byte for byte', async () => {
    const file = new File([makePlainLogoPng(80, 20)], 'shop-logo.png', { type: 'image/png' });
    const picked = await decodeReplacementLogoFile(file, {
      corner: 'bottom-right',
      inset: 0.02,
      targetSize: { width: 1200, height: 1200 },
    });
    expect(picked.ok).toBe(true);
    if (!picked.ok) return;

    const version = await handBuiltMethodVersion({
      ...HAND_BUILT_DEFAULTS,
      name: 'Lockers 2026',
      request: 'White background, new logo, bottom right',
      logos: { policy: 'replace', mark: picked.mark },
    });
    const versionJson = methodJobJson(version);
    expect(JSON.stringify(JSON.parse(versionJson))).toBe(versionJson);

    const plan = {
      ...projectMethodPlan(versionJson),
      recipeId: version.methodId,
      recipeVersion: String(version.version),
      recipeSnapshot: {
        id: version.methodId,
        name: version.definition.name,
        description: version.definition.purpose,
        loop: 'product-cleanup',
        tags: ['project-method'],
        steps: [{ type: 'fit-to-window' }],
      },
    };
    const db = new AutomationJobsDatabase({ databaseName: `brandfix-roundtrip-${crypto.randomUUID()}`, indexedDb: new IDBFactory() });
    const submitted = await db.submit({ dedupeKey: 'picker-roundtrip', plan: plan as never });
    expect(submitted.status).toBe('created');
    const loaded = await db.load(submitted.job.id);
    expect(loaded.corrupt).toBe(false);
    expect(loaded.job?.plan.projectMethod?.versionJson).toBe(versionJson);
  });

  it('applies the exact same plain-PNG, dimension, size-cap, and credential checks to approved marginText.marks', async () => {
    const validPng = makePlainLogoPng(64, 24);
    const validBase64 = bytesToBase64(validPng);
    const makeMarginVersion = (marks: unknown[]) => ({
      methodId: 'method-margin-1',
      version: 1,
      definition: {
        schema: 'general-image-method-v6',
        name: 'Lockers 2026',
        purpose: 'White background',
        artifact: {
          logos: { policy: 'keep' },
          marginText: { leaveOut: 'a'.repeat(64), marks },
        },
      },
    });

    // Valid plain PNG approved mark is accepted.
    const validPlan = projectMethodPlan(makeMarginVersion([
      { pngBase64: validBase64, sha256: 'b'.repeat(64), width: 64, height: 24 },
    ]));
    expect(decodeAutomationJobPlan(validPlan)).not.toBeNull();

    // Ancillary tEXt chunk inside an approved margin mark is refused.
    const textChunk = makePngChunk('tEXt', new TextEncoder().encode('Comment\0secret'));
    const withText = concatBytes(validPng.subarray(0, 33), textChunk, validPng.subarray(33));
    expect(decodeAutomationJobPlan(projectMethodPlan(makeMarginVersion([
      { pngBase64: bytesToBase64(withText), sha256: 'b'.repeat(64), width: 64, height: 24 },
    ])))).toBeNull();

    // Dimension mismatch and credential strings inside marginText.marks are refused.
    expect(decodeAutomationJobPlan(projectMethodPlan(makeMarginVersion([
      { pngBase64: validBase64, sha256: 'b'.repeat(64), width: 32, height: 24 },
    ])))).toBeNull();
    expect(decodeAutomationJobPlan(projectMethodPlan(makeMarginVersion([
      { pngBase64: 'Bearer secret-token-123456', sha256: 'b'.repeat(64), width: 64, height: 24 },
    ])))).toBeNull();
    // More than 24 approved marks is refused.
    const twentyFive = Array.from({ length: 25 }, (_, i) => ({
      pngBase64: validBase64,
      sha256: String(i).padStart(64, '0'),
      width: 64,
      height: 24,
    }));
    expect(decodeAutomationJobPlan(projectMethodPlan(makeMarginVersion(twentyFive)))).toBeNull();
  });
});
