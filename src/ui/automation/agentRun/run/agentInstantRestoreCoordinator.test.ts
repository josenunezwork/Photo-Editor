import { describe, expect, it, vi } from 'vitest';

import { createBlankDocument, type Document as EditorDocument } from '@/model/Document';
import type { LibraryProject } from '@/lib/library/types';
import type { CapacitySafeVersionResultV1 } from '@/lib/library/libraryDb';
import {
  createDefaultAgentOperationPolicyV1,
  setAgentOperationPolicyClassV1,
  unreadableAgentOperationPolicyResolutionV1,
  type AgentOperationPolicyResolutionV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import type { TransientComparisonCheckpointHandleV1 } from '@/lib/effect/effectComparison';

import {
  admitAgentInstantWindowV1,
  type AgentInstantAdmissionDepsV1,
  type AgentInstantAdmissionFenceReadV1,
} from './agentInstantRestoreCoordinator';

const HANDLE = 'transient-checkpoint:nonce-1' as TransientComparisonCheckpointHandleV1;

function project(versions: number): LibraryProject {
  return {
    id: 'project-1',
    name: 'Project',
    createdAt: 1,
    updatedAt: 1,
    documents: [
      {
        id: 'ref-1',
        title: 'hero.png',
        width: 4,
        height: 4,
        layerCount: 1,
        thumbnail: null,
        source: { kind: 'snapshot', tileDocumentId: 'tile-head' },
        addedAt: 1,
        versions: Array.from({ length: versions }, (_unused, index) => ({
          id: 'version-' + index.toString(),
          tileDocumentId: 'tile-' + index.toString(),
          savedAt: index + 1,
          estimatedBytes: 10,
          revisionAtSave: index,
        })),
      },
    ],
  };
}

interface Harness {
  readonly deps: AgentInstantAdmissionDepsV1;
  readonly pushed: ReturnType<typeof vi.fn>;
  readonly released: ReturnType<typeof vi.fn>;
  readonly captured: ReturnType<typeof vi.fn>;
  readonly document: EditorDocument;
  setFence: (next: Partial<AgentInstantAdmissionFenceReadV1>) => void;
  setEpoch: (next: number) => void;
}

function harness(options: {
  readonly policy?: AgentOperationPolicyResolutionV1 | null;
  readonly versions?: number;
  readonly capacityResult?: CapacitySafeVersionResultV1;
  readonly captureHandle?: TransientComparisonCheckpointHandleV1 | null;
  readonly linked?: boolean;
  readonly capacityDecision?: 'save-requested' | 'offer-flattened';
  readonly onAfterMint?: (harnessRef: Harness) => void;
} = {}): Harness {
  const document = createBlankDocument(4, 4);
  let fence: AgentInstantAdmissionFenceReadV1 = {
    document,
    documentGeneration: 2,
    runSource: 'local-planner',
    providerTransportsPresent: false,
    planDigest: 'plan-digest-1',
  };
  let epoch = 5;

  const pushed = vi.fn(
    async (
      _projectId: string,
      _refId: string,
      _next: unknown,
    ): Promise<CapacitySafeVersionResultV1> =>
      options.capacityResult ?? { status: 'changed', project: project(options.versions ?? 0) },
  );
  const released = vi.fn();
  const captured = vi.fn(
    () => (options.captureHandle === undefined ? HANDLE : options.captureHandle),
  );

  const self: Harness = {
    document,
    pushed,
    released,
    captured,
    setFence: (next) => { fence = { ...fence, ...next }; },
    setEpoch: (next) => { epoch = next; },
    deps: {
      mintDeps: {
        findLink: (documentId: string) =>
          options.linked === false
            ? undefined
            : { documentId, projectId: 'project-1', refId: 'ref-1' },
        readProjects: () => [project(options.versions ?? 0)],
        assessCapacity: (async () => ({
          decision: options.capacityDecision ?? 'save-requested',
          aggregateBytes: 0,
          requested: { estimatedBytes: 32, canSave: true, limitBytes: 1_000, remainingBytes: 1_000 },
          flattenedAlternative: null,
        })) as unknown as AgentInstantAdmissionDepsV1['mintDeps']['assessCapacity'],
        capture: (async () => ({
          tileDocumentId: 'tile-new',
          estimatedBytes: 32,
          fidelity: 'editable' as const,
        })) as unknown as AgentInstantAdmissionDepsV1['mintDeps']['capture'],
        now: () => 1_700_000_000_000,
      },
      pushVersionIfCapacity: async (projectId, refId, next) => {
        const result = await pushed(projectId, refId, next);
        options.onAfterMint?.(self);
        return result;
      },
      readFence: () => fence,
      readPolicy: () => (options.policy === undefined ? null : options.policy),
      captureComparisonCheckpoint: captured,
      releaseComparisonCheckpoint: released,
      admissionEpoch: 5,
      currentAdmissionEpoch: () => epoch,
      parentSessionId: 'parent-1',
      childRunId: 'child-1',
      windowIndex: 0,
    },
  };
  return self;
}

describe('admitAgentInstantWindowV1', () => {
  it('awaits a capacity-safe changed write and a captured checkpoint before admitting', async () => {
    const test = harness();
    const result = await admitAgentInstantWindowV1(test.deps);
    expect(result.eligible).toBe(true);
    if (!result.eligible) return;
    expect(result.grant.comparisonHandle).toBe(HANDLE);
    expect(result.grant.restorePoint.tileDocumentId).toBe('tile-new');
    expect(result.grant.admissionEpoch).toBe(5);
    expect(test.pushed).toHaveBeenCalledTimes(1);
    expect(test.released).not.toHaveBeenCalled();
  });

  it('reports a race-time capacity refusal as version-slots-full and writes nothing', async () => {
    const test = harness({
      capacityResult: { status: 'refused', reason: 'version-slots-full' },
    });
    const result = await admitAgentInstantWindowV1(test.deps);
    expect(result).toEqual({ eligible: false, reason: 'version-slots-full' });
    // The capture happened (that is the race this exists for), but no
    // comparison checkpoint was ever taken, so nothing needs releasing.
    expect(test.captured).not.toHaveBeenCalled();
  });

  it('refuses at the cap before capturing anything when the slots are already full', async () => {
    const test = harness({ versions: 5 });
    const result = await admitAgentInstantWindowV1(test.deps);
    expect(result).toEqual({ eligible: false, reason: 'version-slots-full' });
    expect(test.pushed).not.toHaveBeenCalled();
  });

  it('never reaches the Library for a provider seat', async () => {
    for (const runSource of ['gemini', 'gemini-browser', 'openai-browser'] as const) {
      const test = harness();
      test.setFence({ runSource });
      const result = await admitAgentInstantWindowV1(test.deps);
      expect(result).toEqual({ eligible: false, reason: 'source-not-local' });
      expect(test.pushed).not.toHaveBeenCalled();
      expect(test.captured).not.toHaveBeenCalled();
    }
  });

  it('never reaches the Library while a provider transport is present', async () => {
    const test = harness();
    test.setFence({ providerTransportsPresent: true });
    const result = await admitAgentInstantWindowV1(test.deps);
    expect(result).toEqual({ eligible: false, reason: 'provider-transport-present' });
    expect(test.pushed).not.toHaveBeenCalled();
  });

  it('never writes a Library version for a plan a stored ask has already removed Instant from', async () => {
    const edit = setAgentOperationPolicyClassV1(
      createDefaultAgentOperationPolicyV1(),
      'non-destructive-effects',
      'ask',
    );
    if (!edit.ok) throw new Error('policy edit must succeed');
    const test = harness({
      policy: { status: 'ready', origin: 'stored', policy: edit.policy },
    });
    const result = await admitAgentInstantWindowV1(test.deps);
    expect(result).toEqual({ eligible: false, reason: 'persisted-ask-not-overridable' });
    expect(test.pushed).not.toHaveBeenCalled();
    expect(test.captured).not.toHaveBeenCalled();
  });

  it('fails closed on an unreadable policy without touching the Library', async () => {
    const test = harness({
      policy: unreadableAgentOperationPolicyResolutionV1('policy-storage-unavailable'),
    });
    const result = await admitAgentInstantWindowV1(test.deps);
    expect(result).toEqual({ eligible: false, reason: 'policy-unreadable' });
    expect(test.pushed).not.toHaveBeenCalled();
  });

  it('refuses an untracked or file-backed document with its own coded reason', async () => {
    expect(await admitAgentInstantWindowV1(harness({ linked: false }).deps)).toEqual({
      eligible: false,
      reason: 'document-not-in-library',
    });
  });

  it('refuses when the document drifts during the awaited mint, keeping the saved version', async () => {
    const other = createBlankDocument(4, 4);
    const test = harness({
      onAfterMint: (self) => { self.setFence({ document: other }); },
    });
    const result = await admitAgentInstantWindowV1(test.deps);
    expect(result).toEqual({ eligible: false, reason: 'document-drifted' });
    // The write happened and is left alone — a late success stays a legitimate
    // Library version, it is simply not authority. No compensation deletes it.
    expect(test.pushed).toHaveBeenCalledTimes(1);
    expect(test.captured).not.toHaveBeenCalled();
  });

  it('refuses when the publication generation moves during the awaited mint', async () => {
    const test = harness({
      onAfterMint: (self) => { self.setFence({ documentGeneration: 3 }); },
    });
    expect(await admitAgentInstantWindowV1(test.deps)).toEqual({
      eligible: false,
      reason: 'document-drifted',
    });
  });

  it('refuses when the accepted plan changes during the awaited mint', async () => {
    const test = harness({
      onAfterMint: (self) => { self.setFence({ planDigest: 'plan-digest-2' }); },
    });
    expect(await admitAgentInstantWindowV1(test.deps)).toEqual({
      eligible: false,
      reason: 'document-drifted',
    });
  });

  it('treats a cancelled admission epoch as drift', async () => {
    const test = harness({ onAfterMint: (self) => { self.setEpoch(6); } });
    expect(await admitAgentInstantWindowV1(test.deps)).toEqual({
      eligible: false,
      reason: 'document-drifted',
    });
    expect(test.captured).not.toHaveBeenCalled();
  });

  it('refuses when the comparison checkpoint cannot be captured exactly', async () => {
    const test = harness({ captureHandle: null });
    expect(await admitAgentInstantWindowV1(test.deps)).toEqual({
      eligible: false,
      reason: 'comparison-checkpoint-refused',
    });
  });

  it('releases a checkpoint captured against a document that then drifts', async () => {
    const other = createBlankDocument(4, 4);
    let calls = 0;
    const test = harness();
    const drifting: AgentInstantAdmissionDepsV1 = {
      ...test.deps,
      captureComparisonCheckpoint: () => {
        calls += 1;
        test.setFence({ document: other });
        return HANDLE;
      },
    };
    const result = await admitAgentInstantWindowV1(drifting);
    expect(calls).toBe(1);
    expect(result).toEqual({ eligible: false, reason: 'document-drifted' });
    expect(test.released).toHaveBeenCalledWith(HANDLE);
  });

  it('reports a thrown Library write as a refusal rather than an error', async () => {
    const test = harness();
    const throwing: AgentInstantAdmissionDepsV1 = {
      ...test.deps,
      pushVersionIfCapacity: () => Promise.reject(new Error('quota')),
    };
    expect(await admitAgentInstantWindowV1(throwing)).toEqual({
      eligible: false,
      reason: 'library-write-refused',
    });
  });

  it('refuses a snapshot capacity decision that is not an exact editable save', async () => {
    const test = harness({ capacityDecision: 'offer-flattened' });
    expect(await admitAgentInstantWindowV1(test.deps)).toEqual({
      eligible: false,
      reason: 'snapshot-capacity-unavailable',
    });
  });
});
