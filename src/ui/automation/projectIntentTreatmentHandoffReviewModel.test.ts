import { describe, expect, it } from 'vitest';

import { createProjectIntentPlanV1, projectIntentToolClassification } from '@/lib/automation/project/projectIntentPlan';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  prepareProjectIntentTreatmentHandoffDraft,
  projectIntentTreatmentHandoffSourceOriginForReviewOrigin,
  validateProjectIntentTreatmentHandoffDraft,
} from './projectIntentTreatmentHandoffReviewModel';

function document(id: string, revisionAtAdd: number): LibraryDocumentRef {
  return { id, title: `${id}.png`, width: 100, height: 100, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: id }, addedAt: 1, revisionAtAdd };
}

function project(documents = [document('first', 2), document('second', 3)], updatedAt = 4): LibraryProject {
  return { id: 'project-a', name: 'Catalog', createdAt: 1, updatedAt, documents };
}

function plan(current = project()) {
  return createProjectIntentPlanV1({
    project: { id: current.id, version: current.updatedAt }, targets: current.documents.map((entry) => ({ id: entry.id, version: entry.revisionAtAdd ?? null })), representativeTargetId: 'first',
    replayableBatch: { classification: projectIntentToolClassification('gimpshop.run_project_batch'), lookPresetSnapshots: [], recipe: { id: 'clean', name: 'Clean', description: 'Clean catalog images.', loop: 'product-cleanup', tags: ['catalog'], steps: [{ type: 'resize-canvas', width: 800, height: 600 }, { type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } }] } },
    oneOffActions: [{ id: 'review', toolName: 'gimpshop.run_editor_command', arguments: { id: 'editor.file.export' }, classification: projectIntentToolClassification('gimpshop.run_editor_command') }],
    capabilityGaps: [{ id: 'gap', capability: 'Manual crop review' }],
  });
}

describe('Project Intent treatment handoff review model', () => {
  it('maps only known origins and prepares fixed canonical local/imported drafts', () => {
    expect(projectIntentTreatmentHandoffSourceOriginForReviewOrigin({ kind: 'generated-locally', requestedOutcome: 'private prose' })).toBe('local-companion-unverified');
    expect(projectIntentTreatmentHandoffSourceOriginForReviewOrigin({ kind: 'imported-plan' })).toBe('imported-unverified');
    expect(projectIntentTreatmentHandoffSourceOriginForReviewOrigin({ kind: 'other' })).toBeNull();
    const sourceProject = project();
    for (const origin of [{ kind: 'generated-locally', requestedOutcome: 'private prose' }, { kind: 'imported-plan' }] as const) {
      const prepared = prepareProjectIntentTreatmentHandoffDraft(sourceProject, plan(sourceProject), origin, '2026-07-28T12:00:00.000Z');
      expect(prepared.errors).toEqual([]);
      expect(prepared.draft?.sourceOrigin).toBe(origin.kind === 'generated-locally' ? 'local-companion-unverified' : 'imported-unverified');
      expect(prepared.draft?.laneCounts).toEqual({ replayableBatches: 1, oneOffActions: 1, planningOnlyReads: 0, capabilityGaps: 1, canaryRequired: true });
      expect(JSON.stringify(prepared.draft)).not.toContain('private prose');
      expect(Object.keys(prepared.draft ?? {}).sort()).toEqual(['binding', 'canonicalText', 'laneCounts', 'sourceOrigin']);
    }
  });

  it('keeps lane counts as review context and returns the exact canonical bytes for Copy and Download', () => {
    const sourceProject = project();
    const prepared = prepareProjectIntentTreatmentHandoffDraft(sourceProject, plan(sourceProject), { kind: 'imported-plan' }, '2026-07-28T12:00:00.000Z');
    expect(prepared.draft).not.toBeNull();
    const validated = validateProjectIntentTreatmentHandoffDraft(prepared.draft, sourceProject, plan(sourceProject), { kind: 'imported-plan' });
    expect(validated).toEqual({ canonicalText: prepared.draft?.canonicalText, errors: [] });
    expect(Object.keys(prepared.draft?.binding ?? {}).sort()).toEqual(['origin', 'projectId', 'projectUpdatedAt', 'sourcePlanFingerprint']);
  });

  it('fails closed when the plan, project, target order/revision, or origin becomes stale', () => {
    const sourceProject = project();
    const sourcePlan = plan(sourceProject);
    const prepared = prepareProjectIntentTreatmentHandoffDraft(sourceProject, sourcePlan, { kind: 'generated-locally', requestedOutcome: 'x' }, '2026-07-28T12:00:00.000Z');
    const draft = prepared.draft!;
    const invalid = (changedProject: unknown, changedPlan: unknown, origin: unknown) => expect(validateProjectIntentTreatmentHandoffDraft(draft, changedProject, changedPlan, origin).canonicalText).toBeNull();
    invalid({ ...sourceProject, updatedAt: 5 }, sourcePlan, { kind: 'generated-locally', requestedOutcome: 'x' });
    invalid({ ...sourceProject, documents: [...sourceProject.documents].reverse() }, sourcePlan, { kind: 'generated-locally', requestedOutcome: 'x' });
    invalid({ ...sourceProject, documents: [{ ...sourceProject.documents[0]!, revisionAtAdd: 99 }, sourceProject.documents[1]!] }, sourcePlan, { kind: 'generated-locally', requestedOutcome: 'x' });
    invalid(sourceProject, sourcePlan, { kind: 'imported-plan' });
    const changed = structuredClone(sourcePlan); changed.replayableBatch!.recipe.name = 'Changed';
    invalid(sourceProject, changed, { kind: 'generated-locally', requestedOutcome: 'x' });
  });

  it('fails closed without throwing for hostile public inputs and ineligible recipes', () => {
    const sourceProject = project();
    const sourcePlan = plan(sourceProject);
    const getter = Object.create(Object.prototype, { id: { enumerable: true, get: () => 'project-a' } });
    expect(() => prepareProjectIntentTreatmentHandoffDraft(getter, sourcePlan, { kind: 'imported-plan' })).not.toThrow();
    expect(prepareProjectIntentTreatmentHandoffDraft(getter, sourcePlan, { kind: 'imported-plan' }).draft).toBeNull();
    const proxy = Proxy.revocable({}, {}); proxy.revoke();
    expect(() => prepareProjectIntentTreatmentHandoffDraft(proxy.proxy, sourcePlan, { kind: 'imported-plan' })).not.toThrow();
    const noBatch = structuredClone(sourcePlan); delete noBatch.replayableBatch;
    expect(prepareProjectIntentTreatmentHandoffDraft(sourceProject, noBatch, { kind: 'imported-plan' }).draft).toBeNull();
    const wrongSuffix = structuredClone(sourcePlan); wrongSuffix.replayableBatch!.recipe.steps[2] = { type: 'export', export: { fileSuffix: 'preview', format: 'png' } };
    expect(prepareProjectIntentTreatmentHandoffDraft(sourceProject, wrongSuffix, { kind: 'imported-plan' }).draft).toBeNull();
    const resizeOnly = structuredClone(sourcePlan); resizeOnly.replayableBatch!.recipe.steps = [{ type: 'resize-canvas', width: 800, height: 600 }, { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } }];
    expect(prepareProjectIntentTreatmentHandoffDraft(sourceProject, resizeOnly, { kind: 'imported-plan' }).draft).toBeNull();
  });

  it('captures a stateful origin exactly once and binds both origin fields to that snapshot', () => {
    const sourceProject = project();
    let kindReads = 0;
    const origin = new Proxy({ kind: 'generated-locally', requestedOutcome: 'private' }, {
      getOwnPropertyDescriptor(target, property) {
        if (property === 'kind') {
          kindReads += 1;
          return { enumerable: true, configurable: true, writable: true, value: kindReads === 1 ? 'generated-locally' : 'imported-plan' };
        }
        return Object.getOwnPropertyDescriptor(target, property);
      },
    });
    const prepared = prepareProjectIntentTreatmentHandoffDraft(sourceProject, plan(sourceProject), origin, '2026-07-28T12:00:00.000Z');
    expect(prepared.errors).toEqual([]);
    expect(prepared.draft).toMatchObject({ sourceOrigin: 'local-companion-unverified', binding: { origin: 'generated-locally' } });
    expect(kindReads).toBeGreaterThan(0);
  });

  it('never reads document index getters, rejects duplicate IDs and unknown source kinds, and accepts safe source kinds', () => {
    const sourceProject = project();
    const sourcePlan = plan(sourceProject);
    const getterDocuments: unknown[] = [sourceProject.documents[0]!, sourceProject.documents[1]!];
    let indexReads = 0;
    Object.defineProperty(getterDocuments, '0', { enumerable: true, configurable: true, get: () => { indexReads += 1; throw new Error('must not read'); } });
    expect(() => prepareProjectIntentTreatmentHandoffDraft({ ...sourceProject, documents: getterDocuments }, sourcePlan, { kind: 'imported-plan' })).not.toThrow();
    expect(indexReads).toBe(0);
    expect(prepareProjectIntentTreatmentHandoffDraft({ ...sourceProject, documents: getterDocuments }, sourcePlan, { kind: 'imported-plan' }).draft).toBeNull();

    const duplicate = { ...sourceProject, documents: [sourceProject.documents[0]!, { ...sourceProject.documents[1]!, id: 'first', revisionAtAdd: 99 }] };
    expect(prepareProjectIntentTreatmentHandoffDraft(duplicate, sourcePlan, { kind: 'imported-plan' }).draft).toBeNull();
    const duplicateArray = [sourceProject.documents[0]!, { ...sourceProject.documents[1]!, id: 'first', revisionAtAdd: 99 }];
    let lengthGets = 0;
    let lengthDescriptorReads = 0;
    const statefulLength = new Proxy(duplicateArray, {
      get(target, property, receiver) {
        if (property === 'length') {
          lengthGets += 1;
          // A stale implementation that reads length after validating it would
          // see a truncated target list and skip the duplicate witness.
          return lengthGets === 1 ? 1 : Reflect.get(target, property, receiver);
        }
        return Reflect.get(target, property, receiver);
      },
      getOwnPropertyDescriptor(target, property) {
        if (property === 'length') lengthDescriptorReads += 1;
        return Reflect.getOwnPropertyDescriptor(target, property);
      },
    });
    expect(prepareProjectIntentTreatmentHandoffDraft({ ...sourceProject, documents: statefulLength }, sourcePlan, { kind: 'imported-plan' }).draft).toBeNull();
    expect(lengthGets).toBe(0);
    expect(lengthDescriptorReads).toBe(1);
    const bogusKind = { ...sourceProject, documents: [{ ...sourceProject.documents[0]!, source: { kind: 'remote' } }, sourceProject.documents[1]!] };
    expect(prepareProjectIntentTreatmentHandoffDraft(bogusKind, sourcePlan, { kind: 'imported-plan' }).draft).toBeNull();

    const safeKinds = {
      ...sourceProject,
      documents: [
        { ...sourceProject.documents[0]!, source: { kind: 'handle', handle: {} as FileSystemFileHandle } },
        { ...sourceProject.documents[1]!, source: { kind: 'snapshot', tileDocumentId: 'second' } },
        { ...document('placeholder', 9), source: { kind: 'placeholder', reason: 'remote-pending' } },
      ],
    };
    expect(prepareProjectIntentTreatmentHandoffDraft(safeKinds, sourcePlan, { kind: 'imported-plan' }).errors).toEqual([]);
  });
});
