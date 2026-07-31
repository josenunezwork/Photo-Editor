import { describe, expect, it } from 'vitest';

import {
  PROJECT_INTENT_TREATMENT_HANDOFF_V1_MAX_BYTES,
  buildProjectIntentTreatmentHandoffV1Fingerprint,
  createProjectIntentTreatmentHandoffV1,
  parseProjectIntentTreatmentHandoffV1,
  parseProjectIntentTreatmentHandoffV1Json,
  projectIntentTreatmentHandoffLaneCounts,
  serializeProjectIntentTreatmentHandoffV1,
} from './projectIntentTreatmentHandoff';
import { buildProjectIntentPlanV1Fingerprint, createProjectIntentPlanV1, projectIntentToolClassification } from './projectIntentPlan';

function sourcePlan() {
  return createProjectIntentPlanV1({
    project: { id: 'project-a', version: 4 },
    targets: [{ id: 'first', version: 1 }, { id: 'representative', version: 2 }],
    representativeTargetId: 'representative',
    replayableBatch: {
      classification: projectIntentToolClassification('gimpshop.run_project_batch'),
      lookPresetSnapshots: [],
      recipe: {
        id: 'clean-product', name: 'Clean Product', description: 'Remove sensor noise.', loop: 'product-cleanup', tags: ['treatment'],
        steps: [
          { type: 'resize-canvas', width: 1200, height: 900 },
          { type: 'apply-photo-action', action: 'denoise' },
          { type: 'add-text-layer', text: { content: 'New', position: { x: 10, y: 10 } } },
          { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } },
        ],
      },
    },
    oneOffActions: [{ id: 'review', toolName: 'gimpshop.run_editor_command', arguments: { id: 'editor.file.export' }, classification: projectIntentToolClassification('gimpshop.run_editor_command') }],
    capabilityGaps: [{ id: 'gap', capability: 'Manual crop review' }],
  });
}

function handoff() {
  return createProjectIntentTreatmentHandoffV1({
    createdAt: '2026-07-28T12:00:00.000Z', sourceOrigin: 'local-companion-unverified', sourcePlan: sourcePlan(),
  });
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort().map((key) => JSON.stringify(key) + ':' + canonicalJson(record[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

describe('Project Intent treatment handoff v1', () => {
  it('round-trips the canonical, origin-labelled source plan without manufacturing a provider artifact', () => {
    const created = handoff();
    const serialized = serializeProjectIntentTreatmentHandoffV1(created);
    expect(parseProjectIntentTreatmentHandoffV1Json(serialized)).toEqual({ handoff: created, errors: [] });
    expect(created.sourcePlan.representativeTargetId).toBe('representative');
    expect(created.sourcePlan.replayableBatch?.recipe).toEqual(sourcePlan().replayableBatch?.recipe);
    expect(Object.keys(created).sort()).toEqual(['createdAt', 'handoffFingerprint', 'kind', 'policy', 'sourceOrigin', 'sourcePlan', 'version']);
    expect(JSON.stringify(created)).not.toContain('providerLabel');
    expect(JSON.stringify(created)).not.toContain('consentToken');
  });

  it('preserves long absolute and relative paths through detached canonical handoff serialization', () => {
    for (const description of ['/Users/josenunez/Projects/' + 'asset-'.repeat(80) + 'source.png', 'assets/' + 'campaign/'.repeat(70) + 'source.png']) {
      const plan = sourcePlan();
      plan.replayableBatch!.recipe.description = description;
      const { planFingerprint: _ignored, ...unsignedPlan } = plan;
      plan.planFingerprint = buildProjectIntentPlanV1Fingerprint(unsignedPlan);
      const created = createProjectIntentTreatmentHandoffV1({ createdAt: '2026-07-28T12:00:00.000Z', sourceOrigin: 'imported-unverified', sourcePlan: plan });
      const serialized = serializeProjectIntentTreatmentHandoffV1(created);
      expect(parseProjectIntentTreatmentHandoffV1Json(serialized)).toEqual({ handoff: created, errors: [] });
    }
  });

  it('binds the exact source plan and detects source or handoff tampering', () => {
    const created = handoff();
    const altered = structuredClone(created);
    altered.sourcePlan.targets[0]!.id = 'changed';
    expect(parseProjectIntentTreatmentHandoffV1(altered).errors.join(' ')).toMatch(/sourcePlan.*planFingerprint/i);
    const forged = structuredClone(created);
    forged.sourcePlan.planFingerprint = 'project-intent-plan-v1:forged';
    forged.handoffFingerprint = buildProjectIntentTreatmentHandoffV1Fingerprint({
      kind: forged.kind, version: forged.version, createdAt: forged.createdAt, sourceOrigin: forged.sourceOrigin, policy: forged.policy, sourcePlan: forged.sourcePlan,
    });
    expect(parseProjectIntentTreatmentHandoffV1(forged).handoff).toBeNull();
  });

  it('requires the closed origin and exact current side-effect/canary route', () => {
    const created = handoff();
    expect(() => createProjectIntentTreatmentHandoffV1({ createdAt: created.createdAt, sourcePlan: created.sourcePlan, sourceOrigin: 'provider-verified' as never })).toThrow(/sourceOrigin/i);
    const invalid = sourcePlan();
    invalid.replayableBatch!.classification.canary = 'not-applicable';
    invalid.planFingerprint = 'forged';
    expect(() => createProjectIntentTreatmentHandoffV1({ createdAt: created.createdAt, sourceOrigin: created.sourceOrigin, sourcePlan: invalid })).toThrow(/sourcePlan/i);
    expect(() => createProjectIntentTreatmentHandoffV1({ ...created } as never)).toThrow(/output-only fields/i);
  });

  it('enforces the v3 treatment grammar and preserves one-off/gap lane counts without accepting them as replay', () => {
    const plan = sourcePlan();
    expect(projectIntentTreatmentHandoffLaneCounts(plan)).toEqual({ replayableBatches: 1, oneOffActions: 1, planningOnlyReads: 0, capabilityGaps: 1, canaryRequired: true });
    const planningOnly = structuredClone(plan);
    planningOnly.oneOffActions[0]!.classification.replay = 'never';
    expect(projectIntentTreatmentHandoffLaneCounts(planningOnly)).toMatchObject({ oneOffActions: 0, planningOnlyReads: 1 });
    const badRecipes = [
      { ...plan.replayableBatch!.recipe, parameters: [] },
      { ...plan.replayableBatch!.recipe, loop: 'social-variants' as const },
      { ...plan.replayableBatch!.recipe, steps: [{ type: 'export' as const, export: { fileSuffix: 'ai-treatment', format: 'png' as const } }] },
      { ...plan.replayableBatch!.recipe, steps: [{ type: 'apply-photo-action' as const, action: 'content-aware-fill' as const }, plan.replayableBatch!.recipe.steps[plan.replayableBatch!.recipe.steps.length - 1]!] },
      { ...plan.replayableBatch!.recipe, steps: [plan.replayableBatch!.recipe.steps[1]!, plan.replayableBatch!.recipe.steps[0]!, plan.replayableBatch!.recipe.steps[plan.replayableBatch!.recipe.steps.length - 1]!] },
      { ...plan.replayableBatch!.recipe, steps: [{ type: 'add-text-layer' as const, text: { content: 'No canvas' } }, plan.replayableBatch!.recipe.steps[plan.replayableBatch!.recipe.steps.length - 1]!] },
    ];
    badRecipes.forEach((recipe) => {
      const candidate = structuredClone(plan);
      candidate.replayableBatch!.recipe = recipe;
      candidate.planFingerprint = 'forged';
      expect(() => createProjectIntentTreatmentHandoffV1({ createdAt: '2026-07-28T12:00:00.000Z', sourceOrigin: 'imported-unverified', sourcePlan: candidate })).toThrow();
    });
  });

  it('rejects hostile objects, opaque/bidi payloads, noncanonical or duplicate JSON, and oversize input without throwing', () => {
    const created = handoff();
    const getter = Object.create(Object.prototype, { kind: { enumerable: true, configurable: true, get: () => created.kind } });
    expect(() => parseProjectIntentTreatmentHandoffV1(getter)).not.toThrow();
    expect(parseProjectIntentTreatmentHandoffV1(getter).handoff).toBeNull();
    const opaque = structuredClone(created);
    opaque.sourcePlan.project.id = 'data:image/png;base64,AAAA';
    expect(parseProjectIntentTreatmentHandoffV1(opaque).handoff).toBeNull();
    for (const credential of ['AKIAIOSFODNN7EXAMPLE', 'ASIAABCDEFGHIJKLMNOP', 'ASIA1234567890ABCDEF', 'ghp_123456789012345678901234567890123456', 'xoxb-123456789012345678901234', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.signature_value']) {
      const candidate = structuredClone(created);
      candidate.sourcePlan.project.id = credential;
      expect(parseProjectIntentTreatmentHandoffV1(candidate).handoff).toBeNull();
    }
    const temporaryAccessKeyPlan = sourcePlan();
    temporaryAccessKeyPlan.project.id = 'ASIAABCDEFGHIJKLMNOP';
    const { planFingerprint: _planFingerprint, ...unsignedPlan } = temporaryAccessKeyPlan;
    temporaryAccessKeyPlan.planFingerprint = buildProjectIntentPlanV1Fingerprint(unsignedPlan);
    expect(() => createProjectIntentTreatmentHandoffV1({ createdAt: created.createdAt, sourceOrigin: 'imported-unverified', sourcePlan: temporaryAccessKeyPlan })).toThrow(/forbidden opaque|credential/i);
    const canonicalCandidate = structuredClone(created);
    canonicalCandidate.sourcePlan = temporaryAccessKeyPlan;
    const { handoffFingerprint: _handoffFingerprint, ...unsignedHandoff } = canonicalCandidate;
    canonicalCandidate.handoffFingerprint = buildProjectIntentTreatmentHandoffV1Fingerprint(unsignedHandoff);
    const canonicalTemporaryKey = canonicalJson(canonicalCandidate);
    expect(parseProjectIntentTreatmentHandoffV1Json(canonicalTemporaryKey).handoff).toBeNull();
    expect(() => serializeProjectIntentTreatmentHandoffV1(canonicalCandidate)).toThrow(/forbidden opaque|credential/i);
    for (const payload of ['xapp-123456789012345678901234567890', 'aws_secret_access_key=abcdefghijklmnopqrstuvwxyz1234567890', 'base64 = SGVsbG8_', 'A'.repeat(228) + '\n' + 'A'.repeat(228), 'data:,hello', 'data:;base64,QUJDREVGR0g=', 'data:;charset=utf-8,hello', 'data:;charset=utf-8;base64,QUJDREVGR0g=', 'data:,%89PNG%0D%0A%1A%0A']) {
      const unsafePlan = sourcePlan();
      unsafePlan.replayableBatch!.recipe.description = payload;
      const { planFingerprint: _ignoredPlanFingerprint, ...unsafeUnsignedPlan } = unsafePlan;
      unsafePlan.planFingerprint = buildProjectIntentPlanV1Fingerprint(unsafeUnsignedPlan);
      expect(() => createProjectIntentTreatmentHandoffV1({ createdAt: created.createdAt, sourceOrigin: 'imported-unverified', sourcePlan: unsafePlan })).toThrow();
      const unsafeHandoff = { ...structuredClone(created), sourcePlan: unsafePlan };
      const { handoffFingerprint: _ignoredHandoffFingerprint, ...unsafeUnsignedHandoff } = unsafeHandoff;
      unsafeHandoff.handoffFingerprint = buildProjectIntentTreatmentHandoffV1Fingerprint(unsafeUnsignedHandoff);
      expect(parseProjectIntentTreatmentHandoffV1Json(canonicalJson(unsafeHandoff)).handoff).toBeNull();
    }
    const foldedTextPlan = sourcePlan();
    foldedTextPlan.replayableBatch!.recipe.steps = [
      { type: 'resize-canvas', width: 1200, height: 900 },
      { type: 'add-text-layer', text: { content: 'A'.repeat(192) + ' ' + 'A'.repeat(192), position: { x: 1, y: 1 } } },
      { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } },
    ];
    const { planFingerprint: _foldedPlanFingerprint, ...foldedUnsignedPlan } = foldedTextPlan;
    foldedTextPlan.planFingerprint = buildProjectIntentPlanV1Fingerprint(foldedUnsignedPlan);
    expect(() => createProjectIntentTreatmentHandoffV1({ createdAt: created.createdAt, sourceOrigin: 'imported-unverified', sourcePlan: foldedTextPlan })).toThrow();
    const foldedHandoff = { ...structuredClone(created), sourcePlan: foldedTextPlan };
    const { handoffFingerprint: _foldedHandoffFingerprint, ...foldedUnsignedHandoff } = foldedHandoff;
    foldedHandoff.handoffFingerprint = buildProjectIntentTreatmentHandoffV1Fingerprint(foldedUnsignedHandoff);
    expect(parseProjectIntentTreatmentHandoffV1Json(canonicalJson(foldedHandoff)).handoff).toBeNull();
    const nonEnumerableOutput = { createdAt: created.createdAt, sourceOrigin: created.sourceOrigin, sourcePlan: created.sourcePlan } as Record<string, unknown>;
    Object.defineProperty(nonEnumerableOutput, 'policy', { value: 'provider-approved' });
    expect(() => createProjectIntentTreatmentHandoffV1(nonEnumerableOutput as never)).toThrow(/output-only fields/i);
    const inheritedOutput = Object.create({ policy: 'provider-approved' }) as Record<string, unknown>;
    inheritedOutput.createdAt = created.createdAt;
    inheritedOutput.sourceOrigin = created.sourceOrigin;
    inheritedOutput.sourcePlan = created.sourcePlan;
    expect(() => createProjectIntentTreatmentHandoffV1(inheritedOutput as never)).toThrow(/must not inherit fields/i);
    const bidi = structuredClone(created);
    bidi.sourcePlan.project.id = 'bad\u202Eid';
    expect(parseProjectIntentTreatmentHandoffV1(bidi).handoff).toBeNull();
    const canonical = serializeProjectIntentTreatmentHandoffV1(created);
    expect(parseProjectIntentTreatmentHandoffV1Json(' ' + canonical).handoff).toBeNull();
    expect(parseProjectIntentTreatmentHandoffV1Json(canonical.replace('{', '{"kind":"other",')).handoff).toBeNull();
    expect(parseProjectIntentTreatmentHandoffV1Json(canonical + ' '.repeat(PROJECT_INTENT_TREATMENT_HANDOFF_V1_MAX_BYTES)).handoff).toBeNull();
  });
});
