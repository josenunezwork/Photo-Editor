import { describe, expect, it } from 'vitest';

import { captureLookPresetSnapshotV1 } from './captureLookPresetSnapshot';
import {
  PROJECT_INTENT_CANONICAL_TOOL_CLASSIFICATIONS,
  PROJECT_INTENT_PLAN_V1_MAX_BYTES,
  buildProjectIntentPlanV1Fingerprint,
  createProjectIntentPlanV1,
  parseProjectIntentPlanV1,
  parseProjectIntentPlanV1Json,
  projectIntentToolClassification,
  serializeProjectIntentPlanV1,
} from './projectIntentPlan';
import type { ProjectIntentPlanV1 } from './projectIntentPlan';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { OP_PRESETS } from '@/engine/ops/presets';

const recipe: AutomationRecipe = {
  id: 'project-denoise', name: 'Project denoise', description: 'Apply a repeatable cleanup.', loop: 'product-cleanup', tags: ['project'],
  steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'apply-look-preset', presetId: 'vivid' }],
};

function plan(): ProjectIntentPlanV1 {
  const vivid = OP_PRESETS.find((preset) => preset.id === 'vivid');
  if (!vivid) throw new Error('Missing vivid preset.');
  return createProjectIntentPlanV1({
    project: { id: 'project-1', version: 7 }, targets: [{ id: 'document-a', version: 3 }, { id: 'document-b', version: 4 }], representativeTargetId: 'document-a',
    replayableBatch: { recipe, lookPresetSnapshots: [captureLookPresetSnapshotV1(vivid)], classification: projectIntentToolClassification('gimpshop.run_project_batch') },
    oneOffActions: [{ id: 'review-export', toolName: 'gimpshop.run_editor_command', arguments: { id: 'editor.file.export' }, classification: projectIntentToolClassification('gimpshop.run_editor_command') }],
    capabilityGaps: [{ id: 'remove-background', capability: 'No local segmentation operation is available.' }],
  });
}

function refingerprint(value: ProjectIntentPlanV1): ProjectIntentPlanV1 {
  const { planFingerprint: _ignored, ...unsigned } = value;
  return { ...unsigned, planFingerprint: buildProjectIntentPlanV1Fingerprint(unsigned) };
}

describe('project intent plan v1', () => {
  it('permits CR/LF/tab only in executable text content while retaining portable metadata safety', () => {
    const artifact = plan();
    const withExecutableWhitespace = createProjectIntentPlanV1({
      project: artifact.project, targets: artifact.targets, representativeTargetId: artifact.representativeTargetId, oneOffActions: [], capabilityGaps: [],
      replayableBatch: {
        classification: projectIntentToolClassification('gimpshop.run_project_batch'), lookPresetSnapshots: artifact.replayableBatch!.lookPresetSnapshots,
        recipe: { ...recipe, steps: [{ type: 'resize-canvas', width: 1200, height: 900 }, { type: 'add-text-layer', text: { content: 'Line one\r\nLine\ttwo', position: { x: 1, y: 1 } } }, recipe.steps[1]!] },
      },
    });
    expect(withExecutableWhitespace.replayableBatch?.recipe.steps[1]).toMatchObject({ type: 'add-text-layer', text: { content: 'Line one\r\nLine\ttwo' } });
    expect(() => createProjectIntentPlanV1({
      project: artifact.project, targets: artifact.targets, representativeTargetId: artifact.representativeTargetId, oneOffActions: [], capabilityGaps: [],
      replayableBatch: { classification: projectIntentToolClassification('gimpshop.run_project_batch'), lookPresetSnapshots: [], recipe: { ...recipe, name: 'Bad\tname' } },
    })).toThrow(/portable|safe/i);
  });

  it('explicitly classifies all 19 canonical manifest tools', () => {
    expect(PROJECT_INTENT_CANONICAL_TOOL_CLASSIFICATIONS).toHaveLength(19);
    expect(PROJECT_INTENT_CANONICAL_TOOL_CLASSIFICATIONS.map((item) => item.toolName)).toEqual([
      'gimpshop.get_status', 'gimpshop.list_editor_commands', 'gimpshop.preview_editor_command', 'gimpshop.run_editor_command', 'gimpshop.get_creative_brief_example', 'gimpshop.plan_creative_brief', 'gimpshop.list_task_packs', 'gimpshop.get_task_pack_command', 'gimpshop.run_task_pack', 'gimpshop.create_blank_document', 'gimpshop.create_and_apply_recipe', 'gimpshop.create_and_apply_recipe_variant_queue', 'gimpshop.validate_recipe', 'gimpshop.import_recipe', 'gimpshop.apply_recipe', 'gimpshop.apply_photo_action', 'gimpshop.apply_recipe_with_variables', 'gimpshop.apply_recipe_variant_queue', 'gimpshop.run_project_batch',
    ]);
    expect(projectIntentToolClassification('gimpshop.run_project_batch')).toMatchObject({ scope: 'project', replay: 'batch-safe', canary: 'required' });
  });

  it('classifies unknown tools conservatively', () => {
    expect(projectIntentToolClassification('gimpshop.dynamic.unreviewed')).toEqual({ toolName: 'gimpshop.dynamic.unreviewed', scope: 'active-document', replay: 'interactive', consent: 'confirm-side-effect', canary: 'unsupported', retry: 'never-after-dispatch' });
  });

  it('round-trips only the frozen replay lane and one-off lane', () => {
    const artifact = plan();
    expect(parseProjectIntentPlanV1Json(serializeProjectIntentPlanV1(artifact))).toEqual({ errors: [], plan: artifact });
    expect(artifact.replayableBatch?.recipe).toEqual(recipe);
    expect(artifact.oneOffActions[0]?.classification.replay).toBe('interactive');
  });

  it('preserves an absent Library target revision without inventing a version', () => {
    const artifact = plan();
    const created = createProjectIntentPlanV1({
      project: artifact.project,
      targets: [{ ...artifact.targets[0]!, version: null }, artifact.targets[1]!],
      representativeTargetId: artifact.representativeTargetId,
      replayableBatch: artifact.replayableBatch,
      oneOffActions: artifact.oneOffActions,
      capabilityGaps: artifact.capabilityGaps,
    });
    expect(created.targets[0]?.version).toBeNull();
    expect(parseProjectIntentPlanV1Json(serializeProjectIntentPlanV1(created))).toEqual({ errors: [], plan: created });
  });

  it('requires a concrete project update version', () => {
    const artifact = plan();
    const invalid = { ...artifact, project: { ...artifact.project, version: null } };
    const parsed = parseProjectIntentPlanV1(invalid);
    expect(parsed).toEqual(expect.objectContaining({ plan: null }));
    expect(parsed.errors).toContain('project.version must be a non-negative safe integer.');
  });

  it('permits an intent with no replayable batch while retaining its bounded one-off lane', () => {
    const artifact = plan();
    const { replayableBatch: _none, ...oneOffOnly } = artifact;
    const created = createProjectIntentPlanV1({
      project: oneOffOnly.project,
      targets: oneOffOnly.targets,
      representativeTargetId: oneOffOnly.representativeTargetId,
      oneOffActions: oneOffOnly.oneOffActions,
      capabilityGaps: oneOffOnly.capabilityGaps,
    });
    expect(created).not.toHaveProperty('replayableBatch');
    expect(parseProjectIntentPlanV1Json(serializeProjectIntentPlanV1(created))).toEqual({ errors: [], plan: created });
  });

  it('rejects plans with no replayable batch, one-off action, or capability gap', () => {
    const artifact = plan();
    const { replayableBatch: _none, ...emptyPlan } = artifact;
    const invalid = refingerprint({ ...emptyPlan, oneOffActions: [], capabilityGaps: [] });
    const { kind: _kind, version: _version, planFingerprint: _fingerprint, ...input } = invalid;
    const expected = 'Project intent plan must include a replayable batch, one-off action, or capability gap.';

    expect(() => createProjectIntentPlanV1(input)).toThrow(expected);
    expect(parseProjectIntentPlanV1(invalid)).toEqual({ errors: [expected], plan: null });
    expect(parseProjectIntentPlanV1Json(JSON.stringify(invalid))).toEqual({ errors: [expected], plan: null });
  });

  it('reports an invalid declared replayable batch without adding an empty-plan error', () => {
    const artifact = plan();
    const invalid = refingerprint({
      ...artifact,
      replayableBatch: { ...artifact.replayableBatch!, recipe: { ...recipe, steps: Array.from({ length: 65 }, () => recipe.steps[0]!) } },
      oneOffActions: [],
      capabilityGaps: [],
    });
    const parsed = parseProjectIntentPlanV1(invalid);
    expect(parsed.plan).toBeNull();
    expect(parsed.errors).toContain('replayableBatch.recipe.steps must contain 1 through 64 dense steps.');
    expect(parsed.errors).not.toContain('Project intent plan must include a replayable batch, one-off action, or capability gap.');
  });

  it.each(['content-aware-fill', 'extract-palette', 'match-color-to-below'] as const)(
    'rejects %s from compiled and imported Project Intent V1 replayable batches',
    (action) => {
      const artifact = plan();
      const contextSensitiveRecipe: AutomationRecipe = {
        ...recipe,
        steps: [{ type: 'apply-photo-action', action }],
      };
      expect(() => createProjectIntentPlanV1({
        project: artifact.project,
        targets: artifact.targets,
        representativeTargetId: artifact.representativeTargetId,
        replayableBatch: {
          recipe: contextSensitiveRecipe,
          lookPresetSnapshots: [],
          classification: projectIntentToolClassification('gimpshop.run_project_batch'),
        },
        oneOffActions: [],
        capabilityGaps: [],
      })).toThrow(/cannot classify these photo actions as batch-safe/);

      const imported = refingerprint({
        ...artifact,
        replayableBatch: {
          ...artifact.replayableBatch!,
          recipe: contextSensitiveRecipe,
          lookPresetSnapshots: [],
        },
      });
      expect(parseProjectIntentPlanV1(imported)).toEqual(expect.objectContaining({
        plan: null,
        errors: expect.arrayContaining([expect.stringMatching(/Record capability gaps instead/)]),
      }));
    },
  );

  it('detaches bounded JSON-safe one-off arguments while leaving tool-schema validation to dispatch', () => {
    const artifact = plan();
    const argumentsValue: Record<string, unknown> = { id: 'editor.file.export', options: { format: 'png' } };
    const created = createProjectIntentPlanV1({
      project: artifact.project, targets: artifact.targets, representativeTargetId: artifact.representativeTargetId, capabilityGaps: [],
      oneOffActions: [{ ...artifact.oneOffActions[0]!, arguments: argumentsValue }],
    });
    (argumentsValue.options as { format: string }).format = 'jpeg';
    expect(created.oneOffActions[0]?.arguments).toEqual({ id: 'editor.file.export', options: { format: 'png' } });
  });

  it('rejects authority smuggling and unknown fields at the contract boundary', () => {
    const artifact = plan();
    for (const patch of [
      { oneOffActions: [{ ...artifact.oneOffActions[0], confirmed: true }] },
      { oneOffActions: [{ ...artifact.oneOffActions[0], arguments: { id: 'editor.file.export', nested: { allowUi: true } } }] },
      { oneOffActions: [{ ...artifact.oneOffActions[0], arguments: { rawProviderOutput: 'never portable' } }] },
      { replayableBatch: { ...artifact.replayableBatch, allowUi: true } },
      { replayableBatch: { ...artifact.replayableBatch, recipe: { ...recipe, parameters: [] } } },
    ]) {
      expect(parseProjectIntentPlanV1Json(JSON.stringify(refingerprint({ ...artifact, ...patch } as ProjectIntentPlanV1))).plan).toBeNull();
    }
    expect(() => createProjectIntentPlanV1({
      project: artifact.project, targets: artifact.targets, representativeTargetId: artifact.representativeTargetId, capabilityGaps: [],
      oneOffActions: [{ ...artifact.oneOffActions[0]!, arguments: { callback: () => undefined } }],
    })).toThrow(/JSON-safe plain records/i);
  });

  it('rejects nested prototype-setter keys from parsed JSON without mutating Object.prototype', () => {
    const artifact = plan();
    const prototypeArguments = JSON.parse('{"nested":{"__proto__":{"polluted":true},"constructor":{"prototype":{"alsoPolluted":true}}}}') as Record<string, unknown>;
    const invalid = refingerprint({ ...artifact, oneOffActions: [{ ...artifact.oneOffActions[0]!, arguments: prototypeArguments }] });
    expect(parseProjectIntentPlanV1Json(JSON.stringify(invalid)).plan).toBeNull();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).alsoPolluted).toBeUndefined();
  });

  it('keeps binary-like payload arrays out of one-off argument metadata', () => {
    const artifact = plan();
    const invalid = refingerprint({ ...artifact, oneOffActions: [{ ...artifact.oneOffActions[0]!, arguments: { id: 'editor.file.export', payload: [255, 0, 1, 2] } }] });
    expect(parseProjectIntentPlanV1Json(JSON.stringify(invalid))).toEqual(expect.objectContaining({
      plan: null,
      errors: expect.arrayContaining(['oneOffActions[0].arguments.payload contains a binary-like numeric payload array.']),
    }));
  });

  it('rejects nested export payload channels and reserved structure keys without mutating Object.prototype', () => {
    const artifact = plan();
    const exportValue = JSON.parse('{"fileSuffix":"proof","format":"png","opaquePayload":[255,0,1,2],"__proto__":{"polluted":true},"constructor":{"prototype":{"alsoPolluted":true}}}') as Record<string, unknown>;
    const candidate = { ...recipe, steps: [{ type: 'export', export: exportValue }] } as unknown as AutomationRecipe;
    expect(() => createProjectIntentPlanV1({
      project: artifact.project, targets: artifact.targets, representativeTargetId: artifact.representativeTargetId, oneOffActions: [], capabilityGaps: [],
      replayableBatch: { recipe: candidate, lookPresetSnapshots: [], classification: projectIntentToolClassification('gimpshop.run_project_batch') },
    })).toThrow(/unsupported fields|portable metadata/i);
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).alsoPolluted).toBeUndefined();
  });

  it('rejects malformed and oversized artifacts', () => {
    expect(parseProjectIntentPlanV1Json('{not json').plan).toBeNull();
    expect(parseProjectIntentPlanV1Json(JSON.stringify({ kind: 'wrong' })).plan).toBeNull();
    const serialized = serializeProjectIntentPlanV1(plan());
    const padded = serialized + ' '.repeat(PROJECT_INTENT_PLAN_V1_MAX_BYTES - new TextEncoder().encode(serialized).byteLength + 1);
    expect(parseProjectIntentPlanV1Json(padded).errors).toContain('Project intent plan exceeds the encoded byte limit.');
  });

  it('fails fast when dense one-off argument arrays exceed the property budget', () => {
    const artifact = plan();
    const argumentsValue = { items: Array.from({ length: 70_000 }, () => []) };
    const invalid = refingerprint({ ...artifact, oneOffActions: [{ ...artifact.oneOffActions[0]!, arguments: argumentsValue }] });
    const serialized = JSON.stringify(invalid);
    expect(new TextEncoder().encode(serialized).byteLength).toBeLessThanOrEqual(PROJECT_INTENT_PLAN_V1_MAX_BYTES);

    const parsed = parseProjectIntentPlanV1Json(serialized);
    expect(parsed.plan).toBeNull();
    expect(parsed.errors).toEqual(['oneOffActions arguments exceed the property limit.']);
    expect(parsed.errors.join(' ').length).toBeLessThan(128);

    const { kind: _kind, version: _version, planFingerprint: _fingerprint, ...input } = invalid;
    expect(() => createProjectIntentPlanV1(input)).toThrow(/property limit/i);
    try {
      createProjectIntentPlanV1(input);
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message.length).toBeLessThan(128);
    }
  });

  it('rejects provider-sensitive payloads from frozen recipes and capability gaps', () => {
    const artifact = plan();
    const recipeCases: AutomationRecipe[] = [
      { ...recipe, description: 'AIzaSyD123456789012345678901234567890123' },
      { ...recipe, steps: [{ type: 'operator-note', note: 'data:image/png;base64,AA==' }] },
    ];
    recipeCases.forEach((candidate) => expect(() => createProjectIntentPlanV1({
      project: artifact.project, targets: artifact.targets, representativeTargetId: artifact.representativeTargetId, oneOffActions: [], capabilityGaps: [],
      replayableBatch: { recipe: candidate, lookPresetSnapshots: [], classification: projectIntentToolClassification('gimpshop.run_project_batch') },
    })).toThrow(/non-portable sensitive or binary-like payload/i));
    expect(() => createProjectIntentPlanV1({
      project: artifact.project, targets: artifact.targets, representativeTargetId: artifact.representativeTargetId, oneOffActions: [],
      capabilityGaps: [{ id: 'sensitive-gap', capability: 'Bearer abcdefghijklmnopqrstuvwxyz123456' }],
    })).toThrow(/bounded portable capability text/i);
  });

  it('enforces the aggregate byte ceiling before object fingerprints or serialization', () => {
    const artifact = plan();
    const largeArguments = Object.fromEntries(Array.from({ length: 7 }, (_, index) => ['field' + index.toString(), ('x ').repeat(2_048)]));
    const actions = Array.from({ length: 16 }, (_, index) => ({
      ...artifact.oneOffActions[0]!, id: 'large-' + index.toString(), arguments: largeArguments,
    }));
    expect(() => createProjectIntentPlanV1({
      project: artifact.project, targets: artifact.targets, representativeTargetId: artifact.representativeTargetId, oneOffActions: actions, capabilityGaps: [],
    })).toThrow(/encoded byte limit/i);
    const oversized = refingerprint({ ...artifact, oneOffActions: actions });
    expect(parseProjectIntentPlanV1(oversized).errors).toContain('Project intent plan exceeds the encoded byte limit.');
    expect(() => serializeProjectIntentPlanV1(oversized)).toThrow(/encoded byte limit/i);
  });

  it('reserves fingerprint bytes at the ceiling and round-trips the largest accepted artifact exactly', () => {
    const artifact = plan();
    const candidate = (payloadLength: number): ProjectIntentPlanV1 => refingerprint({
      ...artifact,
      capabilityGaps: [],
      oneOffActions: Array.from({ length: 16 }, (_, index) => ({
        ...artifact.oneOffActions[0]!,
        id: 'near-limit-' + index.toString(),
        arguments: Object.fromEntries(Array.from({ length: 7 }, (_, fieldIndex) => ['field' + fieldIndex.toString(), 'x '.repeat(fieldIndex === 0 ? 1_000 + payloadLength : 1_000)])),
      })),
    });
    const byteLength = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
    let lower = 0;
    let upper = 1_000;
    while (lower < upper) {
      const midpoint = Math.ceil((lower + upper) / 2);
      if (byteLength(candidate(midpoint)) <= PROJECT_INTENT_PLAN_V1_MAX_BYTES) lower = midpoint;
      else upper = midpoint - 1;
    }
    const accepted = candidate(lower);
    const { kind: _kind, version: _version, planFingerprint: _fingerprint, ...input } = accepted;
    const created = createProjectIntentPlanV1(input);
    const serialized = serializeProjectIntentPlanV1(created);
    expect(new TextEncoder().encode(serialized).byteLength).toBeLessThanOrEqual(PROJECT_INTENT_PLAN_V1_MAX_BYTES);
    expect(parseProjectIntentPlanV1Json(serialized)).toEqual({ errors: [], plan: created });

    const overflow = candidate(lower + 1);
    const { planFingerprint: _overflowFingerprintForBase, ...unsignedOverflow } = overflow;
    expect(byteLength(unsignedOverflow)).toBeLessThanOrEqual(PROJECT_INTENT_PLAN_V1_MAX_BYTES);
    expect(byteLength(overflow)).toBeGreaterThan(PROJECT_INTENT_PLAN_V1_MAX_BYTES);
    const { kind: _overflowKind, version: _overflowVersion, planFingerprint: _overflowFingerprint, ...overflowInput } = overflow;
    expect(() => createProjectIntentPlanV1(overflowInput)).toThrow(/encoded byte limit/i);
    expect(parseProjectIntentPlanV1(overflow).errors).toContain('Project intent plan exceeds the encoded byte limit.');
  });

  it('includes project, ordered targets, recipe, actions, and classification in the fingerprint', () => {
    const artifact = plan();
    const variants = [
      { ...artifact, project: { ...artifact.project, version: 8 } },
      { ...artifact, targets: [...artifact.targets].reverse(), representativeTargetId: 'document-b' },
      { ...artifact, targets: [{ ...artifact.targets[0]!, version: null }, artifact.targets[1]!] },
      { ...artifact, replayableBatch: { ...artifact.replayableBatch!, recipe: { ...recipe, id: 'other-recipe' } } },
      { ...artifact, oneOffActions: [{ ...artifact.oneOffActions[0]!, id: 'other-action' }] },
      { ...artifact, oneOffActions: [{ ...artifact.oneOffActions[0]!, arguments: { id: 'editor.file.export', format: 'png' } }] },
      { ...artifact, oneOffActions: [{ ...artifact.oneOffActions[0]!, classification: { ...artifact.oneOffActions[0]!.classification, retry: 'safe-before-dispatch' } }] },
    ] as ProjectIntentPlanV1[];
    variants.forEach((variant) => expect(buildProjectIntentPlanV1Fingerprint((({ planFingerprint: _ignored, ...unsigned }) => unsigned)(variant))).not.toBe(artifact.planFingerprint));
  });

  it('does not permit a batch-safe action to project into project-batch-v1', () => {
    const artifact = plan();
    const invalid = refingerprint({ ...artifact, oneOffActions: [{ id: 'batch-here', toolName: 'gimpshop.run_project_batch', arguments: {}, classification: projectIntentToolClassification('gimpshop.run_project_batch') }] });
    expect(parseProjectIntentPlanV1Json(JSON.stringify(invalid)).plan).toBeNull();
  });
});
