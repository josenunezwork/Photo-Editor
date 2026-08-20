import { describe, expect, it } from 'vitest';
import { runInNewContext } from 'node:vm';
import { createProjectIntentPlanV1, projectIntentToolClassification, type ProjectIntentPlanV1 } from '@/lib/automation/project/projectIntentPlan';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  PROJECT_INTENT_PLAN_COMPARISON_SUMMARY_MAX_BYTES,
  prepareProjectIntentPlanComparisonDraft,
  serializeProjectIntentPlanComparisonSummary,
  validateProjectIntentPlanReplacementDraft,
} from './projectIntentPlanComparisonModel';

function document(id: string, revisionAtAdd?: number): LibraryDocumentRef { return { id, title: `${id}.png`, width: 1, height: 1, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: `${id}-tile` }, addedAt: 1, revisionAtAdd }; }
function project(): LibraryProject { return { id: 'project', name: 'Private campaign', createdAt: 1, updatedAt: 7, documents: [document('a', 1), document('b', 2)] }; }
function plan(options: Partial<{ steps: NonNullable<ProjectIntentPlanV1['replayableBatch']>['recipe']['steps']; targets: { id: string; version: number | null }[]; representativeTargetId: string; oneOff: ProjectIntentPlanV1['oneOffActions']; gaps: ProjectIntentPlanV1['capabilityGaps'] }> = {}): ProjectIntentPlanV1 {
  return createProjectIntentPlanV1({ project: { id: 'project', version: 7 }, targets: options.targets ?? [{ id: 'a', version: 1 }, { id: 'b', version: 2 }], representativeTargetId: options.representativeTargetId ?? 'a', replayableBatch: { classification: projectIntentToolClassification('gimpshop.run_project_batch'), lookPresetSnapshots: [], recipe: { id: 'secret-recipe', name: 'Secret recipe', description: 'provider output private', loop: 'product-cleanup', tags: ['private'], steps: options.steps ?? [{ type: 'apply-photo-action', action: 'denoise' }] } }, oneOffActions: options.oneOff ?? [{ id: 'once-secret', toolName: 'gimpshop.apply_recipe', arguments: { recipeId: 'hidden' }, classification: projectIntentToolClassification('gimpshop.apply_recipe') }, { id: 'read-secret', toolName: 'gimpshop.get_status', arguments: {}, classification: projectIntentToolClassification('gimpshop.get_status') }], capabilityGaps: options.gaps ?? [{ id: 'gap-secret', capability: 'Private provider output' }] });
}
function input(current = plan(), candidate = plan()) { return { project: project(), current, currentOrigin: { kind: 'generated-locally', requestedOutcome: 'do not leak secret' }, candidate, candidateOrigin: { kind: 'imported-plan' } } as const; }

describe('project intent plan comparison model', () => {
  it('compares canonical plans locally without exposing private plan content', () => {
    const candidate = plan({ steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { fileSuffix: 'reviewed', format: 'jpeg', quality: 0.8 } }] });
    const prepared = prepareProjectIntentPlanComparisonDraft(input(plan(), candidate));
    expect(prepared.errors).toEqual([]); expect(prepared.draft?.overall).toBe('changed'); expect(prepared.draft?.replayable.stepChanges).toContainEqual({ change: 'added', label: 'Export Reviewed Output' });
    expect(prepared.draft).toMatchObject({ currentOrigin: 'Local Companion Proposal', candidateOrigin: 'Imported Plan' });
    const text = JSON.stringify(prepared.draft); for (const forbidden of ['secret-recipe', 'Secret recipe', 'provider output', 'once-secret', 'gap-secret', 'requestedOutcome', 'arguments', 'approval', 'canary', 'job', 'black', 'white', '80%', 'generated locally']) expect(text.toLowerCase()).not.toContain(forbidden);
    expect(Object.isFrozen(prepared.draft)).toBe(true); expect(Object.isFrozen(prepared.draft?.replayable.stepChanges)).toBe(true);
  });

  it('serializes a deterministic, opaque comparison summary for a current changed bound draft', () => {
    const current = plan(); const candidate = plan({ steps: [{ type: 'apply-photo-action', action: 'dehaze' }] }); const live = input(current, candidate);
    const draft = prepareProjectIntentPlanComparisonDraft(live).draft!;
    const summary = serializeProjectIntentPlanComparisonSummary(draft, live);
    expect(summary).toBe([
      '# GIMPshop Web Plan Comparison',
      '',
      'Current source: Local Companion Proposal.',
      'Candidate source: Imported Plan.',
      'Overall: changed.',
      '',
      '## Targets',
      '',
      '- Current 2; candidate 2; added 0; removed 0; changed 0; order changed no; representative changed no.',
      '',
      '## Replayable Batch',
      '',
      '- Presence: changed. Current steps: 1. Candidate steps: 1. Snapshots changed: no.',
      '1. same-position-details-changed: Apply Photo Action: Dehaze.',
      '',
      '## Other Comparison Signals',
      '',
      '- Metadata changed: no.',
      '- Private review references changed: no.',
      '- One-time proposals: current 1; candidate 1; added 0; removed 0; order changed no; changed no.',
      '- Planning-only proposals: current 1; candidate 1; added 0; removed 0; order changed no; changed no.',
      '- Capability gaps: current 1; candidate 1; added 0; removed 0; order changed no; changed no.',
      '',
      'Local descriptive comparison only. No approval, provider, canary, Jobs, or execution authority is conveyed.',
      '',
    ].join('\n'));
    expect(serializeProjectIntentPlanComparisonSummary(draft, live)).toBe(summary);
    expect(new TextEncoder().encode(summary!).byteLength).toBeLessThanOrEqual(PROJECT_INTENT_PLAN_COMPARISON_SUMMARY_MAX_BYTES);
    for (const privateValue of ['do not leak secret', 'secret-recipe', 'Secret recipe', 'provider output private', 'once-secret', 'hidden', 'gap-secret', 'Private provider output', current.planFingerprint, candidate.planFingerprint]) expect(summary).not.toContain(privateValue);
  });

  it('exports identical bound drafts but rejects copied, forged, stale, and hostile comparison inputs', () => {
    const identical = input(); const sameDraft = prepareProjectIntentPlanComparisonDraft(identical).draft!;
    expect(serializeProjectIntentPlanComparisonSummary(sameDraft, identical)).toContain('Overall: identical.');
    expect(validateProjectIntentPlanReplacementDraft(sameDraft, identical).candidate).toBeNull();
    const changed = plan({ steps: [{ type: 'apply-photo-action', action: 'dehaze' }] }); const live = input(plan(), changed); const draft = prepareProjectIntentPlanComparisonDraft(live).draft!;
    expect(serializeProjectIntentPlanComparisonSummary({ ...draft }, live)).toBeNull();
    expect(serializeProjectIntentPlanComparisonSummary(draft, { ...live, current: changed })).toBeNull();
    expect(serializeProjectIntentPlanComparisonSummary(draft, { ...live, candidate: plan() })).toBeNull();
    expect(serializeProjectIntentPlanComparisonSummary(draft, { ...live, currentOrigin: { kind: 'generated-locally', requestedOutcome: 'forged' } })).toBeNull();
    expect(serializeProjectIntentPlanComparisonSummary(draft, { ...live, candidateOrigin: { kind: 'generated-locally', requestedOutcome: 'forged' } })).toBeNull();
    expect(serializeProjectIntentPlanComparisonSummary(draft, { ...live, project: { ...project(), updatedAt: 8 } })).toBeNull();
    let reads = 0; const hostile = { ...live, candidate: Object.defineProperty({}, 'targets', { enumerable: true, get() { reads += 1; throw new Error('no read'); } }) };
    expect(serializeProjectIntentPlanComparisonSummary(draft, hostile)).toBeNull(); expect(reads).toBe(0);
  });

  it('distinguishes details and LCS reorder without raw step data', () => {
    const current = plan({ steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'apply-photo-action', action: 'dehaze' }] });
    const reordered = plan({ steps: [{ type: 'apply-photo-action', action: 'dehaze' }, { type: 'apply-photo-action', action: 'denoise' }] });
    expect(prepareProjectIntentPlanComparisonDraft(input(current, reordered)).draft?.replayable.stepChanges.map((item) => item.change)).toContain('reordered');
    const detail = plan({ steps: [{ type: 'export', export: { fileSuffix: 'reviewed', format: 'jpeg', quality: 0.6 } }] });
    const changed = plan({ steps: [{ type: 'export', export: { fileSuffix: 'reviewed', format: 'jpeg', quality: 0.9 } }] });
    expect(prepareProjectIntentPlanComparisonDraft(input(detail, changed)).draft?.replayable.stepChanges.map((item) => item.change)).toContain('same-position-details-changed');
  });

  it('counts target and all proposal lanes while origin-only differences remain identical and cannot replace', () => {
    const current = plan(); const candidate = plan({ targets: [{ id: 'b', version: 2 }], representativeTargetId: 'b' });
    const prepared = prepareProjectIntentPlanComparisonDraft(input(current, candidate));
    expect(prepared.draft?.targets.removedCount).toBe(1); expect(prepared.draft?.oneTime.currentCount).toBe(1); expect(prepared.draft?.planningOnly.currentCount).toBe(1); expect(prepared.draft?.capabilityGaps.currentCount).toBe(1);
    const same = prepareProjectIntentPlanComparisonDraft(input());
    expect(same.draft?.overall).toBe('identical'); expect(validateProjectIntentPlanReplacementDraft(same.draft, input()).candidate).toBeNull();
  });

  it('fails closed for forged, stale, accessor, sparse, symbol, mutated, and project-drift candidates', () => {
    const prepared = prepareProjectIntentPlanComparisonDraft(input());
    expect(validateProjectIntentPlanReplacementDraft({ ...prepared.draft }, input()).errors).not.toEqual([]);
    const accessor = { ...input(), project: { ...project(), get id() { throw new Error('no'); } } }; expect(prepareProjectIntentPlanComparisonDraft(accessor).draft).toBeNull();
    // Index 1 stays a genuine hole, never a dense `undefined`: the model rejects an array
    // whose element own-properties are missing, and `undefined` would not reproduce that.
    const sparse = plan() as unknown as { targets: unknown[] }; sparse.targets = Object.assign(new Array<unknown>(3), { 0: sparse.targets[0], 2: sparse.targets[1] }); expect(prepareProjectIntentPlanComparisonDraft(input(plan(), sparse as unknown as ProjectIntentPlanV1)).draft).toBeNull();
    const symbolic = plan() as ProjectIntentPlanV1 & { [key: symbol]: string }; symbolic[Symbol('x')] = 'x'; expect(prepareProjectIntentPlanComparisonDraft(input(plan(), symbolic)).draft).toBeNull();
    expect(prepareProjectIntentPlanComparisonDraft({ ...input(), project: { ...project(), updatedAt: 8 } }).draft).toBeNull();
    const changed = plan({ steps: [{ type: 'apply-photo-action', action: 'dehaze' }] }); const live = input(plan(), changed); const good = prepareProjectIntentPlanComparisonDraft(live).draft!; expect(validateProjectIntentPlanReplacementDraft(good, { ...live, current: changed }).candidate).toBeNull();
  });

  it('keeps exact private witnesses while never invoking an untrusted plan getter', () => {
    const changed = plan({ steps: [{ type: 'apply-photo-action', action: 'dehaze' }] });
    const live = input(plan(), changed); const draft = prepareProjectIntentPlanComparisonDraft(live).draft!;
    expect(validateProjectIntentPlanReplacementDraft(draft, live).candidate).not.toBeNull();
    const sourceChanged = structuredClone(live.project); sourceChanged.documents[1]!.source = { kind: 'handle', handle: {} as FileSystemFileHandle };
    expect(validateProjectIntentPlanReplacementDraft(draft, { ...live, project: sourceChanged }).candidate).toBeNull();
    const inserted = structuredClone(live.project); inserted.documents.push(document('later', 3));
    expect(validateProjectIntentPlanReplacementDraft(draft, { ...live, project: inserted }).candidate).toBeNull();
    expect(validateProjectIntentPlanReplacementDraft(draft, { ...live, currentOrigin: { kind: 'generated-locally', requestedOutcome: 'changed privately' } }).candidate).toBeNull();
    let gets = 0; const proxied = new Proxy(changed, { get(target, property, receiver) { gets += 1; return Reflect.get(target, property, receiver); } });
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, candidate: proxied }).draft).toBeNull(); expect(gets).toBe(0);
    let accessorGets = 0; const accessorPlan = { ...changed, get targets() { accessorGets += 1; return changed.targets; } };
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, candidate: accessorPlan }).draft).toBeNull(); expect(accessorGets).toBe(0);
  });

  it('uses semantic lane signatures and mutually exclusive deterministic step changes', () => {
    const base = plan(); const idOnly = structuredClone(base); idOnly.oneOffActions[0]!.id = 'another-id'; idOnly.capabilityGaps[0]!.id = 'another-gap';
    const reparsed = createProjectIntentPlanV1({ project: idOnly.project, targets: idOnly.targets, representativeTargetId: idOnly.representativeTargetId, replayableBatch: idOnly.replayableBatch!, oneOffActions: idOnly.oneOffActions, capabilityGaps: idOnly.capabilityGaps });
    const idInput = input(base, reparsed); const idDraft = prepareProjectIntentPlanComparisonDraft(idInput).draft!; expect(idDraft.overall).toBe('changed'); expect(idDraft.oneTime.changed).toBe(false); expect(idDraft.capabilityGaps.changed).toBe(false); expect(idDraft.reviewReferencesChanged).toBe(true); expect(JSON.stringify(idDraft)).not.toContain('another-id'); expect(validateProjectIntentPlanReplacementDraft(idDraft, idInput).candidate).not.toBeNull();
    const reordered = plan({ steps: [{ type: 'apply-photo-action', action: 'dehaze' }, { type: 'apply-photo-action', action: 'denoise' }] });
    const normal = plan({ steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'apply-photo-action', action: 'dehaze' }] });
    const changes = prepareProjectIntentPlanComparisonDraft(input(normal, reordered)).draft!.replayable.stepChanges; expect(changes.every((change) => change.change === 'reordered')).toBe(true);
    const inserted = plan({ steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'fit-to-window' }, { type: 'apply-photo-action', action: 'dehaze' }] });
    expect(prepareProjectIntentPlanComparisonDraft(input(normal, inserted)).draft!.replayable.stepChanges.map((change) => change.change)).toEqual(['added']);
    const duplicate = plan({ steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'apply-photo-action', action: 'denoise' }] });
    expect(prepareProjectIntentPlanComparisonDraft(input(duplicate, duplicate)).draft!.replayable.stepChanges).toEqual([]);
  });

  it('preserves JSON null and code-unit-stable Unicode object key semantics', () => {
    const nullableProject = { ...project(), documents: [document('a'), document('b', 2)] };
    const nullableActions = [{ id: 'nullable', toolName: 'gimpshop.apply_recipe', arguments: { nullable: null }, classification: projectIntentToolClassification('gimpshop.apply_recipe') }];
    const nullable = plan({ targets: [{ id: 'a', version: null }], oneOff: nullableActions });
    const nullableInput = { ...input(nullable, nullable), project: nullableProject };
    const nullableDraft = prepareProjectIntentPlanComparisonDraft(nullableInput).draft!;
    expect(nullableDraft).not.toBeNull(); expect(validateProjectIntentPlanReplacementDraft(nullableDraft, nullableInput).candidate).toBeNull();
    const composed = '\u00e9'; const decomposed = 'e\u0301';
    const left = plan({ oneOff: [{ id: 'first', toolName: 'gimpshop.apply_recipe', arguments: { [composed]: 'a', [decomposed]: 'b' }, classification: projectIntentToolClassification('gimpshop.apply_recipe') }] });
    const right = plan({ oneOff: [{ id: 'second', toolName: 'gimpshop.apply_recipe', arguments: { [decomposed]: 'b', [composed]: 'a' }, classification: projectIntentToolClassification('gimpshop.apply_recipe') }] });
    const unicodeDraft = prepareProjectIntentPlanComparisonDraft(input(left, right)).draft!;
    expect(unicodeDraft.oneTime.changed).toBe(false); expect(unicodeDraft.oneTime.addedCount).toBe(0); expect(unicodeDraft.oneTime.removedCount).toBe(0);
  });

  it('rejects project and origin proxies without invoking get traps', () => {
    const changed = plan({ steps: [{ type: 'apply-photo-action', action: 'dehaze' }] }); const live = input(plan(), changed);
    let projectGets = 0; const projectProxy = new Proxy(live.project, { get(target, property, receiver) { projectGets += 1; return Reflect.get(target, property, receiver); } });
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: projectProxy }).draft).toBeNull(); expect(projectGets).toBe(0);
    let originGets = 0; const originProxy = new Proxy(live.currentOrigin, { get(target, property, receiver) { originGets += 1; return Reflect.get(target, property, receiver); } });
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, currentOrigin: originProxy }).draft).toBeNull(); expect(originGets).toBe(0);
  });

  it('checks every project descriptor before cloning while accepting opaque handle leaves', () => {
    const live = input();
    let getterCalls = 0;
    for (const mutate of [
      (candidate: LibraryProject) => Object.defineProperty(candidate, 'name', { enumerable: true, get() { getterCalls += 1; throw new Error('name getter'); } }),
      (candidate: LibraryProject) => Object.defineProperty(candidate.documents[0]!, 'title', { enumerable: true, get() { getterCalls += 1; throw new Error('title getter'); } }),
      (candidate: LibraryProject) => Object.defineProperty(candidate.documents[0]!, 'thumbnail', { enumerable: true, get() { getterCalls += 1; throw new Error('thumbnail getter'); } }),
      (candidate: LibraryProject) => Object.defineProperty(candidate.documents[0]!.source, 'handle', { enumerable: true, get() { getterCalls += 1; throw new Error('handle getter'); } }),
    ]) {
      const candidate = structuredClone(live.project) as LibraryProject;
      mutate(candidate); expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: candidate }).draft).toBeNull();
    }
    expect(getterCalls).toBe(0);
    class StandInHandle { readonly marker = 'opaque'; }
    const withHandle = structuredClone(live.project) as LibraryProject;
    withHandle.documents[0]!.source = { kind: 'handle', handle: new StandInHandle() as unknown as FileSystemFileHandle };
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: withHandle }).draft).not.toBeNull();
    const oversized = structuredClone(live.project) as LibraryProject; oversized.notes = 'x'.repeat(4 * 1024 * 1024 + 1);
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: oversized }).draft).toBeNull();
  });

  it('limits opaque handles to genuine handle sources and rejects unsafe source extras', () => {
    const live = input(); let calls = 0;
    const snapshotExtra = structuredClone(live.project) as LibraryProject;
    Object.defineProperty(snapshotExtra.documents[0]!.source, 'handle', { enumerable: true, get() { calls += 1; throw new Error('unsafe extra'); } });
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: snapshotExtra }).draft).toBeNull(); expect(calls).toBe(0);
    const binaryHandle = structuredClone(live.project) as LibraryProject;
    binaryHandle.documents[0]!.source = { kind: 'handle', handle: { bytes: new ArrayBuffer(32 * 1024 * 1024) } as unknown as FileSystemFileHandle };
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: binaryHandle }).draft).toBeNull();
    const hugeKey = structuredClone(live.project) as LibraryProject;
    Object.defineProperty(hugeKey, 'k'.repeat(4 * 1024 * 1024 + 1), { enumerable: true, value: 'x' });
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: hugeKey }).draft).toBeNull();
    const sharedHandle = {} as FileSystemFileHandle;
    const shared = structuredClone(live.project) as LibraryProject;
    shared.documents[0]!.source = { kind: 'handle', handle: sharedHandle };
    shared.documents[1]!.source = { kind: 'handle', handle: sharedHandle };
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: shared }).draft).not.toBeNull();
  });

  it('rejects direct opaque structured-clone containers before hidden internals are read', () => {
    const live = input();
    const directBuffer = structuredClone(live.project) as LibraryProject;
    directBuffer.documents[0]!.source = { kind: 'handle', handle: new ArrayBuffer(32 * 1024 * 1024) as unknown as FileSystemFileHandle };
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: directBuffer }).draft).toBeNull();
    const largeMap = structuredClone(live.project) as LibraryProject;
    largeMap.documents[0]!.source = { kind: 'handle', handle: new Map(Array.from({ length: 100_000 }, (_, index) => [index, index])) as unknown as FileSystemFileHandle };
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: largeMap }).draft).toBeNull();
    let calls = 0; const getterMap = new Map([[{ get nested() { calls += 1; throw new Error('hidden getter'); } }, 'value']]);
    const nestedGetter = structuredClone(live.project) as LibraryProject;
    nestedGetter.documents[0]!.source = { kind: 'handle', handle: getterMap as unknown as FileSystemFileHandle };
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: nestedGetter }).draft).toBeNull(); expect(calls).toBe(0);
  });

  it('rejects cross-realm opaque containers without reading hidden getters', () => {
    const live = input();
    const foreignBuffer = runInNewContext('new ArrayBuffer(32 * 1024 * 1024)') as ArrayBuffer;
    const bufferProject = structuredClone(live.project) as LibraryProject;
    bufferProject.documents[0]!.source = { kind: 'handle', handle: foreignBuffer as unknown as FileSystemFileHandle };
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: bufferProject }).draft).toBeNull();
    const context = { calls: 0 };
    const foreignMap = runInNewContext("new Map([[{ get nested() { calls += 1; throw new Error('getter'); } }, 'value']])", context) as Map<unknown, unknown>;
    const mapProject = structuredClone(live.project) as LibraryProject;
    mapProject.documents[0]!.source = { kind: 'handle', handle: foreignMap as unknown as FileSystemFileHandle };
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: mapProject }).draft).toBeNull(); expect(context.calls).toBe(0);
  });

  it('rejects same- and cross-realm Blobs plus opaque handle proxies without property reads', () => {
    const live = input();
    const sameRealm = structuredClone(live.project) as LibraryProject;
    sameRealm.documents[0]!.source = { kind: 'handle', handle: new Blob([new Uint8Array(1024 * 1024)]) as unknown as FileSystemFileHandle };
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: sameRealm }).draft).toBeNull();
    const foreignBlob = runInNewContext('new Blob([new Uint8Array(1024 * 1024)])', { Blob, Uint8Array }) as Blob;
    const crossRealm = structuredClone(live.project) as LibraryProject;
    crossRealm.documents[0]!.source = { kind: 'handle', handle: foreignBlob as unknown as FileSystemFileHandle };
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: crossRealm }).draft).toBeNull();
    let gets = 0; const handleProxy = new Proxy({ marker: 'opaque' }, { get(target, property, receiver) { gets += 1; return Reflect.get(target, property, receiver); } });
    const proxied = structuredClone(live.project) as LibraryProject;
    proxied.documents[0]!.source = { kind: 'handle', handle: handleProxy as unknown as FileSystemFileHandle };
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: proxied }).draft).toBeNull(); expect(gets).toBe(0);
    let nestedGets = 0; const nested = { get secret() { nestedGets += 1; throw new Error('nested getter'); } };
    const plainGetter = structuredClone(live.project) as LibraryProject;
    plainGetter.documents[0]!.source = { kind: 'handle', handle: { nested } as unknown as FileSystemFileHandle };
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: plainGetter }).draft).toBeNull(); expect(nestedGets).toBe(0);
    const oversizedPlain = structuredClone(live.project) as LibraryProject;
    oversizedPlain.documents[0]!.source = { kind: 'handle', handle: { payload: 'x'.repeat(4 * 1024 * 1024 + 1) } as unknown as FileSystemFileHandle };
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: oversizedPlain }).draft).toBeNull();
    const loop: Record<string, unknown> = {}; loop.self = loop;
    const cyclicPlain = structuredClone(live.project) as LibraryProject;
    cyclicPlain.documents[0]!.source = { kind: 'handle', handle: loop as unknown as FileSystemFileHandle };
    expect(prepareProjectIntentPlanComparisonDraft({ ...live, project: cyclicPlain }).draft).toBeNull();
  });

  it('binds action-relevant document/source identity while allowing display metadata drift', () => {
    const changed = plan({ steps: [{ type: 'apply-photo-action', action: 'dehaze' }] }); const live = input(plan(), changed); const draft = prepareProjectIntentPlanComparisonDraft(live).draft!;
    expect(validateProjectIntentPlanReplacementDraft(draft, live).candidate).not.toBeNull();
    const mutateAndReject = (mutate: (candidate: LibraryProject) => void) => { const candidate = structuredClone(live.project) as LibraryProject; mutate(candidate); expect(validateProjectIntentPlanReplacementDraft(draft, { ...live, project: candidate }).candidate).toBeNull(); };
    mutateAndReject((candidate) => { (candidate.documents[0]!.source as { tileDocumentId: string }).tileDocumentId = 'different-tile'; });
    mutateAndReject((candidate) => { (candidate.documents[0]!.source as { fidelity?: string }).fidelity = 'editable'; });
    mutateAndReject((candidate) => { candidate.documents[0]!.width += 1; });
    mutateAndReject((candidate) => { candidate.documents[0]!.height += 1; });
    mutateAndReject((candidate) => { candidate.documents[0]!.layerCount += 1; });
    const handleOne = {} as FileSystemFileHandle; const handleTwo = {} as FileSystemFileHandle;
    const handleProject = structuredClone(live.project) as LibraryProject; handleProject.documents[0]!.source = { kind: 'handle', handle: handleOne };
    const handleDraft = prepareProjectIntentPlanComparisonDraft({ ...live, project: handleProject }).draft!;
    const changedHandleProject = { ...handleProject, documents: [...handleProject.documents] }; changedHandleProject.documents[0] = { ...changedHandleProject.documents[0]!, source: { kind: 'handle', handle: handleTwo } };
    expect(validateProjectIntentPlanReplacementDraft(handleDraft, { ...live, project: changedHandleProject }).candidate).toBeNull();
    const displayOnly = structuredClone(live.project) as LibraryProject; displayOnly.name = 'Renamed'; displayOnly.notes = 'Display-only note'; displayOnly.documents[0]!.title = 'Renamed.png'; displayOnly.documents[0]!.thumbnail = 'data:image/png;base64,AA==';
    expect(validateProjectIntentPlanReplacementDraft(draft, { ...live, project: displayOnly }).candidate).not.toBeNull();
  });

  it('returns the exact frozen bound candidate origin only after current replacement validation', () => {
    const current = plan(); const candidate = plan({ steps: [{ type: 'apply-photo-action', action: 'dehaze' }] });
    const generated = { ...input(current, candidate), candidateOrigin: { kind: 'generated-locally' as const, requestedOutcome: 'Keep this exact local outcome.' } };
    const draft = prepareProjectIntentPlanComparisonDraft(generated).draft!;
    const result = validateProjectIntentPlanReplacementDraft(draft, generated);
    expect(result.origin).toEqual({ kind: 'generated-locally', requestedOutcome: 'Keep this exact local outcome.' }); expect(Object.isFrozen(result.origin)).toBe(true);
    expect(validateProjectIntentPlanReplacementDraft({ ...draft }, generated).origin).toBeNull();
    expect(validateProjectIntentPlanReplacementDraft(draft, { ...generated, candidateOrigin: { kind: 'generated-locally', requestedOutcome: 'forged' } }).origin).toBeNull();
    expect(validateProjectIntentPlanReplacementDraft(draft, { ...generated, current: candidate }).origin).toBeNull();
    const imported = input(current, candidate); const importedDraft = prepareProjectIntentPlanComparisonDraft(imported).draft!;
    expect(validateProjectIntentPlanReplacementDraft(importedDraft, imported).origin).toEqual({ kind: 'imported-plan' });
  });

  it('handles bounded maximum target and lane shapes without mutating original plans', () => {
    const documents = Array.from({ length: 1000 }, (_, index) => document(`d${index}`, index));
    const hugeProject = { ...project(), documents };
    const huge = createProjectIntentPlanV1({ project: { id: 'project', version: 7 }, targets: documents.map((entry) => ({ id: entry.id, version: entry.revisionAtAdd! })), representativeTargetId: 'd0', replayableBatch: { classification: projectIntentToolClassification('gimpshop.run_project_batch'), lookPresetSnapshots: [], recipe: { id: 'x', name: 'x', description: 'x', loop: 'product-cleanup', tags: Array.from({ length: 16 }, (_, index) => `t${index}`), steps: Array.from({ length: 64 }, () => ({ type: 'apply-photo-action' as const, action: 'denoise' as const })) } }, oneOffActions: Array.from({ length: 16 }, (_, index) => ({ id: `a${index}`, toolName: 'gimpshop.apply_recipe', arguments: {}, classification: projectIntentToolClassification('gimpshop.apply_recipe') })), capabilityGaps: Array.from({ length: 16 }, (_, index) => ({ id: `g${index}`, capability: `gap ${index}` })) });
    const original = JSON.stringify(huge); const hugeInput = { ...input(huge, huge), project: hugeProject }; const prepared = prepareProjectIntentPlanComparisonDraft(hugeInput); expect(prepared.draft?.targets.currentCount).toBe(1000); expect(JSON.stringify(huge)).toBe(original);
    const summary = serializeProjectIntentPlanComparisonSummary(prepared.draft, hugeInput);
    expect(summary).not.toBeNull(); expect(new TextEncoder().encode(summary!).byteLength).toBeLessThanOrEqual(PROJECT_INTENT_PLAN_COMPARISON_SUMMARY_MAX_BYTES);
  });
});
