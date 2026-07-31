import { describe, expect, it } from 'vitest';

import {
  createProjectIntentTreatmentHandoffV1,
  serializeProjectIntentTreatmentHandoffV1,
} from '@/lib/automation/project/projectIntentTreatmentHandoff';
import { createProjectIntentPlanV1, projectIntentToolClassification } from '@/lib/automation/project/projectIntentPlan';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  PROJECT_INTENT_TREATMENT_IMPORT_GOAL,
  PROJECT_INTENT_TREATMENT_IMPORT_MODEL_LABEL,
  PROJECT_INTENT_TREATMENT_IMPORT_PROVIDER_LABEL,
  PROJECT_INTENT_TREATMENT_IMPORT_TOOL,
  importProjectIntentTreatmentHandoffToAiTreatmentPlan,
} from './projectIntentTreatmentImportModel';
import { serializeAiTreatmentPlanArtifact } from '@/lib/automation/project/aiTreatmentPlan';

function document(id: string, revisionAtAdd: number): LibraryDocumentRef {
  return { id, title: `${id}.png`, width: 100, height: 100, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: id }, addedAt: 1, revisionAtAdd };
}

function project(documents = [document('first', 2), document('representative', 3)], updatedAt = 4): LibraryProject {
  return { id: 'project-a', name: 'Private project name', createdAt: 1, updatedAt, notes: 'Private project notes', documents };
}

function canonicalHandoff(
  current = project(),
  sourceOrigin: 'local-companion-unverified' | 'imported-unverified' = 'imported-unverified',
  selectedIds?: readonly string[],
): string {
  const targets = current.documents
    .filter((entry) => entry.source.kind !== 'placeholder' && (!selectedIds || selectedIds.includes(entry.id)))
    .map((entry) => ({ id: entry.id, version: entry.revisionAtAdd ?? null }));
  const sourcePlan = createProjectIntentPlanV1({
    project: { id: current.id, version: current.updatedAt },
    targets,
    representativeTargetId: targets[targets.length - 1]!.id,
    replayableBatch: {
      classification: projectIntentToolClassification('gimpshop.run_project_batch'),
      lookPresetSnapshots: [],
      recipe: {
        id: 'clean', name: 'Clean', description: 'Apply the approved treatment.', loop: 'product-cleanup', tags: ['catalog'],
        steps: [{ type: 'resize-canvas', width: 800, height: 600 }, { type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } }],
      },
    },
    oneOffActions: [{ id: 'one-off', toolName: 'gimpshop.run_editor_command', arguments: { id: 'editor.file.export', requestedOutcome: 'private one-off prose' }, classification: projectIntentToolClassification('gimpshop.run_editor_command') }],
    capabilityGaps: [{ id: 'gap', capability: 'Private capability-gap prose' }],
  });
  return serializeProjectIntentTreatmentHandoffV1(createProjectIntentTreatmentHandoffV1({ createdAt: '2026-07-28T12:00:00.000Z', sourceOrigin, sourcePlan }));
}

function converted(text = canonicalHandoff(), current: unknown = project()) {
  return importProjectIntentTreatmentHandoffToAiTreatmentPlan(text, current, '2026-07-28T12:30:00.000Z');
}

describe('Project Intent treatment import model', () => {
  it('converts both canonical source origins into a fresh local AI Treatment v3 artifact', () => {
    for (const sourceOrigin of ['local-companion-unverified', 'imported-unverified'] as const) {
      const result = converted(canonicalHandoff(project(), sourceOrigin));
      expect(result.kind).toBe('success');
      if (result.kind !== 'success') continue;
      expect(result.artifact).toMatchObject({
        version: 3,
        createdAt: '2026-07-28T12:30:00.000Z',
        goal: PROJECT_INTENT_TREATMENT_IMPORT_GOAL,
        modelLabel: PROJECT_INTENT_TREATMENT_IMPORT_MODEL_LABEL,
        providerLabel: PROJECT_INTENT_TREATMENT_IMPORT_PROVIDER_LABEL,
        projectId: 'project-a', projectUpdatedAt: 4,
        toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 3, tool: PROJECT_INTENT_TREATMENT_IMPORT_TOOL }],
      });
      expect(result.excludedLaneCounts).toEqual({ oneOffActions: 1, planningOnlyReads: 0, capabilityGaps: 1 });
      expect(result.representativeTargetId).toBe('representative');
    }
  });

  it('requires the exact current project, target revisions, and ordered target sequence', () => {
    const text = canonicalHandoff();
    expect(converted(text, { ...project(), id: 'project-b' }).kind).toBe('unavailable');
    expect(converted(text, { ...project(), updatedAt: 5 }).kind).toBe('unavailable');
    expect(converted(text, project([{ ...document('first', 99) }, document('representative', 3)])).kind).toBe('unavailable');
    expect(converted(text, project([...project().documents].reverse())).kind).toBe('unavailable');
  });

  it('accepts an explicitly selected target subset in project order', () => {
    const current = project([document('first', 2), document('second', 3), document('representative', 4)]);
    const result = converted(canonicalHandoff(current, 'imported-unverified', ['first', 'representative']), current);
    expect(result.kind).toBe('success');
    if (result.kind === 'success') {
      expect(result.artifact.selectedProjectRefIds).toEqual(['first', 'representative']);
      expect(result.representativeTargetId).toBe('representative');
    }
  });

  it('rejects a missing, duplicate, or placeholder target binding', () => {
    const text = canonicalHandoff();
    expect(converted(text, project([document('representative', 3)])).kind).toBe('unavailable');
    expect(converted(text, project([{ ...document('first', 2), source: { kind: 'placeholder', reason: 'remote-pending' } }, document('representative', 3)])).kind).toBe('unavailable');
    const duplicate = JSON.parse(text) as { sourcePlan: { targets: unknown[] } };
    duplicate.sourcePlan.targets = [{ id: 'first', version: 2 }, { id: 'first', version: 2 }];
    expect(converted(JSON.stringify(duplicate)).kind).toBe('unavailable');
  });

  it('accepts deeply frozen ordinary LibraryProject data without reading getters', () => {
    const current = project();
    const frozen = Object.freeze({
      ...current,
      documents: Object.freeze(current.documents.map((entry) => Object.freeze({
        ...entry,
        source: Object.freeze({ ...entry.source }),
      }))),
    });
    expect(converted(canonicalHandoff(), frozen).kind).toBe('success');
  });

  it('fails closed for missing or forged batch routes, incompatible recipes, and noncanonical handoff bytes', () => {
    const canonical = canonicalHandoff();
    const handoff = JSON.parse(canonical) as Record<string, unknown>;
    const missing = structuredClone(handoff) as { sourcePlan: { replayableBatch?: unknown } };
    delete missing.sourcePlan.replayableBatch;
    expect(converted(JSON.stringify(missing)).kind).toBe('unavailable');
    const forgedRoute = structuredClone(handoff) as { sourcePlan: { replayableBatch: { classification: { canary: string } } } };
    forgedRoute.sourcePlan.replayableBatch.classification.canary = 'not-applicable';
    expect(converted(JSON.stringify(forgedRoute)).kind).toBe('unavailable');
    const incompatible = structuredClone(handoff) as { sourcePlan: { replayableBatch: { recipe: { steps: unknown[] } } } };
    incompatible.sourcePlan.replayableBatch.recipe.steps = [{ type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } }];
    expect(converted(JSON.stringify(incompatible)).kind).toBe('unavailable');
    expect(converted(' ' + canonical).kind).toBe('unavailable');
  });

  it('keeps exact target order and representative membership without leaking unrelated plan prose or authority', () => {
    const result = converted();
    expect(result.kind).toBe('success');
    if (result.kind !== 'success') return;
    expect(result.artifact.selectedProjectRefIds).toEqual(['first', 'representative']);
    expect(result.artifact.selectedProjectRefIds).toContain('representative');
    const serialized = JSON.stringify(result);
    for (const forbidden of ['private one-off prose', 'Private capability-gap prose', 'requestedOutcome', 'sourceOrigin', 'classification', 'canary', 'consent', 'approval', 'Jobs']) {
      expect(serialized).not.toContain(forbidden);
    }
    expect(result.handoffFingerprint).toMatch(/^project-intent-treatment-handoff-v1:/);
  });

  it('uses neutral local provenance without a provider, model, reviewed, or approved claim', () => {
    const result = converted();
    expect(result.kind).toBe('success');
    if (result.kind !== 'success') return;
    const serialized = serializeAiTreatmentPlanArtifact(result.artifact);
    expect(result.artifact).toMatchObject({
      goal: 'Review an unverified Project Intent treatment.',
      modelLabel: 'No model · Project Intent handoff',
      providerLabel: 'Local conversion',
    });
    expect(JSON.stringify({
      goal: result.artifact.goal,
      modelLabel: result.artifact.modelLabel,
      providerLabel: result.artifact.providerLabel,
    })).not.toMatch(/gemini|provider model|reviewed|approved/i);
    expect(serialized).toContain('"providerLabel":"Local conversion"');
  });

  it('round-trips the new artifact after conversion', () => {
    const result = converted();
    expect(result.kind).toBe('success');
    if (result.kind === 'success') {
      const reparsed = importProjectIntentTreatmentHandoffToAiTreatmentPlan(canonicalHandoff(), project(), '2026-07-28T12:30:00.000Z');
      expect(reparsed).toEqual(result);
    }
  });
});
