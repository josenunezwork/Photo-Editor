import { JOB_OUTCOME_COPY, automationJobOutcomeLabel } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import { describe, expect, it, vi } from 'vitest';

import type { AutomationJobRecord } from '@/lib/automation/project/jobs/index';
import { buildProjectBatchSubmission } from '@/lib/automation/project/jobs/projectBatchPlan';
import { createProjectMissionScopeV1 } from '@/lib/automation/project/projectMissionScope';
import type { ProjectTargetPredicateV1 } from '@/lib/automation/project/projectTargetCriteria';
import type { LibraryProject } from '@/lib/library/types';

import { AUTOMATION_JOBS_RESUME_REMAINING_TARGETS_COPY } from './automationJobsCopy';

import {
  AUTOMATION_JOB_LATE_CANCEL_COPY,
  automationJobInterruptedMessage,
  automationJobLateCancelNotice,
  automationJobLiveStatus,
  automationJobBatchProgress,
  automationJobActiveElapsedMs,
  automationJobModelActivity,
  automationJobModelActivityHandoffText,
  automationJobMissionScopePresentation,
  automationJobRequiresReview,
  automationJobResumeMessage,
  automationJobSections,
  automationJobThroughput,
  automationJobUncertaintyMessage,
  automationJobExportSource,
  automationJobDisplayName,
  automationJobProjectIdentity,
  automationJobProgress,
  automationJobOutcomeSummary,
  automationJobPlanningReceiptsSummary,
  automationJobPlanFingerprint,
  automationJobTechnicalCorrelation,
  automationJobPlannerLine,
  automationJobReportSummary,
  automationJobPlannerTechnicalDetails,
  automationJobSelectedTargetCount,
  automationJobStatusLabel,
  canResumeAutomationJob,
  interactiveAgentRunJobPresentation,
  sortAutomationJobs,
} from './automationJobsViewModel';

function job(
  status: AutomationJobRecord['status'],
  updatedAt = 1,
): AutomationJobRecord {
  const base = {
    schemaVersion: 1 as const,
    id: status + '-' + updatedAt,
    dedupeKey: status + '-' + updatedAt,
    createdAt: 1,
    updatedAt,
    pinned: false,
    plan: {
      schemaVersion: 1 as const,
      kind: 'generic-v1' as const,
      recipeId: 'recipe',
      recipeVersion: '1',
      recipeSnapshot: {
        id: 'recipe',
        name: 'Recipe',
        description: 'Recipe',
        loop: 'social-variants' as const,
        tags: [],
        steps: [],
      },
      target: { kind: 'attachments' as const },
      parameters: {},
      attachments: [],
      steps: [],
    },
    attempts: [],
    steps: [],
    artifacts: [],
    control: { kind: 'none' as const },
    nextEventSequence: 0,
    fencingEpoch: 0,
  };
  if (status === 'running')
    return {
      ...base,
      status,
      lease: { ownerId: 'owner', fencingEpoch: 1, expiresAt: 2 },
      outcome: null,
    };
  if (status === 'succeeded')
    return {
      ...base,
      status,
      lease: null,
      outcome: { kind: 'succeeded', completedAt: 2 },
    };
  if (status === 'failed')
    return {
      ...base,
      status,
      lease: null,
      outcome: { kind: 'failed', completedAt: 2, error: 'Nope' },
    };
  if (status === 'cancelled')
    return {
      ...base,
      status,
      lease: null,
      outcome: { kind: 'cancelled', completedAt: 2, reason: null },
    };
  return { ...base, status, lease: null, outcome: null };
}

function missionProject(updatedAt = 42): LibraryProject {
  return {
    id: 'mission-project',
    name: 'Mission Project',
    createdAt: 1,
    updatedAt,
    documents: [
      {
        id: 'library-doc-ref-first-test',
        title: 'private-campaign-hero.png',
        width: 1600,
        height: 900,
        layerCount: 1,
        thumbnail: 'data:image/png;base64,AA==',
        source: { kind: 'snapshot', tileDocumentId: 'tile-first' },
        addedAt: 1,
        flag: 'pick',
        rating: 5,
      },
      {
        id: 'library-doc-ref-second-test',
        title: 'private-campaign-detail.png',
        width: 900,
        height: 1600,
        layerCount: 1,
        thumbnail: 'data:image/png;base64,AA==',
        source: { kind: 'snapshot', tileDocumentId: 'tile-second' },
        addedAt: 2,
        flag: 'pick',
        rating: 4,
      },
    ],
  };
}

type MissionTitleOperator = Extract<
  ProjectTargetPredicateV1,
  { field: 'title' }
>['operator'];

function missionTitleLiteral(operator: MissionTitleOperator): string {
  if (operator === 'equals') return 'private-campaign-hero.png';
  if (operator === 'ends-with') return 'hero.png';
  return 'private-campaign';
}

function missionJob(
  current: LibraryProject,
  titleOperator: MissionTitleOperator = 'contains',
): AutomationJobRecord {
  const scope = createProjectMissionScopeV1(
    {
      match: 'all',
      predicates: [
        {
          field: 'title',
          operator: titleOperator,
          value: missionTitleLiteral(titleOperator),
        },
        { field: 'flag', operator: 'eq', value: 'pick' },
      ],
      order: 'project-order',
      take: null,
    },
    current.documents[0]!.id,
    current.documents,
  );
  const submission = buildProjectBatchSubmission(
    {
      dedupeKey: 'mission-presentation',
      projectId: current.id,
      projectUpdatedAt: current.updatedAt,
      documentRefIds: scope.documentRefIds,
      recipe: {
        id: 'mission-ai',
        name: 'Mission treatment',
        description: 'Reviewed treatment.',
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
      plannerProvenance: {
        kind: 'ai-treatment-plan-v1',
        providerLabel: 'Gemini',
        modelLabel: 'gemini-fast',
        planFingerprint: 'fnv1a64:0123456789abcdef',
        plannedAt: '2026-07-30T12:00:00.000Z',
        planSource: 'local-companion',
        intentMode: 'describe-goal',
        plannerRole: 'fast',
      },
      reviewedLookPresetSnapshots: [],
      approvedCanaryDocumentRefId: scope.representativeDocumentRefId,
      projectMissionScope: scope,
    },
    current,
  );
  const record = job('queued');
  return { ...record, plan: submission.plan };
}

describe('automation jobs view model', () => {
  it('keeps durable interactive Agent Run checkpoints in Saved or Attention without runner authority', () => {
    const saved = job('paused');
    saved.plan = {
      ...saved.plan,
      kind: 'interactive-agent-run-v1',
      recipeId: 'interactive-agent-run-recovery',
      recipeSnapshot: {
        ...saved.plan.recipeSnapshot,
        id: 'interactive-agent-run-recovery',
        name: 'Interactive Agent Run',
      },
      executionAuthority: 'none',
      resumePolicy: 'explicit-user-action',
    };
    saved.attentionReviewedAt = 1;
    const interrupted = job('interrupted');
    interrupted.id = 'interactive-interrupted';
    interrupted.plan = saved.plan;

    expect(automationJobSections([saved]).find((section) => section.id === 'saved')?.jobs)
      .toContain(saved);
    expect(automationJobSections([interrupted]).find((section) => section.id === 'attention')?.jobs)
      .toContain(interrupted);
    expect(interactiveAgentRunJobPresentation(saved)).not.toHaveProperty('canContinue');
    expect(interactiveAgentRunJobPresentation(saved)).toMatchObject({
      isInteractiveAgentRun: true,
      showGenericRunnerControls: false,
      recoveryCopy:
        'This run stopped at a safe point. Review its saved local checkpoint; no background runner can replay it.',
    });
    expect(interactiveAgentRunJobPresentation(interrupted)).toEqual({
      isInteractiveAgentRun: true,
      showGenericRunnerControls: false,
      recoveryCopy:
        'Review the saved checkpoint and inspect the document and its history. The checkpoint will not replay automatically.',
    });
  });

  it('uses stable human status labels and prioritises active work', () => {
    expect(automationJobStatusLabel('cancelled')).toBe('Cancelled');
    expect(
      sortAutomationJobs([
        job('succeeded'),
        job('queued'),
        job('running'),
        job('failed'),
        job('interrupted'),
      ]).map((item) => item.status),
    ).toEqual(['running', 'queued', 'interrupted', 'failed', 'succeeded']);
  });

  it('does not count uncertain steps as completed and warns for any terminal state', () => {
    const source = job('interrupted');
    source.steps = [
      {
        id: 'one',
        label: 'Export',
        sideEffect: 'external',
        status: 'succeeded',
        startedAt: 1,
        endedAt: 2,
        error: null,
      },
      {
        id: 'two',
        label: 'Publish',
        sideEffect: 'external',
        status: 'uncertain',
        startedAt: 2,
        endedAt: 3,
        error: 'Lease expired',
      },
      {
        id: 'three',
        label: 'Report',
        sideEffect: 'none',
        status: 'pending',
        startedAt: null,
        endedAt: null,
        error: null,
      },
    ];

    expect(automationJobProgress(source)).toEqual({ completed: 1, total: 3 });
    expect(automationJobInterruptedMessage(source)).toContain('Publish');
    expect(automationJobInterruptedMessage(source)).toContain(
      'not restart automatically',
    );
    source.status = 'cancelled';
    source.outcome = {
      kind: 'cancelled',
      completedAt: 3,
      reason: 'Cancelled.',
    };
    expect(automationJobUncertaintyMessage(source)).toContain(
      'Effects or exports',
    );
    expect(automationJobUncertaintyMessage(source)).toContain('Publish');
  });

  it('distinguishes same recipes by current/deleted project identity and attributes exports', () => {
    const source = job('paused');
    source.plan = {
      ...source.plan,
      kind: 'project-batch-v1',
      target: {
        kind: 'project',
        projectId: 'gone',
        projectName: 'Archived Campaign',
      },
      attachments: [
        {
          kind: 'project-document',
          id: 'source-a',
          projectId: 'gone',
          documentRefId: 'a',
          name: 'hero.png',
        },
      ],
      steps: [{ id: 'preflight', label: 'Verify', sideEffect: 'none' }],
    };
    source.steps = [
      {
        id: 'preflight',
        label: 'Verify',
        sideEffect: 'none',
        status: 'pending',
        startedAt: null,
        endedAt: null,
        error: null,
      },
    ];
    const artifact = {
      kind: 'file-export' as const,
      id: 'export-a',
      name: 'hero-web.png',
      mimeType: 'image/png',
      byteLength: null,
      attachmentId: 'source-a',
      createdAt: 1,
    };
    expect(
      automationJobProjectIdentity(source, [
        { id: 'current', name: 'Current Campaign' },
      ]),
    ).toEqual({ name: 'Archived Campaign', id: 'gone', available: false });
    expect(automationJobExportSource(source, artifact)).toBe('hero.png');
    expect(canResumeAutomationJob(source)).toBe(false);
    source.attempts = [
      {
        status: 'cancelled',
        number: 1,
        ownerId: 'owner',
        fencingEpoch: 1,
        startedAt: 1,
        endedAt: 2,
        error: null,
      },
    ];
    expect(canResumeAutomationJob(source)).toBe(false);
  });

  it('derives the approved project subset from durable project-document attachments', () => {
    const source = job('running');
    source.plan = {
      ...source.plan,
      kind: 'project-batch-v1',
      target: {
        kind: 'project',
        projectId: 'campaign',
        projectName: 'Campaign',
      },
      attachments: [
        {
          kind: 'project-document',
          id: 'one',
          projectId: 'campaign',
          documentRefId: 'one',
          name: 'one.png',
        },
        {
          kind: 'project-document',
          id: 'two',
          projectId: 'campaign',
          documentRefId: 'two',
          name: 'two.png',
        },
        // Corrupt/legacy duplication must not inflate the human target count.
        {
          kind: 'project-document',
          id: 'one-copy',
          projectId: 'campaign',
          documentRefId: 'one',
          name: 'one.png',
        },
      ],
    };

    expect(automationJobSelectedTargetCount(source)).toBe(2);
    expect(automationJobOutcomeSummary(source)).toEqual({
      text: 'Project batch running for 2 selected targets.',
      hasMetrics: false,
    });
  });

  it('projects a current Mission Scope without leaking target identity or title literals', () => {
    const current = missionProject();
    const presentation = automationJobMissionScopePresentation(
      missionJob(current),
      current,
    );
    expect(presentation).toEqual(
      expect.objectContaining({
        status: 'available',
        targetCount: 2,
        representativeOrdinal: 1,
      }),
    );
    if (!presentation || presentation.status !== 'available')
      throw new Error('expected available Mission Scope');
    expect(presentation.ruleSummary).toContain(
      'Title contains rule included; literal redacted.',
    );
    const rendered = JSON.stringify(presentation);
    expect(rendered).not.toContain('private-campaign');
    expect(rendered).not.toContain('library-doc-ref');
    expect(rendered).not.toContain('tile-first');
    expect(rendered).not.toContain('Gemini');
    expect(rendered).not.toContain('project-target-criteria');
    expect('fingerprint' in presentation).toBe(false);
  });

  it.each([
    ['contains', 'Title contains rule included; literal redacted.'],
    ['starts-with', 'Title starts with rule included; literal redacted.'],
    ['ends-with', 'Title ends with rule included; literal redacted.'],
    ['equals', 'Title is exactly rule included; literal redacted.'],
  ] as const)(
    'uses human title operator copy without exposing its literal: %s',
    (operator, expected) => {
      const presentation = automationJobMissionScopePresentation(
        missionJob(missionProject(), operator),
        missionProject(),
      );
      expect(presentation).toEqual(
        expect.objectContaining({ status: 'available' }),
      );
      if (!presentation || presentation.status !== 'available')
        throw new Error('expected available Mission Scope');
      expect(presentation.ruleSummary).toContain(expected);
      expect(JSON.stringify(presentation)).not.toContain(
        missionTitleLiteral(operator),
      );
    },
  );

  it('shows only the generic unavailable state when the current project version or matcher result is stale', () => {
    const current = missionProject();
    const source = missionJob(current);
    expect(
      automationJobMissionScopePresentation(source, {
        ...current,
        updatedAt: current.updatedAt + 1,
      }),
    ).toEqual({ status: 'unavailable' });
    expect(
      automationJobMissionScopePresentation(source, {
        ...current,
        documents: current.documents.map((document) => ({
          ...document,
          flag: 'reject',
        })),
      }),
    ).toEqual({ status: 'unavailable' });
  });

  it('does not invent a Mission Scope presentation for legacy Jobs', () => {
    expect(
      automationJobMissionScopePresentation(job('queued'), missionProject()),
    ).toBeNull();
  });

  it('hides derived technical correlation material only for Mission-provenance Jobs', () => {
    const scoped = missionJob(missionProject());
    expect(automationJobTechnicalCorrelation(scoped)).toEqual({
      hidden: true,
      message: 'Internal correlation hidden for Mission provenance.',
    });

    const legacy = job('queued');
    legacy.dedupeKey = 'legacy-dedupe-key';
    expect(automationJobTechnicalCorrelation(legacy)).toEqual({
      hidden: false,
      dedupeKey: 'legacy-dedupe-key',
      planFingerprint: null,
    });
  });

  it('extracts only the bounded AI Treatment plan marker from a durable invocation key', () => {
    const treatmentJob = job('queued');
    treatmentJob.dedupeKey =
      'project-enqueue-retry-identity-123--project-plan-deadbeef';
    expect(automationJobPlanFingerprint(treatmentJob)).toBe(
      'project-plan-deadbeef',
    );

    treatmentJob.dedupeKey =
      'project-enqueue-retry-identity-123--project-plan-DEADBEEF';
    expect(automationJobPlanFingerprint(treatmentJob)).toBeNull();
    treatmentJob.dedupeKey = 'arbitrary legacy key with unbounded metadata';
    expect(automationJobPlanFingerprint(treatmentJob)).toBeNull();
  });

  it('renders reported planner provenance for AI jobs and omits it for legacy jobs', () => {
    const source = job('queued');
    expect(automationJobPlannerLine(source)).toBeNull();
    source.plan.plannerProvenance = {
      kind: 'ai-treatment-plan-v1',
      providerLabel: 'Gemini',
      modelLabel: 'gemini-fast',
      planFingerprint: 'fnv1a64:0123456789abcdef',
      plannedAt: '2026-07-27T12:00:00.000Z',
      planSource: 'local-companion',
      intentMode: 'describe-goal',
      plannerRole: 'fast',
    };
    expect(automationJobPlannerLine(source)).toBe(
      'Unverified Reported Planner: Fast Plan · Gemini · gemini-fast',
    );
    source.plan.plannerProvenance = {
      ...source.plan.plannerProvenance,
      modelLabel: 'gemini-3.6-flash',
      plannerRole: 'reasoning',
    };
    expect(automationJobPlannerLine(source)).toBe(
      'Unverified Reported Planner: Detailed Plan · Gemini · gemini-3.6-flash',
    );
    expect(automationJobPlannerTechnicalDetails(source)).toEqual(
      expect.objectContaining({
        fingerprint: 'fnv1a64:0123456789abcdef',
        plannedAt: '2026-07-27T12:00:00.000Z',
      }),
    );

    const scoped = missionJob(missionProject());
    scoped.plan.plannerProvenance = source.plan.plannerProvenance;
    scoped.plan.recipeSnapshot = {
      ...scoped.plan.recipeSnapshot,
      name: 'AI Treatment · Denoise · deadbeef',
      tags: ['ai-treatment'],
    };
    expect(automationJobPlannerLine(scoped)).toContain('Gemini');
    expect(automationJobPlannerTechnicalDetails(scoped)).toBeNull();
    expect(automationJobDisplayName(scoped)).toBe('AI Treatment · Denoise');
    expect(automationJobDisplayName(source)).toBe(
      source.plan.recipeSnapshot.name,
    );
  });

  it('redacts a persisted Mission report fingerprint in every Jobs handoff projection', () => {
    const scoped = missionJob(missionProject());
    const fingerprint = scoped.plan.plannerProvenance?.planFingerprint;
    if (!fingerprint) throw new Error('expected Mission planner fingerprint');
    const legacyReport = `Reported planner (unverified): Gemini · gemini-fast · fast · describe-goal · ${fingerprint}`;

    expect(automationJobReportSummary(scoped, legacyReport)).toBe(
      'Reported planner (unverified): Gemini · gemini-fast · fast · describe-goal',
    );
    expect(
      automationJobReportSummary(
        {
          plan: {
            ...scoped.plan,
            plannerProvenance: undefined,
          },
        },
        legacyReport.replace(fingerprint, 'fnv1a64:fedcba9876543210'),
      ),
    ).toBe(
      'Reported planner (unverified): Gemini · gemini-fast · fast · describe-goal',
    );
    expect(automationJobReportSummary(job('succeeded'), legacyReport)).toBe(
      legacyReport,
    );
  });

  it('leads terminal jobs with reported processed, exported, and skipped outcomes', () => {
    const source = job('succeeded');
    source.artifacts = [
      {
        kind: 'report',
        id: 'report',
        name: 'summary',
        summary: 'Detailed report',
        createdAt: 2,
        metrics: { processed: 3, skipped: 1, exported: 2 },
      },
    ];

    expect(automationJobOutcomeSummary(source)).toEqual({
      text: automationJobOutcomeLabel(source),
      hasMetrics: true,
    });
  });

  it('names every terminal batch state explicitly when no report metrics are available', () => {
    const terminalBatch = (status: AutomationJobRecord['status']) => {
      const source = job(status);
      source.plan = {
        ...source.plan,
        kind: 'project-batch-v1',
        target: { kind: 'project', projectId: 'campaign' },
        attachments: [
          {
            kind: 'project-document',
            id: 'target',
            projectId: 'campaign',
            documentRefId: 'target',
            name: 'target.png',
          },
        ],
      };
      return source;
    };
    expect(
      automationJobOutcomeSummary(terminalBatch('succeeded'))?.text,
    ).toBe(JOB_OUTCOME_COPY.legacyDone);
    expect(
      automationJobOutcomeSummary(terminalBatch('failed'))?.text,
    ).toContain('failed');
    expect(
      automationJobOutcomeSummary(terminalBatch('cancelled'))?.text,
    ).toContain('cancelled');
    expect(
      automationJobOutcomeSummary(terminalBatch('interrupted'))?.text,
    ).toContain('interrupted');
  });

  it('uses durable per-target checkpoints for safe resume and honest throughput', () => {
    const source = job('paused');
    source.plan = {
      ...source.plan,
      kind: 'project-batch-v1',
      target: {
        kind: 'project',
        projectId: 'campaign',
        projectName: 'Campaign',
      },
    };
    source.batchSummary = {
      total: 20,
      completed: 8,
      processed: 7,
      skipped: 1,
      exported: 6,
      nextOrdinal: 8,
      activeOrdinal: null,
      activeTimeMs: null,
      resumeSafety: 'safe',
    };
    source.createdAt = 1_000;
    source.updatedAt = 121_000;
    source.attempts = [
      {
        status: 'succeeded',
        number: 1,
        ownerId: 'owner',
        fencingEpoch: 1,
        startedAt: 21_000,
        endedAt: 141_000,
        error: null,
      },
    ];

    expect(automationJobBatchProgress(source)).toEqual({
      total: 20,
      completed: 8,
      processed: 7,
      skipped: 1,
      exported: 6,
    });
    expect(canResumeAutomationJob(source)).toBe(true);
    expect(automationJobResumeMessage(source)).toContain('remaining targets');
    expect(automationJobActiveElapsedMs(source, 999_000)).toBe(120_000);
    expect(
      automationJobThroughput(
        source,
        automationJobBatchProgress(source)!,
        999_000,
      ),
    ).toEqual(
      expect.objectContaining({
        targetsPerMinute: 4,
        estimatedRemainingMs: 180_000,
      }),
    );

    source.batchSummary = { ...source.batchSummary, resumeSafety: 'uncertain' };
    expect(canResumeAutomationJob(source)).toBe(false);
    expect(automationJobResumeMessage(source)).toContain(
      'interrupted after dispatch',
    );

    source.status = 'interrupted';
    source.batchSummary = { ...source.batchSummary, resumeSafety: 'safe' };
    expect(canResumeAutomationJob(source)).toBe(true);
    expect(automationJobResumeMessage(source)).toBe(AUTOMATION_JOBS_RESUME_REMAINING_TARGETS_COPY);
  });

  it('keeps running and queued work in execution order while retaining attention separately', () => {
    const first = job('queued', 100);
    first.createdAt = 10;
    const next = job('queued', 10);
    next.createdAt = 20;
    const running = job('running', 20);
    running.createdAt = 5;
    const paused = job('paused', 30);
    paused.createdAt = 1;
    const sections = automationJobSections([next, paused, first, running]);

    expect(
      sections.map((section) => [
        section.id,
        section.jobs.map((item) => item.id),
      ]),
    ).toEqual([
      ['attention', [paused.id]],
      ['running', [running.id]],
      ['queued', [first.id, next.id]],
      ['saved', []],
      ['history', []],
    ]);
  });

  it('moves a reviewed attention record to History without changing its original status', () => {
    const reviewed = job('failed', 30);
    reviewed.attentionReviewedAt = 40;

    const sections = automationJobSections([reviewed]);
    expect(
      sections.find((section) => section.id === 'attention')?.jobs,
    ).toEqual([]);
    expect(sections.find((section) => section.id === 'history')?.jobs).toEqual([
      reviewed,
    ]);
    expect(
      sections.find((section) => section.id === 'history')?.jobs[0]?.status,
    ).toBe('failed');
  });

  it('keeps a reviewed, resumable paused batch in Saved instead of History', () => {
    const paused = job('paused', 30);
    paused.plan = {
      ...paused.plan,
      kind: 'project-batch-v1',
      target: { kind: 'project', projectId: 'campaign' },
    };
    paused.batchSummary = {
      total: 3,
      completed: 1,
      processed: 1,
      skipped: 0,
      exported: 1,
      nextOrdinal: 1,
      activeOrdinal: null,
      activeTimeMs: null,
      resumeSafety: 'safe',
    };
    paused.attentionReviewedAt = 40;
    const sections = automationJobSections([paused]);
    expect(sections.find((section) => section.id === 'saved')?.jobs).toEqual([
      paused,
    ]);
    expect(sections.find((section) => section.id === 'history')?.jobs).toEqual(
      [],
    );
  });

  it('does not treat queue wait as processing time and keeps uncertain cancellation visible', () => {
    const queued = job('queued');
    queued.plan = {
      ...queued.plan,
      kind: 'project-batch-v1',
      target: { kind: 'project', projectId: 'campaign' },
    };
    queued.batchSummary = {
      total: 4,
      completed: 1,
      processed: 1,
      skipped: 0,
      exported: 1,
      nextOrdinal: 1,
      activeOrdinal: null,
      activeTimeMs: null,
      resumeSafety: 'safe',
    };
    queued.createdAt = 1;
    expect(automationJobActiveElapsedMs(queued, 60 * 60 * 1_000)).toBeNull();
    expect(
      automationJobThroughput(
        queued,
        automationJobBatchProgress(queued)!,
        60 * 60 * 1_000,
      ),
    ).toBeNull();

    const cancelled = job('cancelled');
    cancelled.batchSummary = {
      total: 4,
      completed: 1,
      processed: 1,
      skipped: 0,
      exported: 1,
      nextOrdinal: 1,
      activeOrdinal: null,
      activeTimeMs: null,
      resumeSafety: 'uncertain',
    };
    expect(
      automationJobSections([cancelled]).find(
        (section) => section.id === 'attention',
      )?.jobs,
    ).toEqual([cancelled]);
    expect(
      automationJobSections([cancelled]).find(
        (section) => section.id === 'history',
      )?.jobs,
    ).toEqual([]);
  });

  it('does not request project review for safe cancellation or a safe recovered batch boundary', () => {
    const queuedCancellation = job('cancelled');
    expect(automationJobRequiresReview(queuedCancellation)).toBe(false);

    const boundaryCancellation = job('cancelled');
    boundaryCancellation.batchSummary = {
      total: 4,
      completed: 2,
      processed: 2,
      skipped: 0,
      exported: 2,
      nextOrdinal: 2,
      activeOrdinal: null,
      activeTimeMs: null,
      resumeSafety: 'safe',
    };
    boundaryCancellation.attempts = [
      {
        status: 'cancelled',
        number: 1,
        ownerId: 'owner',
        fencingEpoch: 1,
        startedAt: 1,
        endedAt: 2,
        error: null,
      },
    ];
    expect(automationJobRequiresReview(boundaryCancellation)).toBe(false);

    const safelyInterrupted = job('interrupted');
    safelyInterrupted.plan = {
      ...safelyInterrupted.plan,
      kind: 'project-batch-v1',
      target: { kind: 'project', projectId: 'campaign' },
    };
    safelyInterrupted.batchSummary = {
      total: 4,
      completed: 2,
      processed: 2,
      skipped: 0,
      exported: 2,
      nextOrdinal: 2,
      activeOrdinal: null,
      activeTimeMs: null,
      resumeSafety: 'safe',
    };
    safelyInterrupted.attempts = [
      {
        status: 'interrupted',
        number: 1,
        ownerId: 'owner',
        fencingEpoch: 1,
        startedAt: 1,
        endedAt: 2,
        error: null,
      },
    ];
    expect(canResumeAutomationJob(safelyInterrupted)).toBe(true);
    expect(automationJobResumeMessage(safelyInterrupted)).toBe(AUTOMATION_JOBS_RESUME_REMAINING_TARGETS_COPY);
    expect(automationJobInterruptedMessage(safelyInterrupted)).toBeNull();
    expect(automationJobRequiresReview(safelyInterrupted)).toBe(false);

    const unsafeInterruption = job('interrupted');
    unsafeInterruption.batchSummary = {
      total: 4,
      completed: 1,
      processed: 1,
      skipped: 0,
      exported: 1,
      nextOrdinal: 1,
      activeOrdinal: null,
      activeTimeMs: null,
      resumeSafety: 'uncertain',
    };
    unsafeInterruption.steps = [
      {
        id: 'batch',
        label: 'Run Project Batch',
        sideEffect: 'external',
        status: 'uncertain',
        startedAt: 1,
        endedAt: 2,
        error: 'Interrupted',
      },
    ];
    expect(automationJobInterruptedMessage(unsafeInterruption)).toContain(
      'effects are not confirmed',
    );
    expect(automationJobRequiresReview(unsafeInterruption)).toBe(true);
  });

  it('shows a bounded safe model audit without persisting provider reasoning', () => {
    const source = job('queued');
    source.plan.plannerProvenance = {
      kind: 'ai-treatment-plan-v1',
      providerLabel: 'Gemini',
      modelLabel: 'gemini-3.5-flash-lite',
      planFingerprint: 'fnv1a64:0123456789abcdef',
      plannedAt: '2026-07-27T12:00:00.000Z',
      planSource: 'local-companion',
      intentMode: 'teach-by-example',
      plannerRole: 'fast',
      planningActivity: {
        kind: 'planning-activity-v1',
        maxRounds: 3,
        maxOutputTokens: 2048,
        observedRound: 2,
        finalStage: 'plan-validated',
        thinkingLevel: 'minimal',
      },
    };
    source.plan.recipeSnapshot.steps = [
      { type: 'apply-photo-action', action: 'dehaze' },
      { type: 'export', export: { fileSuffix: '-web', format: 'png' } },
    ];

    expect(automationJobModelActivity(source)).toEqual(
      expect.objectContaining({
        planner: expect.stringContaining('Planning finished once'),
        activitySummary: expect.stringContaining(
          '2048 output tokens per provider round; actual usage unavailable. Observed round 2/3',
        ),
        recipeSummary: expect.stringContaining('photo action, export'),
        replaySummary: expect.stringContaining(
          'does not ask the planner again per target',
        ),
        safetyNotice:
          'Hidden reasoning and raw provider output are not recorded or shown.',
      }),
    );
  });

  it('serializes only the four safe Model Activity handoff lines', () => {
    const source = job('queued');
    source.id = 'job-secret-id';
    source.dedupeKey = 'dedupe-secret-key';
    Object.assign(source, {
      rawProviderOutput: 'raw-output-secret',
      targetId: 'target-secret-id',
      credential: 'credential-secret',
    });
    source.plan.plannerProvenance = {
      kind: 'ai-treatment-plan-v1',
      providerLabel: 'Gemini',
      modelLabel: 'gemini-3.5-flash-lite',
      planFingerprint: 'fnv1a64:0123456789abcdef',
      plannedAt: '2026-07-27T12:00:00.000Z',
      planSource: 'local-companion',
      intentMode: 'describe-goal',
      plannerRole: 'fast',
      planningActivity: {
        kind: 'planning-activity-v1',
        maxRounds: 3,
        maxOutputTokens: 2048,
        observedRound: 1,
        finalStage: 'plan-validated',
        thinkingLevel: 'minimal',
      },
    };
    source.plan.recipeSnapshot.steps = [
      { type: 'apply-photo-action', action: 'dehaze' },
    ];

    expect(automationJobModelActivityHandoffText(source)).toBe(
      [
        'Planner: Planning finished once before this job was queued. Reported planner: Fast Plan · Gemini · gemini-3.5-flash-lite.',
        'Activity: Route budget: minimal thinking · 3 max rounds · 2048 output tokens per provider round; actual usage unavailable. Observed round 1/3; final validated stage: plan validated.',
        'Recipe: Frozen recipe: 1 reviewed step (photo action).',
        'Replay and safety: The reviewed recipe replays locally for each target; this job does not ask the planner again per target. Hidden reasoning and raw provider output are not recorded or shown. This local brief is descriptive only; it does not approve, queue, rerun, or change the job.',
      ].join('\n'),
    );
    const handoff = automationJobModelActivityHandoffText(source)!;
    expect(handoff.split('\n')).toHaveLength(4);
    expect(handoff).not.toContain('job-secret-id');
    expect(handoff).not.toContain('dedupe-secret-key');
    expect(handoff).not.toContain('fnv1a64:0123456789abcdef');
    expect(handoff).not.toContain('raw-output-secret');
    expect(handoff).not.toContain('target-secret-id');
    expect(handoff).not.toContain('credential-secret');
  });

  it('uses the canonical Detailed Plan label in the safe reasoning-route handoff', () => {
    const source = job('queued');
    Object.assign(source, {
      rawProviderOutput: 'raw-output-secret',
      credential: 'credential-secret',
    });
    source.plan.plannerProvenance = {
      kind: 'ai-treatment-plan-v1',
      providerLabel: 'Gemini',
      modelLabel: 'gemini-3.6-flash',
      planFingerprint: 'fnv1a64:fedcba9876543210',
      plannedAt: '2026-07-27T12:01:00.000Z',
      planSource: 'local-companion',
      intentMode: 'describe-goal',
      plannerRole: 'reasoning',
      planningActivity: {
        kind: 'planning-activity-v1',
        maxRounds: 6,
        maxOutputTokens: 8192,
        observedRound: 2,
        finalStage: 'plan-validated',
        thinkingLevel: 'medium',
      },
    };
    source.plan.recipeSnapshot.steps = [
      { type: 'apply-photo-action', action: 'denoise' },
    ];

    const handoff = automationJobModelActivityHandoffText(source)!;
    expect(handoff).toBe(
      [
        'Planner: Planning finished once before this job was queued. Reported planner: Detailed Plan · Gemini · gemini-3.6-flash.',
        'Activity: Route budget: medium thinking · 6 max rounds · 8192 output tokens per provider round; actual usage unavailable. Observed round 2/6; final validated stage: plan validated.',
        'Recipe: Frozen recipe: 1 reviewed step (photo action).',
        'Replay and safety: The reviewed recipe replays locally for each target; this job does not ask the planner again per target. Hidden reasoning and raw provider output are not recorded or shown. This local brief is descriptive only; it does not approve, queue, rerun, or change the job.',
      ].join('\n'),
    );
    expect(handoff.split('\n')).toHaveLength(4);
    expect(handoff).not.toContain('Reasoning Plan');
    expect(handoff).not.toContain('raw-output-secret');
    expect(handoff).not.toContain('credential-secret');
    expect(handoff).not.toContain('fnv1a64:fedcba9876543210');
  });

  it('uses fixed unavailable copy for imported records and omits Model Activity handoff when provenance is absent', () => {
    const imported = job('queued');
    imported.plan.plannerProvenance = {
      kind: 'ai-treatment-plan-v1',
      providerLabel: 'Imported',
      modelLabel: 'archive',
      planFingerprint: 'fnv1a64:0011223344556677',
      plannedAt: '2026-07-27T12:02:00.000Z',
      planSource: 'imported-plan',
      intentMode: 'unknown',
      plannerRole: 'unknown',
    };
    expect(automationJobModelActivityHandoffText(imported)).toBe(
      [
        'Planner: Planner metadata is unverified. No observed local-companion planning receipt is available.',
        'Activity: No observed bounded planning activity is available for this record.',
        'Recipe: Frozen recipe: no executable recipe steps.',
        'Replay and safety: The reviewed recipe replays locally for each target; this job does not ask the planner again per target. This record cannot verify an observed local-companion planning pass. Hidden reasoning and raw provider output are not recorded or shown. This local brief is descriptive only; it does not approve, queue, rerun, or change the job.',
      ].join('\n'),
    );
    expect(automationJobModelActivityHandoffText(job('queued'))).toBeNull();
  });

  it('does not copy hostile imported labels or rejected route-mismatch activity', () => {
    const imported = job('queued');
    imported.plan.plannerProvenance = {
      kind: 'ai-treatment-plan-v1',
      providerLabel: 'provider-secret.example',
      modelLabel: 'model-secret',
      planFingerprint: 'fnv1a64:0011223344556677',
      plannedAt: '2026-07-27T12:02:00.000Z',
      planSource: 'imported-plan',
      intentMode: 'unknown',
      plannerRole: 'unknown',
    };
    const importedHandoff = automationJobModelActivityHandoffText(imported)!;
    expect(importedHandoff).toContain('Planner metadata is unverified.');
    expect(importedHandoff).not.toContain('provider-secret.example');
    expect(importedHandoff).not.toContain('model-secret');

    const mismatched = job('queued');
    mismatched.plan.plannerProvenance = {
      kind: 'ai-treatment-plan-v1',
      providerLabel: 'Gemini',
      modelLabel: 'gemini-3.6-flash',
      planFingerprint: 'fnv1a64:0123456789abcdef',
      plannedAt: '2026-07-27T12:00:00.000Z',
      planSource: 'local-companion',
      intentMode: 'describe-goal',
      plannerRole: 'fast',
      planningActivity: {
        kind: 'planning-activity-v1',
        maxRounds: 3,
        maxOutputTokens: 2048,
        observedRound: 1,
        finalStage: 'plan-validated',
        thinkingLevel: 'minimal',
      },
    };
    const mismatchedHandoff =
      automationJobModelActivityHandoffText(mismatched)!;
    expect(mismatchedHandoff).toContain(
      'Activity: No observed bounded planning activity is available for this record.',
    );
    expect(mismatchedHandoff).not.toContain('gemini-3.6-flash');
    expect(mismatchedHandoff).not.toContain(
      '1024 output tokens per provider round',
    );
  });

  it('keeps handoff bytes stable when locale number formatting is unavailable or different', () => {
    const source = job('queued');
    source.plan.plannerProvenance = {
      kind: 'ai-treatment-plan-v1',
      providerLabel: 'Gemini',
      modelLabel: 'gemini-3.5-flash-lite',
      planFingerprint: 'fnv1a64:0123456789abcdef',
      plannedAt: '2026-07-27T12:00:00.000Z',
      planSource: 'local-companion',
      intentMode: 'describe-goal',
      plannerRole: 'fast',
      planningActivity: {
        kind: 'planning-activity-v1',
        maxRounds: 3,
        maxOutputTokens: 2048,
        observedRound: 1,
        finalStage: 'plan-validated',
        thinkingLevel: 'minimal',
      },
    };
    const localeSpy = vi
      .spyOn(Number.prototype, 'toLocaleString')
      .mockReturnValue('٢٬٠٤٨');
    try {
      const handoff = automationJobModelActivityHandoffText(source)!;
      expect(handoff).toContain('2048 output tokens per provider round');
      expect(handoff).not.toContain('٢٬٠٤٨');
    } finally {
      localeSpy.mockRestore();
    }
  });

  it('deduplicates retained local planning receipts by safe stable receipt identity', () => {
    const fast = job('queued');
    fast.plan.plannerProvenance = {
      kind: 'ai-treatment-plan-v1',
      providerLabel: 'Gemini',
      modelLabel: 'gemini-3.5-flash-lite',
      planFingerprint: 'fnv1a64:0123456789abcdef',
      plannedAt: '2026-07-27T12:00:00.000Z',
      planSource: 'local-companion',
      intentMode: 'teach-by-example',
      plannerRole: 'fast',
      planningActivity: {
        kind: 'planning-activity-v1',
        maxRounds: 3,
        maxOutputTokens: 2048,
        observedRound: 1,
        finalStage: 'plan-validated',
        thinkingLevel: 'minimal',
      },
    };
    const reasoning = job('succeeded');
    reasoning.plan.plannerProvenance = {
      kind: 'ai-treatment-plan-v1',
      providerLabel: 'Gemini',
      modelLabel: 'gemini-3.6-flash',
      planFingerprint: 'fnv1a64:fedcba9876543210',
      plannedAt: '2026-07-27T12:01:00.000Z',
      planSource: 'local-companion',
      intentMode: 'describe-goal',
      plannerRole: 'reasoning',
      planningActivity: {
        kind: 'planning-activity-v1',
        maxRounds: 6,
        maxOutputTokens: 8192,
        observedRound: 2,
        finalStage: 'plan-validated',
        thinkingLevel: 'medium',
      },
    };
    const imported = job('failed');
    imported.plan.plannerProvenance = {
      kind: 'ai-treatment-plan-v1',
      providerLabel: 'Imported',
      modelLabel: 'archive',
      planFingerprint: 'fnv1a64:0011223344556677',
      plannedAt: '2026-07-27T12:02:00.000Z',
      planSource: 'imported-plan',
      intentMode: 'unknown',
      plannerRole: 'unknown',
    };
    const noReceipt = job('cancelled');
    const duplicateFast = {
      ...fast,
      id: 'duplicate-fast',
      plan: {
        ...fast.plan,
        plannerProvenance: { ...fast.plan.plannerProvenance! },
      },
    };
    const distinctFast = job('paused');
    distinctFast.plan.plannerProvenance = {
      ...fast.plan.plannerProvenance!,
      plannedAt: '2026-07-27T12:03:00.000Z',
    };

    const summary = automationJobPlanningReceiptsSummary([
      fast,
      duplicateFast,
      distinctFast,
      reasoning,
      imported,
      noReceipt,
    ]);
    expect(summary).toEqual({
      receiptCount: 3,
      observedRounds: 4,
      configuredRoundCaps: 12,
      providerGroups: [
        'Gemini · gemini-3.5-flash-lite · Fast Plan (2)',
        'Gemini · gemini-3.6-flash · Detailed Plan (1)',
      ],
    });
    const serializedReceiptKey = JSON.stringify([
      'fnv1a64:0123456789abcdef',
      '2026-07-27T12:00:00.000Z',
      'Gemini',
      'gemini-3.5-flash-lite',
      'fast',
      3,
      2048,
      1,
      'plan-validated',
      'minimal',
    ]);
    const renderedAggregate = JSON.stringify(summary);
    expect(renderedAggregate).not.toContain(serializedReceiptKey);
    expect(renderedAggregate).not.toContain('fnv1a64:0123456789abcdef');
    expect(renderedAggregate).not.toContain('2026-07-27T12:00:00.000Z');
    expect(
      automationJobPlanningReceiptsSummary([imported, noReceipt]),
    ).toBeNull();
  });

  it('announces changing nonterminal batch progress instead of its stable outcome summary', () => {
    const running = job('running');
    running.plan = {
      ...running.plan,
      kind: 'project-batch-v1',
      target: { kind: 'project', projectId: 'campaign' },
    };
    running.steps = [
      {
        id: 'batch',
        label: 'Run Project Batch',
        sideEffect: 'external',
        status: 'running',
        startedAt: 1,
        endedAt: null,
        error: null,
      },
    ];
    running.batchSummary = {
      total: 5,
      completed: 2,
      processed: 2,
      skipped: 0,
      exported: 2,
      nextOrdinal: 2,
      activeOrdinal: 2,
      activeTimeMs: 1,
      resumeSafety: 'safe',
    };
    expect(automationJobOutcomeSummary(running)?.text).toBe(
      'Project batch running for 0 selected targets.',
    );
    expect(automationJobLiveStatus(running)).toBe(
      'Running. 2 of 5 targets settled: 2 processed targets · 0 skipped targets. Active target 3.',
    );
    running.batchSummary = {
      ...running.batchSummary,
      completed: 3,
      processed: 3,
      exported: 3,
      nextOrdinal: 3,
      activeOrdinal: 3,
    };
    expect(automationJobLiveStatus(running)).toBe(
      'Running. 3 of 5 targets settled: 3 processed targets · 0 skipped targets. Active target 4.',
    );
  });
});

/**
 * R107 — a cancel request the runner outran is durably kept on the settled
 * job's control shape. These are the sentences that make it visible; without
 * them the record is a silent no-op to the person who pressed Cancel.
 */
describe('a cancel request the runner outran', () => {
  function withLateCancel(
    status: AutomationJobRecord['status'],
    kind: 'generic-v1' | 'project-batch-v1' = 'project-batch-v1',
  ): AutomationJobRecord {
    const source = job(status);
    source.plan = { ...source.plan, kind };
    source.control = { kind: 'cancel', requestedAt: 9, requestedBy: 'operator' };
    return source;
  }

  it('says a settled batch finished before the cancel applied', () => {
    expect(automationJobLateCancelNotice(withLateCancel('succeeded'))).toBe(
      AUTOMATION_JOB_LATE_CANCEL_COPY.batchFinished,
    );
    expect(automationJobLateCancelNotice(withLateCancel('failed'))).toBe(
      AUTOMATION_JOB_LATE_CANCEL_COPY.batchStopped,
    );
  });

  it('names a generic job as a job rather than a batch', () => {
    expect(
      automationJobLateCancelNotice(withLateCancel('succeeded', 'generic-v1')),
    ).toBe(AUTOMATION_JOB_LATE_CANCEL_COPY.jobFinished);
    expect(
      automationJobLateCancelNotice(withLateCancel('failed', 'generic-v1')),
    ).toBe(AUTOMATION_JOB_LATE_CANCEL_COPY.jobStopped);
  });

  it('never reports a live request, or an applied cancellation, as outrun', () => {
    for (const status of ['queued', 'running', 'paused', 'interrupted'] as const)
      expect(automationJobLateCancelNotice(withLateCancel(status))).toBeNull();
    // Applying a cancel clears the control, so a cancelled job can never carry
    // one; a fabricated row must still not be read as "finished first".
    expect(automationJobLateCancelNotice(withLateCancel('cancelled'))).toBeNull();
    expect(automationJobLateCancelNotice(job('succeeded'))).toBeNull();
  });

  it('leaves the pause request wording alone', () => {
    const paused = job('running');
    paused.control = { kind: 'pause', requestedAt: 9, requestedBy: 'operator' };
    expect(automationJobLateCancelNotice(paused)).toBeNull();
  });
});

 it('uses the photo outcome in both the Jobs list and completion announcement', () => {
   const source = job('succeeded');
   source.batchSummary = { total: 20, completed: 20, processed: 14, skipped: 6, needsCheck: 2,
     exported: 0, nextOrdinal: 20, activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe' };
   expect(automationJobOutcomeSummary(source)?.text).toBe(automationJobOutcomeLabel(source));
   expect(automationJobLiveStatus(source)).toBe(automationJobOutcomeLabel(source));
   expect(automationJobOutcomeSummary(source)?.text).not.toContain('Succeeded');
 });
