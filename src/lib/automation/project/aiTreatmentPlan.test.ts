import { describe, expect, it } from 'vitest';

import {
  AI_TREATMENT_PORTABLE_LOOK_IDS,
  AI_TREATMENT_MAX_PROJECT_REF_CHARS,
  AI_TREATMENT_MAX_SELECTED_PROJECT_REF_CHARS,
  AI_TREATMENT_MAX_SELECTED_PROJECT_REFS,
  buildAiTreatmentPlanFingerprint,
  createAiTreatmentPlanArtifact,
  extractAiTreatmentRecipeProposal,
  aiTreatmentReplaySafeRecipeErrors,
  validateAiTreatmentV3DetachedRecipe,
  parseAiTreatmentPlanArtifact,
  serializeAiTreatmentPlanArtifact,
  aiTreatmentPlanLookPresetSnapshots,
  aiTreatmentPortableLookSnapshot,
} from './aiTreatmentPlan';
import type { AiTreatmentPlanArtifact, AiTreatmentPlanArtifactV2 } from './aiTreatmentPlan';
import { type AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { parseAutomationRecipeJson } from '@/lib/automation/recipe/recipeValidation';
import { OP_PRESETS } from '@/engine/ops/presets';
import { captureLookPresetSnapshotV1 } from './captureLookPresetSnapshot';
import { assertValidLookPresetSnapshots, type LookPresetSnapshotV1 } from './lookPresetSnapshots';

const recipe: AutomationRecipe = {
  id: 'treatment-denoise', name: 'Treatment Denoise', description: 'Reduce sensor noise.', loop: 'product-cleanup', tags: ['ai'],
  steps: [
    { type: 'apply-photo-action', action: 'denoise' },
    { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } },
  ],
};

function artifact() {
  return createAiTreatmentPlanArtifact({
    createdAt: '2026-07-27T12:00:00.000Z', goal: 'Keep the texture, remove only chroma noise.', modelLabel: 'Gemini Flash', providerLabel: 'Gemini',
    projectId: 'project-1', projectUpdatedAt: 42, recipeSnapshot: recipe, selectedProjectRefIds: ['document-a'],
    toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 2, tool: 'gimpshop.apply_recipe' }],
  });
}

function reFingerprint(plan: AiTreatmentPlanArtifact): AiTreatmentPlanArtifact {
  const { planFingerprint: _ignored, ...unsigned } = plan;
  return { ...unsigned, planFingerprint: buildAiTreatmentPlanFingerprint(unsigned) };
}

describe('AI treatment plan artifact', () => {
  it('exposes the v3 grammar as a detached, provider-neutral recipe validator', () => {
    const validated = validateAiTreatmentV3DetachedRecipe(recipe, []);
    expect(validated).toEqual({ errors: [], result: { recipe, lookPresetSnapshots: [] } });
    const invalid = validateAiTreatmentV3DetachedRecipe({ ...recipe, parameters: [] }, []);
    expect(invalid.result).toBeNull();
    expect(invalid.errors.join(' ')).toMatch(/must not declare recipe parameters/i);
  });

  it('treats detached v3 validation as a hostile unknown boundary and rejects resize-only recipes', () => {
    const accessorRecipe = Object.create(Object.prototype, {
      id: { enumerable: true, configurable: true, get: () => recipe.id },
    });
    expect(validateAiTreatmentV3DetachedRecipe(accessorRecipe, []).result).toBeNull();
    const cyclic = structuredClone(recipe) as AutomationRecipe & { self?: unknown };
    cyclic.self = cyclic;
    expect(validateAiTreatmentV3DetachedRecipe(cyclic, []).result).toBeNull();
    const tokenRecipe = { ...recipe, description: 'AWS AKIAIOSFODNN7EXAMPLE' };
    expect(validateAiTreatmentV3DetachedRecipe(tokenRecipe, []).result).toBeNull();
    for (const payload of ['ASIAABCDEFGHIJKLMNOP', 'xapp-123456789012345678901234567890', 'aws_secret_access_key=abcdefghijklmnopqrstuvwxyz1234567890', 'base64 = SGVsbG8_', 'A'.repeat(228) + '\n' + 'A'.repeat(228)]) {
      expect(validateAiTreatmentV3DetachedRecipe({ ...recipe, description: payload }, []).result).toBeNull();
    }
    for (const path of ['/Users/person/Projects/' + 'asset-'.repeat(80) + 'source.png', ('assets/' + 'campaign/'.repeat(70) + 'source.png')]) {
      expect(validateAiTreatmentV3DetachedRecipe({ ...recipe, description: path }, []).result).toMatchObject({ recipe: { description: path } });
    }
    const foldedExecutableText = {
      ...recipe,
      steps: [
        { type: 'resize-canvas' as const, width: 1200, height: 900 },
        { type: 'add-text-layer' as const, text: { content: 'A'.repeat(192) + '\n' + 'A'.repeat(192), position: { x: 1, y: 1 } } },
        recipe.steps[1]!,
      ],
    };
    expect(validateAiTreatmentV3DetachedRecipe(foldedExecutableText, []).result).toBeNull();
    expect(validateAiTreatmentV3DetachedRecipe({
      ...foldedExecutableText,
      steps: [
        foldedExecutableText.steps[0]!,
        { type: 'add-text-layer', text: { content: 'A'.repeat(192) + ' ' + 'A'.repeat(192), position: { x: 1, y: 1 } } },
        foldedExecutableText.steps[2]!,
      ],
    }, []).result).toBeNull();
    const resizeOnly = { ...recipe, steps: [{ type: 'resize-canvas' as const, width: 1200, height: 900 }, recipe.steps[1]!] };
    expect(validateAiTreatmentV3DetachedRecipe(resizeOnly, []).errors.join(' ')).toMatch(/resize-canvas alone/i);
  });

  it('round-trips a strict metadata-only treatment plan', () => {
    const plan = artifact();
    expect(parseAiTreatmentPlanArtifact(serializeAiTreatmentPlanArtifact(plan))).toEqual({ artifact: plan, errors: [] });
  });

  it('detects tampering and rejects secret, pixel, and base64 fields', () => {
    const plan = artifact();
    expect(parseAiTreatmentPlanArtifact(JSON.stringify({ ...plan, goal: 'Changed after approval.' })).errors).toContain('planFingerprint does not match the plan contents.');
    for (const field of ['apiKey', 'pixelData', 'base64Response']) {
      const result = parseAiTreatmentPlanArtifact(JSON.stringify({ ...plan, [field]: 'not allowed' }));
      expect(result.artifact).toBeNull();
      expect(result.errors.join(' ')).toMatch(/unsupported fields|not permitted/i);
    }
    const nestedSecret = { ...plan, recipeSnapshot: { ...plan.recipeSnapshot, credentials: 'never portable' } };
    expect(parseAiTreatmentPlanArtifact(JSON.stringify(nestedSecret)).artifact).toBeNull();
  });

  it('permits intended goal/text whitespace but rejects bidi and format controls', () => {
    const multiline = createAiTreatmentPlanArtifact({ ...artifact(), goal: 'Keep grain.\nUse a\tgentle pass.\rNo smoothing.' });
    expect(parseAiTreatmentPlanArtifact(serializeAiTreatmentPlanArtifact(multiline)).artifact?.goal).toContain('\n');
    for (const mark of ['\u061c', '\u200e', '\u200f', '\u202e']) {
      expect(() => createAiTreatmentPlanArtifact({ ...artifact(), goal: 'unsafe' + mark })).toThrow();
    }
  });

  it('fails closed rather than throwing on deeply nested small JSON imports', () => {
    for (const depth of [5_000, 20_000]) {
      const nestedObject = '{"x":'.repeat(depth) + 'null' + '}'.repeat(depth);
      const nestedArray = '{"x":' + '['.repeat(depth) + 'null' + ']'.repeat(depth) + '}';
      expect(() => parseAiTreatmentPlanArtifact(nestedObject)).not.toThrow();
      expect(parseAiTreatmentPlanArtifact(nestedObject).artifact).toBeNull();
      expect(() => parseAiTreatmentPlanArtifact(nestedArray)).not.toThrow();
      expect(parseAiTreatmentPlanArtifact(nestedArray).artifact).toBeNull();
    }
  });

  it('rejects duplicate refs and unsupported UI or side-effect command summaries', () => {
    const plan = artifact();
    const duplicate = { ...plan, selectedProjectRefIds: ['document-a', 'document-a'] };
    const badCommand = { ...plan, toolCallSummaries: [{ ...plan.toolCallSummaries[0], command: 'run-editor-command' }] };
    expect(parseAiTreatmentPlanArtifact(JSON.stringify(duplicate)).artifact).toBeNull();
    expect(parseAiTreatmentPlanArtifact(JSON.stringify(badCommand)).artifact).toBeNull();
  });

  it('canonicalizes refs before fingerprinting and enforces the same bounds for imports and creation', () => {
    const plan = artifact();
    const normalized = createAiTreatmentPlanArtifact({ ...plan, selectedProjectRefIds: [' document-a '] });
    expect(normalized.selectedProjectRefIds).toEqual(['document-a']);
    expect(parseAiTreatmentPlanArtifact(JSON.stringify(normalized))).toEqual({ artifact: normalized, errors: [] });

    const trimCollision = { ...plan, selectedProjectRefIds: [' document-a ', 'document-a'] };
    expect(parseAiTreatmentPlanArtifact(JSON.stringify(reFingerprint(trimCollision))).artifact).toBeNull();
    expect(() => createAiTreatmentPlanArtifact({ ...plan, selectedProjectRefIds: [' document-a ', 'document-a'] })).toThrow(/unique after trimming/i);

    const maxRef = 'ref-'.repeat(AI_TREATMENT_MAX_PROJECT_REF_CHARS / 4);
    const maxRefs = Array.from({ length: AI_TREATMENT_MAX_SELECTED_PROJECT_REFS }, (_, index) => 'ref-' + index.toString());
    expect(createAiTreatmentPlanArtifact({ ...plan, projectId: maxRef, selectedProjectRefIds: maxRefs }).selectedProjectRefIds).toEqual(maxRefs);
    expect(() => createAiTreatmentPlanArtifact({ ...plan, projectId: maxRef + 'x' })).toThrow(/projectId/i);
    expect(() => createAiTreatmentPlanArtifact({ ...plan, selectedProjectRefIds: [maxRef + 'x'] })).toThrow(/at most 512/i);
    expect(() => createAiTreatmentPlanArtifact({ ...plan, selectedProjectRefIds: Array.from({ length: AI_TREATMENT_MAX_SELECTED_PROJECT_REFS + 1 }, (_, index) => 'ref-' + index.toString()) })).toThrow(/1 to 1000/i);
    const aggregate = Array.from({ length: 512 }, (_, index) => ('r' + index.toString().padStart(3, '0') + '-').repeat(103).slice(0, 512));
    expect(aggregate.join('').length).toBe(AI_TREATMENT_MAX_SELECTED_PROJECT_REF_CHARS);
    expect(createAiTreatmentPlanArtifact({ ...plan, selectedProjectRefIds: aggregate }).selectedProjectRefIds).toEqual(aggregate);
    expect(() => createAiTreatmentPlanArtifact({ ...plan, selectedProjectRefIds: [...aggregate, 'extra'] })).toThrow(/metadata limit/i);
  });

  it('retains the 1 MiB artifact import cap', () => {
    const serialized = JSON.stringify(artifact());
    const exact = serialized + ' '.repeat(1024 * 1024 - new TextEncoder().encode(serialized).byteLength);
    expect(parseAiTreatmentPlanArtifact(exact).artifact).not.toBeNull();
    expect(parseAiTreatmentPlanArtifact(exact + ' ').errors).toContain('AI treatment plan is too large to import.');
  });

  it('requires a fully bound treatment recipe that creates one final AI-treatment PNG', () => {
    const plan = artifact();
    const noExport = { ...plan, recipeSnapshot: { ...recipe, steps: [recipe.steps[0]!] } };
    const exportFirst = { ...plan, recipeSnapshot: { ...recipe, steps: [recipe.steps[1]!, recipe.steps[0]!] } };
    const multipleExports = { ...plan, recipeSnapshot: { ...recipe, steps: [...recipe.steps, recipe.steps[1]!] } };
    const uiStep = { ...plan, recipeSnapshot: { ...recipe, steps: [{ type: 'fit-to-window' as const }, recipe.steps[1]!] } };
    const parameterized = { ...plan, recipeSnapshot: { ...recipe, parameters: [] } };
    const wrongFormat = { ...plan, recipeSnapshot: { ...recipe, steps: [recipe.steps[0]!, { type: 'export' as const, export: { fileSuffix: 'ai-treatment', format: 'jpeg' as const } }] } };
    const wrongSuffix = { ...plan, recipeSnapshot: { ...recipe, steps: [recipe.steps[0]!, { type: 'export' as const, export: { fileSuffix: 'other', format: 'png' as const } }] } };
    for (const invalid of [noExport, exportFirst, multipleExports, uiStep, parameterized, wrongFormat, wrongSuffix]) {
      expect(parseAiTreatmentPlanArtifact(JSON.stringify(invalid)).artifact).toBeNull();
    }
    expect(extractAiTreatmentRecipeProposal([
      { agentCommand: { command: 'run-recipe-json', payload: noExport.recipeSnapshot } },
    ]).recipe).toBeNull();
  });

  it('restricts portable AI treatment replay to the product-cleanup designer loop', () => {
    expect(aiTreatmentReplaySafeRecipeErrors(recipe)).toEqual([]);
    const otherSupportedLoops: Exclude<AutomationRecipe['loop'], 'product-cleanup'>[] = [
      'social-variants',
      'thumbnail-cover',
      'watermark-branding',
      'proofing-handoff',
    ];
    otherSupportedLoops.forEach((loop) => {
      const candidate = { ...recipe, loop };
      expect(aiTreatmentReplaySafeRecipeErrors(candidate)).toContain('must use the product-cleanup designer loop.');
      const proposal = extractAiTreatmentRecipeProposal([
        { agentCommand: { command: 'run-recipe-json', payload: candidate } },
      ]);
      expect(proposal.recipe).toBeNull();
      expect(proposal.errors).toContain('Agent Command 1 recipe must use the product-cleanup designer loop.');
    });
  });

  it('leaves loop aliases and unsupported loop values to the base recipe parser', () => {
    for (const loop of ['product_cleanup', 'retouching']) {
      const parsed = parseAutomationRecipeJson(JSON.stringify({ ...recipe, loop }));
      expect(parsed.recipe).toBeNull();
      expect(parsed.errors).toContain('loop must be one of the supported designer loop kinds.');
      const proposal = extractAiTreatmentRecipeProposal([
        { agentCommand: { command: 'run-recipe-json', payload: { ...recipe, loop } } },
      ]);
      expect(proposal.recipe).toBeNull();
      expect(proposal.errors).toContain('Agent Command 1 does not contain a valid recipe.');
    }
  });

  it('permits witnessed text and canvas mutations while rejecting context-dependent photo actions', () => {
    const plan = artifact();
    const expanded = {
      ...plan,
      recipeSnapshot: {
        ...recipe,
        steps: [
          { type: 'resize-canvas' as const, width: 1200, height: 1200 },
          { type: 'add-text-layer' as const, text: { content: 'Summer collection' } },
          recipe.steps[1]!,
        ],
      },
      toolCallSummaries: [{ ...plan.toolCallSummaries[0], stepCount: 3 }],
    };
    expect(parseAiTreatmentPlanArtifact(JSON.stringify(expanded)).artifact).toBeNull(); // stale fingerprint is never accepted
    expect(createAiTreatmentPlanArtifact({
      ...plan,
      recipeSnapshot: expanded.recipeSnapshot,
      toolCallSummaries: expanded.toolCallSummaries,
    }).recipeSnapshot.steps).toHaveLength(3);
    expect(() => createAiTreatmentPlanArtifact({
      ...plan,
      recipeSnapshot: { ...recipe, steps: [{ type: 'apply-photo-action', action: 'extract-palette' }, recipe.steps[1]!] },
    })).toThrow(/workspace, selection, or another layer/i);
  });

  it('keeps arbitrary instruction text while requiring one coherent provider recipe', () => {
    const strangeGoal = 'Make it “quiet”, not sterile; preserve 35mm grain + #4B5563.';
    expect(createAiTreatmentPlanArtifact({ ...artifact(), goal: strangeGoal }).goal).toBe(strangeGoal);
    const proposal = extractAiTreatmentRecipeProposal([
      { agentCommand: { command: 'run-recipe-json', payload: recipe }, toolCall: { name: 'gimpshop.apply_recipe' } },
    ]);
    expect(proposal).toMatchObject({ errors: [], recipe: { id: recipe.id }, summaries: [{ command: 'run-recipe-json', stepCount: 2 }] });
    const conflicting = extractAiTreatmentRecipeProposal([
      { agentCommand: { command: 'run-recipe-json', payload: recipe } },
      { agentCommand: { command: 'create-and-run-recipe-json', payload: { json: { ...recipe, id: 'other-recipe' } } } },
    ]);
    expect(conflicting.recipe).toBeNull();
    expect(conflicting.errors).toContain('Provider run contains conflicting recipe proposals.');
  });

  it('rejects opaque or credential payloads in allowed metadata strings even when re-fingerprinted', () => {
    const opaqueValues = [
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
      'A'.repeat(512),
      'sk-abcdefghijklmnopqrstuvwxyz1234567890',
      'AIza' + 'A'.repeat(35),
      'Bearer abcdefghijklmnopqrstuvwxyz.1234567890',
    ];
    const mutateStringFields = [
      (plan: AiTreatmentPlanArtifact, payload: string) => { plan.goal = payload; },
      (plan: AiTreatmentPlanArtifact, payload: string) => { plan.modelLabel = payload; },
      (plan: AiTreatmentPlanArtifact, payload: string) => { plan.providerLabel = payload; },
      (plan: AiTreatmentPlanArtifact, payload: string) => { plan.projectId = payload; },
      (plan: AiTreatmentPlanArtifact, payload: string) => { plan.selectedProjectRefIds[0] = payload; },
      (plan: AiTreatmentPlanArtifact, payload: string) => { plan.recipeSnapshot.id = payload; },
      (plan: AiTreatmentPlanArtifact, payload: string) => { plan.recipeSnapshot.name = payload; },
      (plan: AiTreatmentPlanArtifact, payload: string) => { plan.recipeSnapshot.description = payload; },
      (plan: AiTreatmentPlanArtifact, payload: string) => { plan.recipeSnapshot.tags[0] = payload; },
      (plan: AiTreatmentPlanArtifact, payload: string) => { plan.toolCallSummaries[0]!.tool = payload; },
    ];

    const textPlan = createAiTreatmentPlanArtifact({
      ...artifact(),
      recipeSnapshot: {
        ...recipe,
        steps: [
          { type: 'resize-canvas', width: 1200, height: 1200 },
          { type: 'add-text-layer', text: { content: 'New collection', name: 'Headline' } },
          recipe.steps[1]!,
        ],
      },
      toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 3, tool: 'gimpshop.apply_recipe' }],
    });
    mutateStringFields.push(
      (plan, payload) => { (plan.recipeSnapshot.steps.find((step) => step.type === 'add-text-layer') as Extract<AutomationRecipe['steps'][number], { type: 'add-text-layer' }>).text.content = payload; },
      (plan, payload) => { (plan.recipeSnapshot.steps.find((step) => step.type === 'add-text-layer') as Extract<AutomationRecipe['steps'][number], { type: 'add-text-layer' }>).text.name = payload; },
    );

    opaqueValues.forEach((payload) => {
      mutateStringFields.forEach((mutate) => {
        const plan = JSON.parse(JSON.stringify(textPlan)) as AiTreatmentPlanArtifact;
        mutate(plan, payload);
        const result = parseAiTreatmentPlanArtifact(JSON.stringify(reFingerprint(plan)));
        expect(result.artifact).toBeNull();
        expect(result.errors).toContain('AI treatment plan contains forbidden opaque, image, or credential content.');
      });
    });
  });

  it('requires canonical UTC dates and safe provider display labels', () => {
    const plan = artifact();
    for (const mutated of [
      { ...plan, createdAt: '2026-02-31T12:00:00.000Z' },
      { ...plan, providerLabel: ' Gemini' },
      { ...plan, modelLabel: 'Gemini\nFlash' },
      { ...plan, providerLabel: 'Gemini\u202e' },
    ]) {
      expect(parseAiTreatmentPlanArtifact(JSON.stringify(reFingerprint(mutated)))).toMatchObject({ artifact: null });
    }
  });

  it('applies the metadata scan and bounded free-text policy in create and serialize paths', () => {
    expect(() => createAiTreatmentPlanArtifact({ ...artifact(), goal: 'data:image/png;base64,AAABBBCCC' })).toThrow(/forbidden opaque, image, or credential content/i);
    const unsafe = JSON.parse(JSON.stringify(artifact())) as AiTreatmentPlanArtifact;
    unsafe.recipeSnapshot.description = 'Bearer abcdefghijklmnopqrstuvwxyz.1234567890';
    expect(() => serializeAiTreatmentPlanArtifact(reFingerprint(unsafe))).toThrow(/forbidden opaque, image, or credential content/i);
    expect(() => createAiTreatmentPlanArtifact({ ...artifact(), goal: 'A'.repeat(32_769) })).toThrow(/at most 32768 characters/i);

    const creativeGoal = 'Turn this into a sun-warmed, editorial 35 mm story: preserve freckles, keep the candid motion, soften only the chroma noise, and make the teal shadows feel like an early Wong Kar-wai frame.';
    expect(createAiTreatmentPlanArtifact({ ...artifact(), goal: creativeGoal }).goal).toBe(creativeGoal);
  });

  it('dual-reads exact v2 standard artifacts but rejects legacy portable looks', () => {
    const v3 = artifact();
    const unsigned: Omit<AiTreatmentPlanArtifactV2, 'planFingerprint'> = {
      artifactKind: v3.artifactKind,
      createdAt: v3.createdAt,
      goal: v3.goal,
      modelLabel: v3.modelLabel,
      projectId: v3.projectId,
      projectUpdatedAt: v3.projectUpdatedAt,
      providerLabel: v3.providerLabel,
      recipeSnapshot: v3.recipeSnapshot,
      selectedProjectRefIds: v3.selectedProjectRefIds,
      toolCallSummaries: v3.toolCallSummaries,
      version: 2,
    };
    const legacy: AiTreatmentPlanArtifactV2 = { ...unsigned, planFingerprint: buildAiTreatmentPlanFingerprint(unsigned) };
    expect(parseAiTreatmentPlanArtifact(JSON.stringify(legacy)).artifact?.version).toBe(2);
    const lookRecipe = { ...recipe, steps: [{ type: 'apply-look-preset' as const, presetId: 'vivid' }, recipe.steps[1]!] };
    const bad = { ...legacy, recipeSnapshot: lookRecipe } as AiTreatmentPlanArtifact;
    const signedBad = reFingerprint(bad);
    expect(parseAiTreatmentPlanArtifact(JSON.stringify(signedBad)).artifact).toBeNull();
    const wrongActiveLayer = {
      ...legacy,
      recipeSnapshot: { ...recipe, steps: [{ type: 'add-text-layer' as const, text: { content: 'Title' } }, { type: 'apply-photo-action' as const, action: 'denoise' }, recipe.steps[1]!] },
      toolCallSummaries: [{ command: 'run-recipe-json' as const, stepCount: 3, tool: 'gimpshop.apply_recipe' }],
    };
    const signedWrongActive = { ...wrongActiveLayer, planFingerprint: buildAiTreatmentPlanFingerprint(wrongActiveLayer as Omit<AiTreatmentPlanArtifactV2, 'planFingerprint'>) };
    expect(parseAiTreatmentPlanArtifact(JSON.stringify(signedWrongActive)).artifact).toBeNull();
    const lateResize = {
      ...legacy,
      recipeSnapshot: { ...recipe, steps: [{ type: 'add-text-layer' as const, text: { content: 'Title' } }, { type: 'resize-canvas' as const, width: 1200, height: 1200 }, recipe.steps[1]!] },
      toolCallSummaries: [{ command: 'run-recipe-json' as const, stepCount: 3, tool: 'gimpshop.apply_recipe' }],
    };
    expect(parseAiTreatmentPlanArtifact(JSON.stringify({ ...lateResize, planFingerprint: buildAiTreatmentPlanFingerprint(lateResize as Omit<AiTreatmentPlanArtifactV2, 'planFingerprint'>) })).artifact).toBeNull();
  });

  it('requires an exact complete portable snapshot in v3 and fingerprints it', () => {
    const preset = OP_PRESETS.find((candidate) => candidate.id === 'vivid');
    expect(preset).toBeDefined();
    const snapshot = captureLookPresetSnapshotV1(preset!);
    const lookRecipe: AutomationRecipe = { ...recipe, id: 'portable-vivid', steps: [{ type: 'apply-look-preset', presetId: 'vivid' }, recipe.steps[1]!] };
    const plan = createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: lookRecipe, toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 2, tool: 'gimpshop.apply_recipe' }], lookPresetSnapshots: [snapshot] });
    expect(plan.version).toBe(3);
    expect(aiTreatmentPlanLookPresetSnapshots(plan)).toEqual([snapshot]);
    const tampered = JSON.parse(JSON.stringify(plan)) as AiTreatmentPlanArtifact & { lookPresetSnapshots: typeof snapshot[] };
    tampered.lookPresetSnapshots[0]!.label = 'Changed';
    expect(parseAiTreatmentPlanArtifact(JSON.stringify(tampered)).artifact).toBeNull();
    for (const snapshots of [[], [snapshot, snapshot], [captureLookPresetSnapshotV1(OP_PRESETS.find((candidate) => candidate.id === 'sepia')!)]] as unknown[]) {
      expect(() => createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: lookRecipe, lookPresetSnapshots: snapshots as never })).toThrow();
    }
    expect(createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: { ...lookRecipe, steps: [{ type: 'apply-photo-action', action: 'denoise' }, lookRecipe.steps[0]!, lookRecipe.steps[1]!] }, toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 3, tool: 'gimpshop.apply_recipe' }], lookPresetSnapshots: [snapshot] }).recipeSnapshot.steps).toHaveLength(3);
  });

  it('accepts phase-ordered compound treatment plans and rejects phase violations', () => {
    const snapshot = captureLookPresetSnapshotV1(OP_PRESETS.find((candidate) => candidate.id === 'vivid')!);
    const exportStep = recipe.steps[1]!;
    const compound = (steps: AutomationRecipe['steps']) => createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: { ...recipe, steps }, lookPresetSnapshots: [snapshot], toolCallSummaries: [{ command: 'run-recipe-json', stepCount: steps.length, tool: 'gimpshop.apply_recipe' }] });
    expect(compound([{ type: 'apply-photo-action', action: 'denoise' }, { type: 'apply-look-preset', presetId: 'vivid' }, exportStep]).recipeSnapshot.steps).toHaveLength(3);
    expect(compound([{ type: 'resize-canvas', width: 1200, height: 1200 }, { type: 'apply-look-preset', presetId: 'vivid' }, { type: 'add-text-layer', text: { content: 'Title' } }, exportStep]).recipeSnapshot.steps).toHaveLength(4);
    expect(compound([{ type: 'apply-photo-action', action: 'denoise' }, { type: 'apply-photo-action', action: 'dehaze' }, { type: 'apply-look-preset', presetId: 'vivid' }, exportStep]).recipeSnapshot.steps).toHaveLength(4);
    expect(compound([{ type: 'resize-canvas', width: 1200, height: 1200 }, { type: 'apply-look-preset', presetId: 'vivid' }, { type: 'add-text-layer', text: { content: 'Title' } }, exportStep]).recipeSnapshot.steps).toHaveLength(4);
    const invalid = [
      [{ type: 'apply-look-preset', presetId: 'vivid' }, { type: 'apply-look-preset', presetId: 'vivid' }, exportStep],
      [{ type: 'apply-look-preset', presetId: 'vivid' }, { type: 'apply-photo-action', action: 'denoise' }, exportStep],
      [{ type: 'add-text-layer', text: { content: 'Title' } }, { type: 'apply-photo-action', action: 'denoise' }, exportStep],
      [{ type: 'add-text-layer', text: { content: 'Title' } }, exportStep],
      [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'resize-canvas', width: 1200, height: 1200 }, exportStep],
      [{ type: 'resize-canvas', width: 1200, height: 1200 }, { type: 'resize-canvas', width: 1000, height: 1000 }, exportStep],
      [{ type: 'apply-photo-action', action: 'extract-palette' }, exportStep],
    ] as AutomationRecipe['steps'][];
    invalid.forEach((steps) => expect(() => compound(steps)).toThrow());
    expect(() => createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: { ...recipe, steps: [{ type: 'apply-look-preset', presetId: 'vivid' }, exportStep] }, lookPresetSnapshots: [], toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 2, tool: 'gimpshop.apply_recipe' }] })).toThrow();
  });

  it('requires every v3 fixed text position to fit its leading normalized canvas', () => {
    const steps: AutomationRecipe['steps'] = [
      { type: 'resize-canvas', width: 1200, height: 800 },
      { type: 'add-text-layer', text: { content: 'Top left', position: { x: 0, y: 0 } } },
      { type: 'add-text-layer', text: { content: 'Bottom edge', position: { x: 1199, y: 799 } } },
      { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } },
    ];
    expect(createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: { ...recipe, steps }, toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 4, tool: 'gimpshop.apply_recipe' }]}).recipeSnapshot.steps).toHaveLength(4);
    for (const position of [{ x: 1200, y: 0 }, { x: 0, y: 800 }, { x: -1, y: 0 }, { x: 0, y: -1 }]) {
      const invalid = [...steps];
      invalid[1] = { type: 'add-text-layer', text: { content: 'Outside', position } };
      expect(() => createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: { ...recipe, steps: invalid }, toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 4, tool: 'gimpshop.apply_recipe' }]})).toThrow(/position|coordinate/i);
    }
    const fractional = [...steps];
    fractional[1] = { type: 'add-text-layer', text: { content: 'Fractional', position: { x: 1.5, y: 2 } } };
    expect(() => createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: { ...recipe, steps: fractional }, toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 4, tool: 'gimpshop.apply_recipe' }]})).toThrow(/safe integer pixel/i);
  });

  it('rejects altered, relabeled, and sentinel portable look snapshots without consulting a live preset registry', () => {
    const snapshot = captureLookPresetSnapshotV1(OP_PRESETS.find((candidate) => candidate.id === 'vivid')!);
    const lookRecipe: AutomationRecipe = { ...recipe, steps: [{ type: 'apply-look-preset', presetId: 'vivid' }, recipe.steps[1]!] };
    const variants = [
      { ...snapshot, label: 'Changed' },
      { ...snapshot, label: 'sentinel \u202e label' },
      { ...snapshot, nodes: [{ ...snapshot.nodes[0]!, params: { ...snapshot.nodes[0]!.params, vibrance: 0.3 } }, ...snapshot.nodes.slice(1)] },
    ];
    variants.forEach((lookPresetSnapshot) => expect(() => createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: lookRecipe, lookPresetSnapshots: [lookPresetSnapshot], toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 2, tool: 'gimpshop.apply_recipe' }] })).toThrow(/audited policy|safe text/i));
  });

  it('requires every built-in look to receive one immutable audited portable snapshot', () => {
    expect(AI_TREATMENT_PORTABLE_LOOK_IDS).toEqual(OP_PRESETS.map((preset) => preset.id));
    for (const preset of OP_PRESETS) {
      const snapshot = captureLookPresetSnapshotV1(preset);
      const lookRecipe: AutomationRecipe = { ...recipe, steps: [{ type: 'apply-look-preset', presetId: preset.id }, recipe.steps[1]!] };
      const plan = createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: lookRecipe, lookPresetSnapshots: [snapshot], toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 2, tool: 'gimpshop.apply_recipe' }] });
      expect(aiTreatmentPlanLookPresetSnapshots(plan)).toEqual([snapshot]);
    }
  });

  it('keeps a plan reviewed against a superseded look loading with exactly the values it was approved with', () => {
    // Sepia as audited before the 2026-11-16 retune (the photo filter then ran at full opacity).
    const [superseded] = assertValidLookPresetSnapshots([{ schemaVersion: 1, opEngineVersion: 'op-registry-v1', id: 'sepia', label: 'Sepia', nodes: [
      { type: 'black-white', params: { red: 0.4, yellow: 0.6, green: 0.4, cyan: 0.5, blue: 0.2, magenta: 0.6 }, opacity: 1, enabled: true },
      { type: 'photo-filter', params: { color: '#a06a2c', density: 0.55, preserveLuminosity: true }, opacity: 1, enabled: true },
    ] }]) as [LookPresetSnapshotV1];
    const lookRecipe: AutomationRecipe = { ...recipe, steps: [{ type: 'apply-look-preset', presetId: 'sepia' }, recipe.steps[1]!] };
    const summaries = [{ command: 'run-recipe-json' as const, stepCount: 2, tool: 'gimpshop.apply_recipe' }];
    const plan = createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: lookRecipe, lookPresetSnapshots: [superseded], toolCallSummaries: summaries });
    const [loaded] = aiTreatmentPlanLookPresetSnapshots(parseAiTreatmentPlanArtifact(JSON.stringify(plan)).artifact!);
    expect(loaded).toEqual(superseded);
    expect(loaded!.nodes.map((node) => node.opacity)).toEqual([1, 1]);
    // New plans are issued the current table, which is the live look.
    expect(aiTreatmentPortableLookSnapshot('sepia')).toEqual(captureLookPresetSnapshotV1(OP_PRESETS.find((candidate) => candidate.id === 'sepia')!));
    expect(aiTreatmentPortableLookSnapshot('sepia')!.nodes[1]!.opacity).toBe(0.45);
    // Neither row licenses a value in between.
    const between = { ...superseded, nodes: [superseded.nodes[0]!, { ...superseded.nodes[1]!, opacity: 0.7 }] };
    expect(() => createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: lookRecipe, lookPresetSnapshots: [between], toolCallSummaries: summaries })).toThrow(/audited policy/);
  });

  it('bounds imported resize/export and rejects unsafe controls across durable text', () => {
    const invalidRecipes: AutomationRecipe[] = [
      { ...recipe, steps: [{ type: 'resize-canvas', width: 16_385, height: 1 }, recipe.steps[1]!] },
      { ...recipe, steps: [{ type: 'resize-canvas', width: 16_384, height: 16_384 }, recipe.steps[1]!] },
      { ...recipe, steps: [recipe.steps[0]!, { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png', scale: 1 } }] },
    ];
    invalidRecipes.forEach((recipeSnapshot) => expect(() => createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot })).toThrow());
    expect(() => createAiTreatmentPlanArtifact({ ...artifact(), goal: 'Goal \u202e' })).toThrow(/unsafe control/i);
    expect(() => createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: { ...recipe, name: 'Name\u0007' } })).toThrow(/unsafe control/i);
    expect(() => createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: { ...recipe, tags: ['tag\u2028'] } })).toThrow(/unsafe control/i);
    expect(() => createAiTreatmentPlanArtifact({ ...artifact(), toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 2, tool: 'tool\u2066' }] })).toThrow(/unsafe control/i);
  });

  it('permits multiline creative/executable text only, and rejects tab/newline/carriage-return in every durable label field', () => {
    expect(createAiTreatmentPlanArtifact({ ...artifact(), goal: 'Keep the mood.\nPreserve grain\tand motion.\r' }).goal).toContain('Preserve grain');
    expect(createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: { ...recipe, steps: [{ type: 'resize-canvas', width: 1200, height: 1200 }, { type: 'add-text-layer', text: { content: 'First line\nSecond\tline\r' } }, recipe.steps[1]!] }, toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 3, tool: 'gimpshop.apply_recipe' }] }).recipeSnapshot.steps).toHaveLength(3);
    const invalidFields: Array<(plan: AiTreatmentPlanArtifact) => void> = [
      (plan) => { plan.toolCallSummaries[0]!.tool = 'tool\tname'; },
      (plan) => { plan.recipeSnapshot.id = 'recipe\nid'; },
      (plan) => { plan.recipeSnapshot.name = 'recipe\rname'; },
      (plan) => { plan.recipeSnapshot.tags[0] = 'tag\tvalue'; },
    ];
    for (const mutate of invalidFields) {
      const plan = JSON.parse(JSON.stringify(artifact())) as AiTreatmentPlanArtifact;
      mutate(plan);
      expect(parseAiTreatmentPlanArtifact(JSON.stringify(reFingerprint(plan))).artifact).toBeNull();
    }
    const textNameSource = createAiTreatmentPlanArtifact({
      ...artifact(),
      recipeSnapshot: { ...recipe, steps: [{ type: 'resize-canvas', width: 1200, height: 1200 }, { type: 'add-text-layer', text: { content: 'Allowed content', name: 'Layer' } }, recipe.steps[1]!] },
      toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 3, tool: 'gimpshop.apply_recipe' }],
    });
    const textName = JSON.parse(JSON.stringify(textNameSource)) as AiTreatmentPlanArtifact;
    (textName.recipeSnapshot.steps.find((step) => step.type === 'add-text-layer') as Extract<AutomationRecipe['steps'][number], { type: 'add-text-layer' }>).text.name = 'Layer\nname';
    expect(parseAiTreatmentPlanArtifact(JSON.stringify(reFingerprint(textName))).artifact).toBeNull();
  });

  it('preserves nonblank AI text content and names exactly while enforcing integer pixel positions', () => {
    const baseSteps: AutomationRecipe['steps'] = [
      { type: 'resize-canvas', width: 1200, height: 1200 },
      { type: 'add-text-layer', text: { content: 'Line one\n\tLine two', name: 'Headline' } },
      { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } },
    ];
    expect(createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: { ...recipe, steps: baseSteps }, toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 3, tool: 'gimpshop.apply_recipe' }]}).recipeSnapshot.steps).toHaveLength(3);
    const preserved = createAiTreatmentPlanArtifact({ ...artifact(), recipeSnapshot: { ...recipe, steps: [baseSteps[0]!, { type: 'add-text-layer', text: { content: ' Title\n', name: ' Headline ' } }, baseSteps[2]!] }, toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 3, tool: 'gimpshop.apply_recipe' }] });
    expect((preserved.recipeSnapshot.steps[1] as Extract<AutomationRecipe['steps'][number], { type: 'add-text-layer' }>).text).toMatchObject({ content: ' Title\n', name: ' Headline ' });
  });
});

// ADR 0030 — the AI-treatment compile path refuses mint-only steps
// structurally: minted-* is outside its closed step allowlist, the artifact
// parse refuses the whole plan, and a forged mint tag changes nothing.
describe('minted-step rejection on the AI-treatment compile path (ADR 0030)', () => {
  it('refuses a treatment recipe carrying a minted step, despite a forged mint tag', () => {
    const forged = {
      ...recipe,
      tags: ['agent-run-recipe-mint-v1'],
      steps: [
        { type: 'minted-effect-add' as const, op: 'gaussian-blur', scope: 'layer' as const, params: { stdDevX: 2, stdDevY: 2 } },
        ...recipe.steps,
      ],
    } as unknown as AutomationRecipe;
    expect(aiTreatmentReplaySafeRecipeErrors(forged).some((error) => error.includes('found minted-effect-add'))).toBe(true);
    const plan = { ...artifact(), recipeSnapshot: forged };
    expect(parseAiTreatmentPlanArtifact(JSON.stringify(plan)).artifact).toBeNull();
    expect(extractAiTreatmentRecipeProposal([
      { agentCommand: { command: 'run-recipe-json', payload: forged } },
    ]).recipe).toBeNull();
  });
});
