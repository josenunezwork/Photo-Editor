import { describe, expect, it } from 'vitest';

import { createAiTreatmentPlanArtifact } from '@/lib/automation/project/aiTreatmentPlan';
import { compareAiTreatmentPlanSnapshots, createAiTreatmentPlanComparisonSession, isAiTreatmentPlanComparisonResult, prepareAiTreatmentPlanComparisonSnapshot, type AiTreatmentPlanComparisonContext } from './aiTreatmentPlanChanges';

const project = (sources: Array<'handle' | 'snapshot'> = ['handle']) => ({ id: 'project-a', updatedAt: 4, documents: sources.map((kind, index) => ({ id: `doc-${index + 1}`, revisionAtAdd: 2, width: 100, height: 100, source: { kind } })) });
const context = (kind: 'imported' | 'local-companion' = 'local-companion', prompt: 'goal' | 'example' = 'goal', effort: 'fast' | 'detailed' = 'fast') => ({ project: project(['handle', 'snapshot']), origin: kind === 'imported' ? { plan: 'imported' as const, prompt: 'unknown' as const, effort: 'unknown' as const } : { plan: kind, prompt, effort } });
const plan = (steps: unknown[], extra: Record<string, unknown> = {}) => createAiTreatmentPlanArtifact({
  goal: 'restore photo', modelLabel: 'private model', providerLabel: 'private provider', projectId: 'project-a', projectUpdatedAt: 4,
  recipeSnapshot: { id: 'secret-recipe', name: 'Secret name', description: 'Secret description', loop: 'product-cleanup', tags: ['private'], steps: steps as never[] },
  selectedProjectRefIds: ['doc-1'], toolCallSummaries: [{ command: 'run-recipe-json', stepCount: steps.length, tool: 'private.tool' }], ...extra,
});
const base = () => [{ type: 'resize-canvas', width: 100, height: 100 }, { type: 'apply-photo-action', action: 'denoise' }, { type: 'apply-photo-action', action: 'dehaze' }, { type: 'export', export: { format: 'png', fileSuffix: 'ai-treatment' } }];
const typedImportedContext = { project: project(['handle']), origin: { plan: 'imported', prompt: 'unknown', effort: 'unknown' }, representativeTargetId: 'doc-1' } satisfies AiTreatmentPlanComparisonContext;
const typedLocalContext = { project: project(['handle']), origin: { plan: 'local-companion', prompt: 'goal', effort: 'fast' } } satisfies AiTreatmentPlanComparisonContext;

describe('AI treatment comparison', () => {
  it('exports a tagged context contract matching the runtime boundary', () => {
    expect(typedImportedContext.origin).toEqual({ plan: 'imported', prompt: 'unknown', effort: 'unknown' });
    expect(typedLocalContext.origin).toEqual({ plan: 'local-companion', prompt: 'goal', effort: 'fast' });
  });
  it('classifies unchanged, reordered, replacement, addition, and removal without recipe details', () => {
    const session = createAiTreatmentPlanComparisonSession();
    const snap = (steps: unknown[]) => prepareAiTreatmentPlanComparisonSnapshot(session, plan(steps), context()).snapshot!;
    const unchanged = compareAiTreatmentPlanSnapshots(snap(base()), snap(base())).comparison!;
    expect(unchanged.overall).toBe('unchanged');
    const reordered = compareAiTreatmentPlanSnapshots(snap(base()), snap([{ type: 'resize-canvas', width: 100, height: 100 }, { type: 'apply-photo-action', action: 'dehaze' }, { type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { format: 'png', fileSuffix: 'ai-treatment' } }])).comparison!;
    expect(reordered.changes.map((x) => x.change)).toContain('reordered');
    const replaced = compareAiTreatmentPlanSnapshots(snap(base()), snap([{ type: 'resize-canvas', width: 200, height: 100 }, ...base().slice(1)])).comparison!;
    expect(replaced.changes.map((x) => x.change)).toContain('replaced');
    const added = compareAiTreatmentPlanSnapshots(snap(base()), snap([{ type: 'resize-canvas', width: 100, height: 100 }, { type: 'apply-photo-action', action: 'equalize' }, ...base().slice(1)])).comparison!;
    expect(added.changes.map((x) => x.change)).toContain('added');
    const removed = compareAiTreatmentPlanSnapshots(snap([{ type: 'resize-canvas', width: 100, height: 100 }, { type: 'apply-photo-action', action: 'equalize' }, ...base().slice(1)]), snap(base())).comparison!;
    expect(removed.changes.map((x) => x.change)).toContain('removed');
  });

  it('does not expose plan secrets and freezes opaque handles', () => {
    const session = createAiTreatmentPlanComparisonSession();
    const before = plan(base()); const original = JSON.stringify(before);
    const a = prepareAiTreatmentPlanComparisonSnapshot(session, before, context()).snapshot!;
    const b = prepareAiTreatmentPlanComparisonSnapshot(session, plan(base()), context('imported', 'example', 'detailed')).snapshot!;
    const result = compareAiTreatmentPlanSnapshots(a, b).comparison!;
    const publicText = JSON.stringify({ session, a, result }) + Object.keys(a).join(',') + Object.keys(result).join(',');
    for (const forbidden of ['restore photo', 'private model', 'private provider', 'project-a', 'doc-1', 'secret-recipe', 'Secret name', 'private.tool']) expect(publicText).not.toContain(forbidden);
    expect(Object.isFrozen(a)).toBe(true); expect(Object.isFrozen(result)).toBe(true); expect(result.origin).toEqual({ planChanged: true, promptChanged: 'unknown', effortChanged: 'unknown' });
    expect(a).toEqual({ kind: 'ai-treatment-plan-comparison-snapshot' });
    expect(JSON.stringify(before)).toBe(original);
  });

  it('fails closed for hostile input without echoing it', () => {
    const session = createAiTreatmentPlanComparisonSession();
    const hostile = Object.create(null) as { goal: string }; hostile.goal = 'Bearer dangerous value';
    const prepared = prepareAiTreatmentPlanComparisonSnapshot(session, hostile, context());
    expect(prepared).toEqual({ snapshot: null, errors: ['AI treatment plan comparison is unavailable.'] });
    expect(JSON.stringify(prepared)).not.toContain('dangerous');
  });

  it('requires one session domain and an exact current project witness', () => {
    const first = createAiTreatmentPlanComparisonSession(); const second = createAiTreatmentPlanComparisonSession();
    const artifact = plan(base());
    const a = prepareAiTreatmentPlanComparisonSnapshot(first, artifact, context()).snapshot!;
    const b = prepareAiTreatmentPlanComparisonSnapshot(second, artifact, context()).snapshot!;
    expect(compareAiTreatmentPlanSnapshots(a, b)).toEqual({ comparison: null, errors: ['AI treatment plan comparison is unavailable.'] });
    const changedProject = { ...context(), project: { ...project(['handle']), updatedAt: 5 } };
    expect(prepareAiTreatmentPlanComparisonSnapshot(first, artifact, changedProject)).toEqual({ snapshot: null, errors: ['AI treatment plan comparison is unavailable.'] });
    const valid = compareAiTreatmentPlanSnapshots(a, prepareAiTreatmentPlanComparisonSnapshot(first, artifact, context()).snapshot!).comparison!;
    expect(isAiTreatmentPlanComparisonResult(valid)).toBe(true);
    expect(isAiTreatmentPlanComparisonResult({ ...valid })).toBe(false);
  });

  it('uses selected sources only and rejects reversed selected project order', () => {
    const session = createAiTreatmentPlanComparisonSession();
    const good = prepareAiTreatmentPlanComparisonSnapshot(session, plan(base()), context()).snapshot!;
    const next = prepareAiTreatmentPlanComparisonSnapshot(session, plan(base(), { selectedProjectRefIds: ['doc-1', 'doc-2'] }), context()).snapshot!;
    const compared = compareAiTreatmentPlanSnapshots(good, next).comparison!;
    expect(compared.sources).toEqual({ previousHandles: 1, previousSnapshots: 0, currentHandles: 1, currentSnapshots: 1 });
    expect(prepareAiTreatmentPlanComparisonSnapshot(session, plan(base(), { selectedProjectRefIds: ['doc-2', 'doc-1'] }), context()).snapshot).toBeNull();
  });

  it('keeps imported prompt and effort unknown, binds a representative privately, and rejects oversized fields early', () => {
    const session = createAiTreatmentPlanComparisonSession(); const artifact = plan(base());
    const imported = { project: project(['handle', 'snapshot']), origin: { plan: 'imported' as const, prompt: 'unknown' as const, effort: 'unknown' as const }, representativeTargetId: 'doc-1' };
    const local = { ...context(), representativeTargetId: 'doc-1' };
    const a = prepareAiTreatmentPlanComparisonSnapshot(session, artifact, imported).snapshot!;
    const b = prepareAiTreatmentPlanComparisonSnapshot(session, artifact, local).snapshot!;
    expect(compareAiTreatmentPlanSnapshots(a, b).comparison!.origin).toEqual({ planChanged: true, promptChanged: 'unknown', effortChanged: 'unknown' });
    expect(compareAiTreatmentPlanSnapshots(a, b).comparison!.targets.representativeChanged).toBe(false);
    expect(prepareAiTreatmentPlanComparisonSnapshot(session, artifact, { ...local, representativeTargetId: 'not-selected' }).snapshot).toBeNull();
    const huge = 'x'.repeat(2 * 1024 * 1024);
    expect(prepareAiTreatmentPlanComparisonSnapshot(session, { huge }, local)).toEqual({ snapshot: null, errors: ['AI treatment plan comparison is unavailable.'] });
    const hugeKey = { [huge]: 'x' };
    expect(prepareAiTreatmentPlanComparisonSnapshot(session, hugeKey, local)).toEqual({ snapshot: null, errors: ['AI treatment plan comparison is unavailable.'] });
  });

  it('requires exact data-only context and origin tags without invoking accessors', () => {
    const session = createAiTreatmentPlanComparisonSession(); const artifact = plan(base()); const good = context();
    const invalid = (value: unknown) => expect(prepareAiTreatmentPlanComparisonSnapshot(session, artifact, value)).toEqual({ snapshot: null, errors: ['AI treatment plan comparison is unavailable.'] });
    invalid({ ...good, extra: true }); invalid({ ...good, origin: { ...good.origin, extra: true } });
    const symbol = Symbol('hidden'); invalid({ ...good, [symbol]: true });
    const accessor = { ...good }; Object.defineProperty(accessor, 'representativeTargetId', { enumerable: true, get: () => { throw new Error('must not run'); } }); invalid(accessor);
    const nonEnumerable = { ...good }; Object.defineProperty(nonEnumerable, 'project', { enumerable: false, value: good.project, configurable: true, writable: true }); invalid(nonEnumerable);
    invalid({ ...good, representativeTargetId: undefined });
  });
});
