import { describe, expect, it } from 'vitest';

import type { AutomationRecipe } from '@/lib/automation/recipe/recipes';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  aiTreatmentPlanLookPresetSnapshots,
  buildAiTreatmentPlanFingerprint,
  createAiTreatmentPlanArtifact,
  parseAiTreatmentPlanArtifact,
  serializeAiTreatmentPlanArtifact,
} from '@/lib/automation/project/aiTreatmentPlan';
import { buildProjectBatchSubmission } from '@/lib/automation/project/jobs/projectBatchPlan';
import { captureLookPresetSnapshotV1 } from '@/lib/automation/project/captureLookPresetSnapshot';
import { OP_PRESETS } from '@/engine/ops/presets';
import {
  PROJECT_BATCH_ACTION_POLICY_ERROR,
  PROJECT_BATCH_FORBIDDEN_PHOTO_ACTION_IDS,
} from '@/lib/automation/project/projectBatchActionPolicy';
import { createProjectMissionScopeV1 } from '@/lib/automation/project/validateProjectMissionScope';

import {
  countProjectAutomationSources,
  aiTreatmentApprovalProvenance,
  aiTreatmentPlanningActivityProvenance,
  projectAutomationDefaultVariables,
  projectAutomationDocumentRefIds,
  projectAutomationEligibleDocumentRefIds,
  projectAutomationReviewedSteps,
  projectAutomationSubmission,
  projectAutomationAiTreatmentJobName,
  projectAutomationAiTreatmentSubmission,
  detachProjectAutomationSubmission,
  projectAutomationPlanFingerprint,
  projectAutomationAiTreatmentRecipe,
  summarizeProjectAutomationSources,
  validateProjectAutomationPlan,
  validateAiTreatmentPlanForProject,
} from './projectAutomationModel';

const recipe: AutomationRecipe = {
  description: 'Prepare campaign exports.',
  id: 'campaign',
  loop: 'social-variants',
  name: 'Campaign',
  parameters: [
    {
      defaultValue: 'Launch',
      id: 'headline',
      label: 'Headline',
      required: true,
    },
    { id: 'accent', label: 'Accent', required: true },
  ],
  steps: [
    { type: 'add-text-layer', text: { content: '{{headline}}' } },
    { type: 'export', export: { fileSuffix: 'social', format: 'png' } },
    { type: 'operator-note', note: 'Review before publishing.' },
  ],
  tags: ['campaign'],
};

function ref(
  id: string,
  source: LibraryDocumentRef['source'],
): LibraryDocumentRef {
  return {
    id,
    title: id + '.png',
    width: 100,
    height: 100,
    layerCount: 1,
    thumbnail: null,
    source,
    addedAt: 1,
  };
}

function project(documents: LibraryDocumentRef[]): LibraryProject {
  return {
    id: 'project-1',
    name: 'Launch',
    createdAt: 1,
    updatedAt: 42,
    documents,
  };
}

function missionRef(label: string, rating: number): LibraryDocumentRef {
  return {
    ...ref(`library-doc-ref-${label}-test`, {
      kind: 'snapshot',
      tileDocumentId: `tile-${label}`,
    }),
    id: `library-doc-ref-${label}-test`,
    rating,
    thumbnail: 'data:image/png;base64,AA==',
  };
}

function legacyTreatmentArtifact(
  sourceProject: LibraryProject,
  steps: AutomationRecipe['steps'],
  selectedProjectRefIds: string[],
) {
  const unsigned = {
    artifactKind: 'gimpshop-ai-treatment-plan' as const,
    createdAt: '2026-07-27T12:00:00.000Z',
    goal: 'Add a title.',
    modelLabel: 'Gemini',
    providerLabel: 'Gemini',
    projectId: sourceProject.id,
    projectUpdatedAt: sourceProject.updatedAt,
    recipeSnapshot: {
      id: 'legacy-treatment',
      name: 'Legacy Treatment',
      description: 'Safe treatment.',
      loop: 'product-cleanup' as const,
      tags: ['ai-treatment'],
      steps,
    },
    selectedProjectRefIds,
    toolCallSummaries: [
      {
        command: 'run-recipe-json' as const,
        stepCount: steps.length,
        tool: 'recipe',
      },
    ],
    version: 2 as const,
  };
  const parsed = parseAiTreatmentPlanArtifact(
    JSON.stringify({
      ...unsigned,
      planFingerprint: buildAiTreatmentPlanFingerprint(unsigned),
    }),
  );
  if (!parsed.artifact) throw new Error(parsed.errors.join(' '));
  return parsed.artifact;
}

describe('project automation model', () => {
  it('classifies fidelity without materializing any source', () => {
    const sources = summarizeProjectAutomationSources([
      ref('original', { kind: 'handle', handle: {} as FileSystemFileHandle }),
      ref('saved', { kind: 'snapshot', tileDocumentId: 'tile-1' }),
      ref('remote', { kind: 'placeholder', reason: 'remote-pending' }),
    ]);
    // No run can read a folder link, so it is never offered as one that can.
    expect(summarizeProjectAutomationSources([ref('linked', { kind: 'folder', grantId: 'g', path: 'a.png' } as never)])[0]?.status).toBe('skipped');

    expect(sources.map((source) => source.status)).toEqual([
      'verification-needed',
      'ready',
      'skipped',
    ]);
    expect(countProjectAutomationSources(sources)).toEqual({
      handle: 1,
      permissionCheck: 1,
      placeholder: 1,
      readySnapshots: 1,
      snapshot: 1,
      unavailable: 1,
    });
  });

  it('uses declared defaults and validates required variables plus the resolved plan', () => {
    expect(projectAutomationDefaultVariables(recipe)).toEqual({
      headline: 'Launch',
    });
    expect(
      validateProjectAutomationPlan(
        project([ref('saved', { kind: 'snapshot', tileDocumentId: 'tile-1' })]),
        recipe,
        {},
      ),
    ).toMatchObject({
      plan: null,
      errors: ['Missing automation parameters: accent'],
    });

    const validation = validateProjectAutomationPlan(
      project([ref('saved', { kind: 'snapshot', tileDocumentId: 'tile-1' })]),
      recipe,
      { accent: '#3b82f6' },
    );

    expect(validation.errors).toEqual([]);
    expect(validation.plan?.stats).toMatchObject({
      totalStepCount: 3,
      exportStepCount: 1,
      noteCount: 1,
    });
    expect(validation.plan?.recipe.steps[0]).toMatchObject({
      type: 'add-text-layer',
      text: { content: 'Launch' },
    });
    // A starter's square is sized to each photo, so its placeholder size is never listed.
    const square = { type: 'resize-canvas', width: 1000, height: 1000, anchor: 'center' } as const;
    expect(projectAutomationReviewedSteps({ id: 'social-pack-starter', steps: [square] })[0]!.label).toBe('Crop to a centered square');
    expect(projectAutomationReviewedSteps({ id: 'mine', steps: [square] })[0]!.label).toContain('1000');
    expect(projectAutomationReviewedSteps(validation.plan!.recipe)).toEqual([
      {
        index: 1,
        type: 'add-text-layer',
        label: 'Text: Launch',
        detail: null,
      },
      {
        index: 2,
        type: 'export',
        label: 'Export social as PNG',
        detail: null,
      },
      {
        index: 3,
        type: 'operator-note',
        label: 'Note: Review before publishing.',
        detail: null,
      },
    ]);
  });

  it.each(PROJECT_BATCH_FORBIDDEN_PHOTO_ACTION_IDS)(
    'rejects %s at project-plan validation and detached submission parsing',
    (action) => {
      const sourceProject = project([
        ref('saved', { kind: 'snapshot', tileDocumentId: 'tile-1' }),
      ]);
      const unsafeRecipe: AutomationRecipe = {
        ...recipe,
        steps: [{ type: 'apply-photo-action', action }],
      };
      expect(
        validateProjectAutomationPlan(sourceProject, unsafeRecipe, {
          accent: '#111111',
        }),
      ).toEqual({ errors: [PROJECT_BATCH_ACTION_POLICY_ERROR], plan: null });

      const safePlan = validateProjectAutomationPlan(sourceProject, recipe, {
        accent: '#111111',
      }).plan!;
      const safeSubmission = projectAutomationSubmission(
        safePlan,
        `unsafe-${action}-submission`,
      );
      const forgedRecipe: AutomationRecipe = {
        ...safeSubmission.recipe,
        steps: [{ type: 'apply-photo-action', action }],
      };
      const forgedInput = { ...safeSubmission, recipe: forgedRecipe };
      const fingerprint = projectAutomationPlanFingerprint(forgedInput);
      const forged = {
        ...forgedInput,
        planFingerprint: fingerprint,
        dedupeKey: `project-enqueue-unsafe-${action}-submission--${fingerprint}`,
        idempotencyKey: `project-enqueue-unsafe-${action}-submission--${fingerprint}`,
      };
      expect(() => detachProjectAutomationSubmission(forged)).toThrow(
        PROJECT_BATCH_ACTION_POLICY_ERROR,
      );
    },
  );

  it('captures the project order and updated marker into an isolated submission payload', () => {
    const sourceProject = project([
      ref('first', { kind: 'snapshot', tileDocumentId: 'tile-1' }),
      ref('second', { kind: 'placeholder', reason: 'remote-handle' }),
      ref('third', { kind: 'snapshot', tileDocumentId: 'tile-3' }),
    ]);
    expect(projectAutomationDocumentRefIds(sourceProject)).toEqual([
      'first',
      'second',
      'third',
    ]);

    const plan = validateProjectAutomationPlan(sourceProject, recipe, {
      accent: '#111111',
    }).plan!;
    const submission = projectAutomationSubmission(plan, 'retry-identity-123');
    const repeated = projectAutomationSubmission(plan, 'retry-identity-123');
    const revisedPlan = {
      ...plan,
      recipe: {
        ...plan.recipe,
        description: 'Prepare a revised campaign export.',
      },
    };
    const revised = projectAutomationSubmission(
      revisedPlan,
      'retry-identity-123',
    );
    const snapshotCanary = projectAutomationSubmission(
      plan,
      'retry-identity-123',
      { documentRefId: 'first' },
    );
    plan.documentRefIds.pop();

    expect(submission.documentRefIds).toEqual(['first', 'second', 'third']);
    expect(submission).toMatchObject({
      projectId: 'project-1',
      projectUpdatedAt: 42,
      variables: { accent: '#111111', headline: 'Launch' },
    });
    expect(submission.dedupeKey).toBe(submission.idempotencyKey);
    expect(submission.recipe).not.toBe(plan.recipe);
    expect(repeated.dedupeKey).toBe(submission.dedupeKey);
    expect(
      projectAutomationSubmission(plan, 'new-run-identity-456').dedupeKey,
    ).not.toBe(submission.dedupeKey);
    expect(() => projectAutomationSubmission(plan, 'short')).toThrow(
      /idempotency keys must use 8–96/,
    );
    expect(() =>
      projectAutomationSubmission(plan, 'retry identity 123'),
    ).toThrow(/idempotency keys must use 8–96/);
    expect(submission.dedupeKey.length).toBeLessThanOrEqual(512);
    expect(submission.planFingerprint).toMatch(/^project-plan-[0-9a-f]{8}$/);
    expect(submission.dedupeKey).toBe(
      `project-enqueue-retry-identity-123--${submission.planFingerprint}`,
    );
    expect(revised.planFingerprint).not.toBe(submission.planFingerprint);
    expect(revised.dedupeKey).not.toBe(submission.dedupeKey);
    expect(snapshotCanary.canarySource).toEqual({ documentRefId: 'first' });
    expect(snapshotCanary.planFingerprint).not.toBe(submission.planFingerprint);
  });

  it('deep-detaches ordinary enqueue submissions and rejects malformed payloads before provider work', () => {
    const sourceProject = project([
      ref('first', { kind: 'snapshot', tileDocumentId: 'tile-1' }),
    ]);
    const plan = validateProjectAutomationPlan(sourceProject, recipe, {
      accent: '#111111',
    }).plan!;
    const submission = projectAutomationSubmission(
      plan,
      'detach-submission-123',
      { documentRefId: 'first' },
    );
    const detached = detachProjectAutomationSubmission(submission);
    (submission.documentRefIds as string[])[0] = 'mutated-ref';
    submission.variables.accent = '#ffffff';
    submission.recipe.steps[0] = {
      type: 'operator-note',
      note: 'Mutated after click.',
    };
    submission.canarySource!.documentRefId = 'mutated-canary';
    expect(detached.documentRefIds).toEqual(['first']);
    expect(detached.variables.accent).toBe('#111111');
    expect(detached.recipe.steps[0]).toMatchObject({ type: 'add-text-layer' });
    expect(detached.canarySource?.documentRefId).toBe('first');
    expect(() =>
      detachProjectAutomationSubmission({ ...detached, documentRefIds: [] }),
    ).toThrow(/malformed/i);
    expect(() =>
      detachProjectAutomationSubmission({
        ...detached,
        variables: { ...detached.variables, accent: '#000000' },
      }),
    ).toThrow(/fingerprint does not match/i);
    expect(() =>
      detachProjectAutomationSubmission({
        ...detached,
        documentRefIds: ['mutated-ref'],
      }),
    ).toThrow(/fingerprint does not match/i);
    expect(() =>
      detachProjectAutomationSubmission({
        ...detached,
        canarySource: { documentRefId: 'mutated-canary' },
      }),
    ).toThrow(/fingerprint does not match/i);

    const forgedRecipe = {
      ...detached.recipe,
      description: 'Externally recomputed generic submission.',
    };
    const forgedInput = { ...detached, recipe: forgedRecipe };
    const forgedFingerprint = projectAutomationPlanFingerprint(forgedInput);
    const forged = {
      ...forgedInput,
      planFingerprint: forgedFingerprint,
      dedupeKey: `project-enqueue-detach-submission-123--${forgedFingerprint}`,
      idempotencyKey: `project-enqueue-detach-submission-123--${forgedFingerprint}`,
    };
    expect(detachProjectAutomationSubmission(forged)).toMatchObject({
      planFingerprint: forgedFingerprint,
      recipe: { description: 'Externally recomputed generic submission.' },
    });
  });

  it('keeps AI treatment targets eligible, ordered, and tied to the reviewed project version', () => {
    const sourceProject = project([
      ref('first', { kind: 'snapshot', tileDocumentId: 'tile-1' }),
      ref('blocked', { kind: 'placeholder', reason: 'remote-handle' }),
      ref('third', { kind: 'handle', handle: {} as FileSystemFileHandle }),
    ]);
    expect(projectAutomationEligibleDocumentRefIds(sourceProject)).toEqual([
      'first',
      'third',
    ]);
    const artifact = createAiTreatmentPlanArtifact({
      goal: 'Make the product brighter.',
      modelLabel: 'Gemini',
      projectId: sourceProject.id,
      projectUpdatedAt: sourceProject.updatedAt,
      providerLabel: 'Local companion',
      recipeSnapshot: {
        id: 'ai-treatment',
        name: 'AI Treatment',
        description: 'Apply a reviewed AI treatment and export a PNG copy.',
        loop: 'product-cleanup',
        tags: ['ai-treatment'],
        steps: [
          { type: 'apply-photo-action', action: 'denoise' },
          {
            type: 'export',
            export: { fileSuffix: 'ai-treatment', format: 'png' },
          },
        ],
      },
      selectedProjectRefIds: ['first', 'third'],
      toolCallSummaries: [
        { command: 'run-recipe-json', stepCount: 2, tool: 'recipe' },
      ],
    });
    expect(validateAiTreatmentPlanForProject(sourceProject, artifact)).toEqual(
      [],
    );
    expect(
      validateAiTreatmentPlanForProject(sourceProject, {
        ...artifact,
        selectedProjectRefIds: ['third', 'first'],
      }),
    ).toContain(
      'This Gemini plan target order does not match the current project.',
    );
    expect(
      validateAiTreatmentPlanForProject(
        { ...sourceProject, updatedAt: 43 },
        artifact,
      ),
    ).toContain(
      'This project changed after the Gemini plan was created. Generate or import a fresh plan.',
    );
  });

  it('requires a shared canvas before fixed-position AI text across heterogeneous selected targets', () => {
    const sourceProject = project([
      ref('first', { kind: 'snapshot', tileDocumentId: 'tile-1' }),
      {
        ...ref('second', { kind: 'snapshot', tileDocumentId: 'tile-2' }),
        width: 200,
        height: 100,
      },
    ]);
    const treatment = (
      steps: AutomationRecipe['steps'],
      selectedProjectRefIds = ['first', 'second'],
    ) =>
      createAiTreatmentPlanArtifact({
        goal: 'Add a title.',
        modelLabel: 'Gemini',
        providerLabel: 'Gemini',
        projectId: sourceProject.id,
        projectUpdatedAt: sourceProject.updatedAt,
        recipeSnapshot: {
          id: 'ai-treatment',
          name: 'AI Treatment',
          description: 'Safe treatment.',
          loop: 'product-cleanup',
          tags: ['ai-treatment'],
          steps,
        },
        selectedProjectRefIds,
        toolCallSummaries: [
          {
            command: 'run-recipe-json',
            stepCount: steps.length,
            tool: 'recipe',
          },
        ],
      });
    const textThenExport: AutomationRecipe['steps'] = [
      { type: 'add-text-layer', text: { content: 'Title' } },
      { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } },
    ];
    const resizeThenText: AutomationRecipe['steps'] = [
      { type: 'resize-canvas', width: 1200, height: 1200 },
      ...textThenExport,
    ];
    const textThenResize: AutomationRecipe['steps'] = [
      { type: 'add-text-layer', text: { content: 'Title' } },
      { type: 'resize-canvas', width: 1200, height: 1200 },
      { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } },
    ];

    expect(() => treatment(textThenExport)).toThrow(
      /requires one leading resize-canvas/i,
    );
    const sharedSnapshots = {
      ...sourceProject,
      documents: [
        { ...sourceProject.documents[0]!, width: 100, height: 100 },
        { ...sourceProject.documents[1]!, width: 100, height: 100 },
      ],
    };
    expect(
      validateAiTreatmentPlanForProject(
        sharedSnapshots,
        legacyTreatmentArtifact(sharedSnapshots, textThenExport, [
          'first',
          'second',
        ]),
      ),
    ).toEqual([]);
    expect(
      validateAiTreatmentPlanForProject(
        sourceProject,
        legacyTreatmentArtifact(sourceProject, textThenExport, [
          'first',
          'second',
        ]),
      ),
    ).toContain(
      'Resize selected targets to one canvas size before adding fixed-position text.',
    );
    expect(
      validateAiTreatmentPlanForProject(
        sourceProject,
        treatment(resizeThenText),
      ),
    ).toEqual([]);
    expect(() => treatment(textThenResize)).toThrow(
      /resize-canvas step 2 must appear at most once and before treatment or text steps/i,
    );
    expect(
      validateAiTreatmentPlanForProject(
        sourceProject,
        legacyTreatmentArtifact(sourceProject, textThenExport, ['first']),
      ),
    ).toEqual([]);
    const handleProject = project([
      ref('first', { kind: 'handle', handle: {} as FileSystemFileHandle }),
    ]);
    expect(
      validateAiTreatmentPlanForProject(
        handleProject,
        legacyTreatmentArtifact(handleProject, textThenExport, ['first']),
      ),
    ).toContain(
      'Resize selected targets before adding fixed-position text because original-file dimensions can be stale.',
    );
    const positioned = [
      {
        type: 'add-text-layer',
        text: { content: 'Title', position: { x: 100, y: 0 } },
      },
      textThenExport[1]!,
    ] as AutomationRecipe['steps'];
    expect(
      validateAiTreatmentPlanForProject(
        sharedSnapshots,
        legacyTreatmentArtifact(sharedSnapshots, positioned, [
          'first',
          'second',
        ]),
      ),
    ).toContain(
      'Fixed text position must fit the shared saved-snapshot canvas.',
    );
  });

  it('includes and clones approval provenance only when an AI treatment supplies it', () => {
    const plan = validateProjectAutomationPlan(
      project([ref('first', { kind: 'snapshot', tileDocumentId: 'tile-1' })]),
      recipe,
      { accent: '#111111' },
    ).plan!;
    const artifact = createAiTreatmentPlanArtifact({
      goal: 'Never persist this goal.',
      modelLabel: 'gemini-fast',
      projectId: plan.projectId,
      projectUpdatedAt: plan.projectUpdatedAt,
      providerLabel: 'Gemini',
      recipeSnapshot: {
        id: 'ai-treatment',
        name: 'AI Treatment',
        description: 'Apply a reviewed AI treatment and export a PNG copy.',
        loop: 'product-cleanup',
        tags: ['ai-treatment'],
        steps: [
          { type: 'apply-photo-action', action: 'denoise' },
          {
            type: 'export',
            export: { fileSuffix: 'ai-treatment', format: 'png' },
          },
        ],
      },
      selectedProjectRefIds: ['first'],
      toolCallSummaries: [
        { command: 'run-recipe-json', stepCount: 2, tool: 'recipe' },
      ],
    });
    const generic = projectAutomationSubmission(plan, 'generic-run-123');
    const projected = projectAutomationAiTreatmentRecipe(artifact);
    const approvedPlan = validateProjectAutomationPlan(
      project([ref('first', { kind: 'snapshot', tileDocumentId: 'tile-1' })]),
      projected,
      {},
      artifact.selectedProjectRefIds,
    ).plan!;
    const planningActivity = aiTreatmentPlanningActivityProvenance('fast', {
      maxRounds: 3,
      round: 1,
      stage: 'plan-validated',
    });
    const approved = projectAutomationAiTreatmentSubmission(
      approvedPlan,
      'treatment-run-123',
      { documentRefId: 'first' },
      artifact,
      {
        planSource: 'local-companion',
        intentMode: 'describe-goal',
        plannerRole: 'fast',
        ...(planningActivity ? { planningActivity } : {}),
      },
    );
    expect(generic.plannerProvenance).toBeUndefined();
    expect(approved.plannerProvenance).toMatchObject({
      providerLabel: 'Gemini',
      planFingerprint: artifact.planFingerprint,
    });
    expect(approved.plannerProvenance?.planningActivity).toEqual({
      kind: 'planning-activity-v1',
      maxRounds: 3,
      maxOutputTokens: 2048,
      observedRound: 1,
      finalStage: 'plan-validated',
      thinkingLevel: 'low',
    });
    expect(approved.planFingerprint).not.toBe(
      projectAutomationSubmission(approvedPlan, 'treatment-run-123')
        .planFingerprint,
    );
    expect(JSON.stringify(approved)).not.toContain(artifact.goal);
  });

  it('seals local Mission scope into only matching local-companion AI approvals and fingerprints it', () => {
    const first = missionRef('first', 5);
    const sourceProject = project([first]);
    const artifact = createAiTreatmentPlanArtifact({
      goal: 'Never persist this goal.',
      modelLabel: 'gemini-fast',
      projectId: sourceProject.id,
      projectUpdatedAt: sourceProject.updatedAt,
      providerLabel: 'Gemini',
      recipeSnapshot: {
        id: 'ai-treatment',
        name: 'AI Treatment',
        description: 'Apply a reviewed AI treatment and export a PNG copy.',
        loop: 'product-cleanup',
        tags: ['ai-treatment'],
        steps: [
          { type: 'apply-photo-action', action: 'denoise' },
          {
            type: 'export',
            export: { fileSuffix: 'ai-treatment', format: 'png' },
          },
        ],
      },
      selectedProjectRefIds: [first.id],
      toolCallSummaries: [
        { command: 'run-recipe-json', stepCount: 2, tool: 'recipe' },
      ],
    });
    const approvedPlan = validateProjectAutomationPlan(
      sourceProject,
      projectAutomationAiTreatmentRecipe(artifact),
      {},
      artifact.selectedProjectRefIds,
    ).plan!;
    const scope = createProjectMissionScopeV1(
      { match: 'all', predicates: [], order: 'project-order', take: null },
      first.id,
      sourceProject.documents,
    );
    const approved = projectAutomationAiTreatmentSubmission(
      approvedPlan,
      'mission-scope-approval-123',
      { documentRefId: first.id },
      artifact,
      {
        planSource: 'local-companion',
        intentMode: 'describe-goal',
        plannerRole: 'fast',
      },
      scope,
    );
    expect(
      detachProjectAutomationSubmission(approved).projectMissionScope,
    ).toEqual(scope);
    expect(approved.recipe.name).toBe('AI Treatment · Denoise');
    expect(approved.recipe.name).not.toContain(
      artifact.planFingerprint.slice(-8),
    );
    expect(approved.planFingerprint).not.toBe(
      projectAutomationAiTreatmentSubmission(
        approvedPlan,
        'mission-scope-approval-123',
        { documentRefId: first.id },
        artifact,
        {
          planSource: 'local-companion',
          intentMode: 'describe-goal',
          plannerRole: 'fast',
        },
      ).planFingerprint,
    );
    expect(() =>
      projectAutomationAiTreatmentSubmission(
        approvedPlan,
        'mission-scope-imported-123',
        { documentRefId: first.id },
        artifact,
        {
          planSource: 'imported-plan',
          intentMode: 'unknown',
          plannerRole: 'unknown',
        },
        scope,
      ),
    ).toThrow();
    expect(() =>
      projectAutomationAiTreatmentSubmission(
        approvedPlan,
        'mission-scope-canary-123',
        { documentRefId: 'other' },
        artifact,
        {
          planSource: 'local-companion',
          intentMode: 'describe-goal',
          plannerRole: 'fast',
        },
        scope,
      ),
    ).toThrow();
  });

  it('persists only a final local planning receipt and fingerprints it with the approval', () => {
    expect(
      aiTreatmentPlanningActivityProvenance('fast', {
        maxRounds: 3,
        round: 2,
        stage: 'plan-validated',
      }),
    ).toEqual({
      kind: 'planning-activity-v1',
      maxRounds: 3,
      maxOutputTokens: 2048,
      observedRound: 2,
      finalStage: 'plan-validated',
      thinkingLevel: 'low',
    });
    expect(
      aiTreatmentPlanningActivityProvenance('reasoning', {
        maxRounds: 2,
        round: 2,
        stage: 'plan-validated',
      }),
    ).toBeUndefined();
    expect(
      aiTreatmentPlanningActivityProvenance('fast', {
        maxRounds: 3,
        round: 2,
        stage: 'provider-response',
      }),
    ).toBeUndefined();

    const plan = validateProjectAutomationPlan(
      project([ref('first', { kind: 'snapshot', tileDocumentId: 'tile-1' })]),
      recipe,
      { accent: '#111111' },
    ).plan!;
    const base = {
      kind: 'ai-treatment-plan-v1' as const,
      providerLabel: 'Gemini',
      modelLabel: 'gemini-3.5-flash-lite',
      planFingerprint: 'fnv1a64:0123456789abcdef',
      plannedAt: '2026-07-27T12:00:00.000Z',
      planSource: 'local-companion' as const,
      intentMode: 'describe-goal' as const,
      plannerRole: 'fast' as const,
    };
    const receipt = aiTreatmentPlanningActivityProvenance('fast', {
      maxRounds: 3,
      round: 1,
      stage: 'plan-validated',
    })!;
    const withoutReceipt = projectAutomationPlanFingerprint({
      ...plan,
      plannerProvenance: base,
    });
    const withReceipt = projectAutomationPlanFingerprint({
      ...plan,
      plannerProvenance: { ...base, planningActivity: receipt },
    });
    expect(withReceipt).not.toBe(withoutReceipt);

    const imported = aiTreatmentApprovalProvenance(
      {
        providerLabel: 'Imported',
        modelLabel: 'Imported',
        planFingerprint: 'fnv1a64:0123456789abcdef',
        createdAt: '2026-07-27T12:00:00.000Z',
      },
      {
        planSource: 'imported-plan',
        intentMode: 'unknown',
        plannerRole: 'unknown',
        planningActivity: receipt,
      },
    );
    expect(imported.planningActivity).toBeUndefined();
  });

  it('directly accepts detached standard and audited Vivid AI submissions, but rejects malformed provenance fingerprints', () => {
    const sourceProject = project([
      ref('first', { kind: 'snapshot', tileDocumentId: 'tile-1' }),
    ]);
    const standardArtifact = createAiTreatmentPlanArtifact({
      goal: 'Improve clarity.',
      modelLabel: 'gemini-3.5-flash-lite',
      providerLabel: 'Gemini',
      projectId: sourceProject.id,
      projectUpdatedAt: sourceProject.updatedAt,
      recipeSnapshot: {
        id: 'ai-standard',
        name: 'AI Standard',
        description: 'Approved AI treatment recipe.',
        loop: 'product-cleanup',
        tags: ['ai-treatment'],
        steps: [
          { type: 'apply-photo-action', action: 'denoise' },
          {
            type: 'export',
            export: { fileSuffix: 'ai-treatment', format: 'png' },
          },
        ],
      },
      selectedProjectRefIds: ['first'],
      toolCallSummaries: [
        {
          command: 'run-recipe-json',
          stepCount: 2,
          tool: 'gimpshop.apply_recipe',
        },
      ],
    });
    const standardPlan = validateProjectAutomationPlan(
      sourceProject,
      projectAutomationAiTreatmentRecipe(standardArtifact),
      {},
      ['first'],
    ).plan!;
    const standardSubmission = projectAutomationAiTreatmentSubmission(
      standardPlan,
      'detach-ai-standard-123',
      { documentRefId: 'first' },
      standardArtifact,
      {
        planSource: 'local-companion',
        intentMode: 'describe-goal',
        plannerRole: 'fast',
      },
    );
    expect(
      detachProjectAutomationSubmission(standardSubmission)
        .reviewedLookPresetSnapshots,
    ).toEqual([]);

    const vivid = OP_PRESETS.find((preset) => preset.id === 'vivid');
    if (!vivid) throw new Error('Missing audited Vivid fixture.');
    const vividArtifact = createAiTreatmentPlanArtifact({
      goal: 'Use vivid.',
      modelLabel: 'gemini-3.6-flash',
      providerLabel: 'Gemini',
      projectId: sourceProject.id,
      projectUpdatedAt: sourceProject.updatedAt,
      recipeSnapshot: {
        id: 'ai-vivid',
        name: 'AI Vivid',
        description: 'Approved AI treatment recipe.',
        loop: 'product-cleanup',
        tags: ['ai-treatment'],
        steps: [
          { type: 'apply-look-preset', presetId: 'vivid' },
          {
            type: 'export',
            export: { fileSuffix: 'ai-treatment', format: 'png' },
          },
        ],
      },
      lookPresetSnapshots: [captureLookPresetSnapshotV1(vivid)],
      selectedProjectRefIds: ['first'],
      toolCallSummaries: [
        {
          command: 'run-recipe-json',
          stepCount: 2,
          tool: 'gimpshop.apply_recipe',
        },
      ],
    });
    const vividPlan = validateProjectAutomationPlan(
      sourceProject,
      projectAutomationAiTreatmentRecipe(vividArtifact),
      {},
      ['first'],
    ).plan!;
    const vividSubmission = projectAutomationAiTreatmentSubmission(
      vividPlan,
      'detach-ai-vivid-123',
      { documentRefId: 'first' },
      vividArtifact,
      {
        planSource: 'local-companion',
        intentMode: 'describe-goal',
        plannerRole: 'reasoning',
      },
    );
    expect(
      detachProjectAutomationSubmission(vividSubmission)
        .reviewedLookPresetSnapshots,
    ).toEqual([captureLookPresetSnapshotV1(vivid)]);
    const sepia = OP_PRESETS.find((preset) => preset.id === 'sepia');
    if (!sepia) throw new Error('Missing audited Sepia fixture.');
    expect(() =>
      detachProjectAutomationSubmission({
        ...vividSubmission,
        reviewedLookPresetSnapshots: [captureLookPresetSnapshotV1(sepia)],
      }),
    ).toThrow(/fingerprint does not match|cover each referenced preset/i);
    expect(() =>
      detachProjectAutomationSubmission({
        ...vividSubmission,
        reviewedLookPresetSnapshots: [
          {
            ...vividSubmission.reviewedLookPresetSnapshots![0]!,
            nodes: [
              {
                ...vividSubmission.reviewedLookPresetSnapshots![0]!.nodes[0]!,
                opacity: 0.5,
              },
              ...vividSubmission.reviewedLookPresetSnapshots![0]!.nodes.slice(
                1,
              ),
            ],
          },
        ],
      }),
    ).toThrow(/closed audited policy/i);
    expect(() =>
      detachProjectAutomationSubmission({
        ...standardSubmission,
        plannerProvenance: {
          ...standardSubmission.plannerProvenance!,
          planFingerprint: 'fnv1a64:not-a-fingerprint',
        },
      }),
    ).toThrow(/provenance is malformed/i);
  });

  it('binds exact reviewed AI look snapshots into the submission identity and keeps generic recipes registry-backed', () => {
    const sourceProject = project([
      ref('first', { kind: 'snapshot', tileDocumentId: 'tile-1' }),
    ]);
    const lookRecipe: AutomationRecipe = {
      id: 'portable-look',
      name: 'Portable Look',
      description: 'Apply reviewed look.',
      loop: 'product-cleanup',
      tags: ['ai-treatment'],
      steps: [{ type: 'apply-look-preset', presetId: 'vivid' }],
    };
    const plan = validateProjectAutomationPlan(
      sourceProject,
      lookRecipe,
      {},
    ).plan!;
    const reviewed = captureLookPresetSnapshotV1({
      id: 'vivid',
      label: 'Vivid',
      nodes: [
        { type: 'brightness-contrast' as const, params: { contrast: 0.2 } },
      ],
    });
    const altered = {
      ...reviewed,
      nodes: [
        {
          ...reviewed.nodes[0]!,
          params: { ...reviewed.nodes[0]!.params, contrast: 0.3 },
        },
      ],
    };
    const provenance = {
      kind: 'ai-treatment-plan-v1' as const,
      providerLabel: 'Gemini',
      modelLabel: 'gemini-3.6-flash',
      planFingerprint: 'fnv1a64:0123456789abcdef',
      plannedAt: '2026-07-27T12:00:00.000Z',
      planSource: 'local-companion' as const,
      intentMode: 'describe-goal' as const,
      plannerRole: 'reasoning' as const,
    };
    expect(() =>
      projectAutomationSubmission(
        plan,
        'reviewed-look-123',
        { documentRefId: 'first' },
        provenance,
        [reviewed],
      ),
    ).toThrow(/sealed AI approval submission helper/i);
    expect(() =>
      projectAutomationSubmission(
        plan,
        'reviewed-look-123',
        { documentRefId: 'first' },
        provenance,
        [altered],
      ),
    ).toThrow(/sealed AI approval submission helper/i);
    const generic = projectAutomationSubmission(plan, 'generic-look-123');
    expect(generic.reviewedLookPresetSnapshots).toBeUndefined();
    expect(() =>
      projectAutomationSubmission(
        plan,
        'rejected-look-123',
        { documentRefId: 'first' },
        undefined,
        [reviewed],
      ),
    ).toThrow(/sealed AI approval submission helper/i);
  });

  it('rejects re-fingerprinted imported portable-look tampering before approval can create a durable job', () => {
    const sourceProject = project([
      ref('first', { kind: 'snapshot', tileDocumentId: 'tile-1' }),
    ]);
    const vivid = OP_PRESETS.find((preset) => preset.id === 'vivid');
    if (!vivid) throw new Error('Missing audited Vivid fixture.');
    const portableRecipe: AutomationRecipe = {
      id: 'imported-vivid',
      name: 'Imported Vivid',
      description: 'Apply the reviewed look.',
      loop: 'product-cleanup',
      tags: ['ai-treatment'],
      steps: [
        { type: 'apply-look-preset', presetId: 'vivid' },
        {
          type: 'export',
          export: { fileSuffix: 'ai-treatment', format: 'png' },
        },
      ],
    };
    const imported = createAiTreatmentPlanArtifact({
      goal: 'Make the product vivid.',
      modelLabel: 'Gemini',
      providerLabel: 'Gemini',
      projectId: sourceProject.id,
      projectUpdatedAt: sourceProject.updatedAt,
      recipeSnapshot: portableRecipe,
      lookPresetSnapshots: [captureLookPresetSnapshotV1(vivid)],
      selectedProjectRefIds: ['first'],
      toolCallSummaries: [
        {
          command: 'run-recipe-json',
          stepCount: 2,
          tool: 'gimpshop.apply_recipe',
        },
      ],
    });
    const parsed = parseAiTreatmentPlanArtifact(
      serializeAiTreatmentPlanArtifact(imported),
    ).artifact;
    if (!parsed || parsed.version !== 3)
      throw new Error('Expected a valid imported v3 artifact.');
    const approvedRecipe = projectAutomationAiTreatmentRecipe(parsed);
    const approvedPlan = validateProjectAutomationPlan(
      sourceProject,
      approvedRecipe,
      {},
      parsed.selectedProjectRefIds,
    ).plan;
    if (!approvedPlan) throw new Error('Expected imported plan approval.');
    const submission = projectAutomationAiTreatmentSubmission(
      approvedPlan,
      'imported-vivid-approval',
      { documentRefId: 'first' },
      parsed,
      {
        planSource: 'imported-plan',
        intentMode: 'unknown',
        plannerRole: 'unknown',
      },
    );
    const durable = buildProjectBatchSubmission(
      {
        dedupeKey: submission.dedupeKey,
        projectId: submission.projectId,
        projectUpdatedAt: submission.projectUpdatedAt,
        documentRefIds: submission.documentRefIds,
        recipe: submission.recipe,
        variables: submission.variables,
        plannerProvenance: submission.plannerProvenance,
        reviewedLookPresetSnapshots: submission.reviewedLookPresetSnapshots,
        resolveLookPreset: () => {
          throw new Error(
            'Imported snapshots must never resolve the registry.',
          );
        },
      },
      sourceProject,
    );
    expect(durable.plan.lookPresetSnapshots).toEqual(
      aiTreatmentPlanLookPresetSnapshots(parsed),
    );

    const forge = (snapshot: (typeof parsed.lookPresetSnapshots)[0]) => {
      const unsigned = { ...parsed, lookPresetSnapshots: [snapshot] };
      const planFingerprint = buildAiTreatmentPlanFingerprint(unsigned);
      return { ...unsigned, planFingerprint };
    };
    const sentinel = 'SENTINEL raw creative goal must not persist';
    const labelTamper = forge({
      ...parsed.lookPresetSnapshots[0]!,
      label: sentinel,
    });
    const nodeTamper = forge({
      ...parsed.lookPresetSnapshots[0]!,
      nodes: [
        { ...parsed.lookPresetSnapshots[0]!.nodes[0]!, opacity: 0.5 },
        ...parsed.lookPresetSnapshots[0]!.nodes.slice(1),
      ],
    });
    const sepia = OP_PRESETS.find((preset) => preset.id === 'sepia');
    if (!sepia) throw new Error('Missing audited Sepia fixture.');
    const staleVividFingerprint = {
      ...parsed,
      lookPresetSnapshots: [captureLookPresetSnapshotV1(sepia)],
    };
    expect(
      parseAiTreatmentPlanArtifact(JSON.stringify(labelTamper)).artifact,
    ).toBeNull();
    expect(
      parseAiTreatmentPlanArtifact(JSON.stringify(nodeTamper)).artifact,
    ).toBeNull();
    expect(
      parseAiTreatmentPlanArtifact(JSON.stringify(staleVividFingerprint))
        .artifact,
    ).toBeNull();
    expect(JSON.stringify(durable.plan)).not.toContain(sentinel);
  });

  it('projects AI planner prose before durable submission while preserving reviewed executable steps', () => {
    const sourceProject = project([
      ref('first', { kind: 'snapshot', tileDocumentId: 'tile-1' }),
    ]);
    const rawGoal =
      'SENTINEL private creative goal that must not enter the durable ledger';
    const artifact = createAiTreatmentPlanArtifact({
      goal: rawGoal,
      modelLabel: 'Gemini',
      providerLabel: 'Gemini',
      projectId: sourceProject.id,
      projectUpdatedAt: sourceProject.updatedAt,
      recipeSnapshot: {
        id: 'recipe-' + rawGoal,
        name: rawGoal + ' campaign',
        description: 'Plan: ' + rawGoal,
        loop: 'product-cleanup',
        tags: ['goal-' + rawGoal],
        steps: [
          { type: 'apply-photo-action', action: 'denoise' },
          {
            type: 'export',
            export: { fileSuffix: 'ai-treatment', format: 'png' },
          },
        ],
      },
      selectedProjectRefIds: ['first'],
      toolCallSummaries: [
        { command: 'run-recipe-json', stepCount: 2, tool: 'recipe' },
      ],
    });
    const projected = projectAutomationAiTreatmentRecipe(artifact);
    expect(projected.steps).toEqual(artifact.recipeSnapshot.steps);
    expect(projected.loop).toBe(artifact.recipeSnapshot.loop);
    expect(projected).toMatchObject({
      id: `ai-treatment-${artifact.planFingerprint.slice(-16)}`,
      name: `AI Treatment · Denoise · ${artifact.planFingerprint.slice(-8)}`,
      description: 'Approved AI treatment recipe.',
      tags: ['ai-treatment'],
    });
    expect(projected.description).toBe('Approved AI treatment recipe.');
    expect(JSON.stringify(projected)).not.toContain(rawGoal);
    const reviewed = validateProjectAutomationPlan(
      sourceProject,
      projected,
      {},
      artifact.selectedProjectRefIds,
    ).plan!;
    const submission = projectAutomationAiTreatmentSubmission(
      reviewed,
      'approval-goal-sentinel',
      { documentRefId: 'first' },
      artifact,
      {
        planSource: 'local-companion',
        intentMode: 'describe-goal',
        plannerRole: 'fast',
      },
    );
    const durable = buildProjectBatchSubmission(
      {
        dedupeKey: submission.dedupeKey,
        projectId: submission.projectId,
        projectUpdatedAt: submission.projectUpdatedAt,
        documentRefIds: submission.documentRefIds,
        recipe: submission.recipe,
        variables: submission.variables,
        plannerProvenance: submission.plannerProvenance,
        reviewedLookPresetSnapshots: submission.reviewedLookPresetSnapshots,
      },
      sourceProject,
    );
    expect(durable.plan.recipeSnapshot.steps).toEqual(
      artifact.recipeSnapshot.steps,
    );
    expect(JSON.stringify(durable)).not.toContain(rawGoal);
  });

  it('derives a bounded AI treatment job name from closed mutation metadata in step order', () => {
    const marker = 'ab12cd34';
    expect(
      projectAutomationAiTreatmentJobName(
        { steps: [{ type: 'apply-photo-action', action: 'denoise' }] },
        `ai-plan-${marker}`,
      ),
    ).toBe('AI Treatment · Denoise · ab12cd34');
    expect(
      projectAutomationAiTreatmentJobName(
        { steps: [{ type: 'apply-photo-action', action: 'denoise' }] },
        `ai-plan-${marker}`,
        true,
      ),
    ).toBe('AI Treatment · Denoise');
    expect(
      projectAutomationAiTreatmentJobName(
        {
          steps: [
            {
              type: 'add-text-layer',
              text: { content: 'SENTINEL text content' },
            },
            { type: 'apply-photo-action', action: 'dehaze' },
            { type: 'resize-canvas', width: 1600, height: 900 },
            { type: 'apply-look-preset', presetId: 'SENTINEL custom look' },
            {
              type: 'add-text-layer',
              text: { content: 'another private string' },
            },
            { type: 'apply-photo-action', action: 'dehaze' },
          ],
        },
        `ai-plan-${marker}`,
      ),
    ).toBe('AI Treatment · Text, Dehaze, +2 · ab12cd34');
  });

  it('keeps AI treatment job labels independent of planner narration and strictly bounded', () => {
    const rawGoal = 'SENTINEL raw goal and private recipe narration';
    const recipeWithPrivateNarration: AutomationRecipe = {
      id: rawGoal,
      name: rawGoal,
      description: rawGoal,
      loop: 'product-cleanup',
      tags: [rawGoal],
      steps: [
        { type: 'add-text-layer', text: { content: rawGoal, name: rawGoal } },
      ],
    };
    const name = projectAutomationAiTreatmentJobName(
      recipeWithPrivateNarration,
      'untrusted-marker',
    );

    expect(name).toBe('AI Treatment · Text · 00000000');
    expect(name).not.toContain(rawGoal);
    expect(name).toMatch(/^AI Treatment · (?:[^·]+) · [0-9a-f]{8}$/);
    expect(
      projectAutomationAiTreatmentJobName(
        {
          steps: Array.from({ length: 64 }, (_, index) => ({
            type: 'apply-photo-action' as const,
            action: index % 2 === 0 ? 'denoise' : 'dehaze',
          })),
        },
        'plan-deadbeef',
      ),
    ).toBe('AI Treatment · Denoise, Dehaze · deadbeef');
  });
});
