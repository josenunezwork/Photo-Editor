import { describe, expect, it } from 'vitest';
import { buildAdaptiveSubmissionFromCanary, consumeAdaptiveBatchApproval, consumeAdaptiveCanaryApproval, inspectAdaptiveCanary, runAdaptiveCanary } from './adaptiveCanary';
import type { AutomationRuntime } from '@/lib/automation/recipe/runtime';
import type { LibraryProject } from '@/lib/library/types';
import type { AutomationTransientDocumentLease } from '@/lib/automation/agent/canvasPort';

const envelope = { version: 'adaptive-goal-envelope-v1' as const, profileId: 'project-l' as const, goalDigest: 'a'.repeat(64), operations: [{ operation: 'set-layer-opacity' as const, parameterBounds: [{ key: 'opacityBps', min: 1, max: 9000, unit: 'basis-points' as const }] }], requiredPostconditions: [{ metric: 'opacity-basis-points' as const, comparator: 'gte' as const, value: 1, tolerance: 0 }], measurement: { scope: 'active-layer' as const, metrics: ['opacity-basis-points' as const], maxSamples: 1 }, maxTargets: 1, maxMutationsPerTarget: 1 };
const project = { id: 'p', name: 'P', createdAt: 0, updatedAt: 1, documents: [{ id: 'd', title: 'D', source: { kind: 'snapshot' as const, snapshotId: 's' } }] } as unknown as LibraryProject;

function runtime(noop = false, wrongValue = false): AutomationRuntime {
  let revision = 3; let opacity = 5000;
  const actions = {
    withTransientImageDocument: async (_file: File, work: (lease: AutomationTransientDocumentLease) => Promise<unknown>) => work({ documentId: 'transient', leaseId: 'lease', sourceDocumentId: null, sourceTabId: 'source', tabId: 'tab', assertActive: () => undefined, mutationAuthority: { isolationToken: 'x' as never, assertActive: () => undefined } }),
    snapshotComposite: async () => ({ dataUrl: `data:image/png;base64,${opacity}`, height: 1, width: 1, sourceHeight: 1, sourceWidth: 1 }),
  } as unknown as AutomationRuntime['actions'];
  return { actions, editor: {
    hasDocument: () => true, getDocumentName: () => 'D', getDocumentWitness: () => ({ documentId: 'transient', revision }),
    measureAdaptiveTarget: () => ({ 'opacity-basis-points': opacity }),
    applyAdaptiveDecision: (operations: ReadonlyArray<{ params: Readonly<Record<string, number>> }>) => { if (noop) return false; opacity = wrongValue ? operations[0]!.params.opacityBps! - 1 : operations[0]!.params.opacityBps!; revision += 1; return true; },
    addTextLayer: () => undefined, applyLayerStylePreset: () => undefined, applyLookPreset: () => undefined, applyTextStylePreset: () => undefined, setBackgroundColor: () => undefined, setForegroundColor: () => undefined,
  } };
}

describe('adaptive disposable canary', () => {
  it('requires exact two-stage evidence and consumes approval once', async () => {
    const first = await inspectAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: runtime(), materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } });
    await expect(runAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: runtime(), materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } }, structuredClone(first))).rejects.toThrow(/exact local canary/i);
    const r = runtime();
    const inspected = await inspectAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } });
    const result = await runAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } }, inspected);
    expect(result.after['opacity-basis-points']).toBeGreaterThan(0);
    expect(consumeAdaptiveCanaryApproval(result, project)?.documentRefId).toBe('d');
    expect(consumeAdaptiveCanaryApproval(result, project)).toBeNull();
  });

  it('rejects a no-op rather than issuing review evidence', async () => {
    const r = runtime(true);
    const inspected = await inspectAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } });
    await expect(runAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } }, inspected)).rejects.toThrow(/native changed revision/i);
  });

  it('holds the shared execution gate for the whole transient canary and releases it after an error', async () => {
    let entered = 0;
    let release!: () => void;
    let enteredFirst!: () => void;
    const firstEntered = new Promise<void>((resolve) => { enteredFirst = resolve; });
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const r = runtime();
    const originalActions = r.actions!;
    r.actions = {
      ...originalActions,
      withTransientImageDocument: async <T,>(_file: File, work: (lease: AutomationTransientDocumentLease) => Promise<T>): Promise<T> => {
        entered += 1;
        if (entered === 1) { enteredFirst(); await hold; }
        return work({ documentId: 'transient', leaseId: `lease-${entered}`, sourceDocumentId: null, sourceTabId: 'source', tabId: 'tab', assertActive: () => undefined, mutationAuthority: { isolationToken: 'x' as never, assertActive: () => undefined } });
      },
    };
    const materialization = { loadSnapshotFile: async () => new File(['x'], 'd.png') };
    const first = inspectAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization });
    await firstEntered;
    const second = inspectAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization });
    await Promise.resolve();
    expect(entered).toBe(1);
    release();
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);

    const failing = runtime();
    failing.actions = { ...failing.actions!, withTransientImageDocument: async <T,>(): Promise<T> => { throw new Error('transient failure'); } };
    await expect(inspectAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: failing, materialization })).rejects.toThrow('transient failure');
    await expect(inspectAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: runtime(), materialization })).resolves.toMatchObject({ documentRefId: 'd' });
  });

  it('passes explicit already-exclusive authority to the adaptive mutation', async () => {
    const r = runtime();
    let executionAuthority: unknown = null;
    const apply = r.editor.applyAdaptiveDecision!;
    r.editor.applyAdaptiveDecision = async (operations, authority, exclusive) => {
      executionAuthority = exclusive;
      return apply(operations, authority, exclusive);
    };
    const materialization = { loadSnapshotFile: async () => new File(['x'], 'd.png') };
    const inspected = await inspectAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization });
    await runAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization }, inspected);
    expect(executionAuthority).toEqual({ kind: 'automation-execution-already-exclusive-v1' });
  });

  it('rejects a wrong opacity even when a hostile runtime reports a native +1 revision', async () => {
    const r = runtime(false, true);
    const inspected = await inspectAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } });
    await expect(runAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } }, inspected)).rejects.toThrow(/after-state does not match/i);
  });

  it('allows a selected canary when unrelated project records exceed the batch limit', async () => {
    const oversized = { ...project, documents: [...project.documents, ...Array.from({ length: 1_000 }, (_, index) => ({ id: `unselected-${index}`, title: 'Unselected', source: { kind: 'snapshot' as const, snapshotId: `s-${index}` } }))] } as LibraryProject;
    await expect(inspectAdaptiveCanary({ project: oversized, documentRefId: 'd', envelope, runtime: runtime(), materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } })).resolves.toMatchObject({ documentRefId: 'd' });
  });

  it('seals one genuine canary to its exact evidence and submission projection', async () => {
    const r = runtime();
    const inspected = await inspectAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } });
    const result = await runAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } }, inspected);
    const review = { envelope, fingerprint: result.fingerprint, reviewedAt: 1 };
    const sealed = buildAdaptiveSubmissionFromCanary(result, project, review, (source) => ({ projectId: 'p', projectUpdatedAt: 1, documentRefIds: [source.documentRefId], canarySource: source, recipe: { steps: [{ type: 'export', export: { format: 'png' } }] }, adaptiveEnvelope: review }));
    expect(sealed).not.toBeNull();
    expect(consumeAdaptiveBatchApproval(structuredClone(sealed!))).toBe(false);
    expect(consumeAdaptiveBatchApproval(sealed!)).toBe(true);
    expect(consumeAdaptiveBatchApproval(sealed!)).toBe(false);
  });

  it('rejects target, decision, verification, project, and source replay substitutions', async () => {
    const r = runtime();
    const inspected = await inspectAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } });
    const result = await runAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } }, inspected);
    const review = { envelope, fingerprint: result.fingerprint, reviewedAt: 1 };
    const alteredDecision = { ...result, decision: { ...result.decision, operations: [] } };
    expect(buildAdaptiveSubmissionFromCanary(alteredDecision, project, review, () => ({}))).toBeNull();
    const alteredVerification = { ...result, verification: { ...result.verification, postconditions: [] } };
    expect(buildAdaptiveSubmissionFromCanary(alteredVerification, project, review, () => ({}))).toBeNull();
    expect(buildAdaptiveSubmissionFromCanary(structuredClone(result), project, review, () => ({}))).toBeNull();
    expect(buildAdaptiveSubmissionFromCanary(result, { ...project, id: 'other' }, review, () => ({}))).toBeNull();
    expect(buildAdaptiveSubmissionFromCanary(result, project, review, () => ({ projectId: 'p', projectUpdatedAt: 1, documentRefIds: ['other'], canarySource: { documentRefId: 'other' }, recipe: {}, adaptiveEnvelope: review }))).toBeNull();
  });

  it('rejects an in-place decision mutation before the asynchronous queue boundary', async () => {
    const r = runtime();
    const inspected = await inspectAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } });
    const result = await runAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } }, inspected);
    const operation = result.decision.operations[0] as { params: Record<string, number> };
    operation.params.opacityBps = 7_777;
    expect(buildAdaptiveSubmissionFromCanary(result, project, { envelope, fingerprint: result.fingerprint, reviewedAt: 1 }, () => ({}))).toBeNull();
  });

  it('rejects an altered envelope payload even when a hostile caller reuses its digest string', async () => {
    const r = runtime();
    const inspected = await inspectAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } });
    const result = await runAdaptiveCanary({ project, documentRefId: 'd', envelope, runtime: r, materialization: { loadSnapshotFile: async () => new File(['x'], 'd.png') } }, inspected);
    const alteredEnvelope = { ...envelope, maxTargets: 2 };
    expect(buildAdaptiveSubmissionFromCanary(result, project, { envelope: alteredEnvelope, fingerprint: result.fingerprint, reviewedAt: 1 }, () => ({}))).toBeNull();
  });
});
