import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentCheckpointDiffResultV1 } from '@/lib/automation/agent/agentObservationContractV2';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { AutomationCriticEvidenceIdentityV1 } from '@/lib/automation/recipe/runtime';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions, PrivateCheckpointBaselineHandleV1 } from '@/ui/canvas/CanvasActionsContext';

import { createCriticEvidencePort } from './useAutomationRuntime';

const DIFF: AgentCheckpointDiffResultV1 = {
  algorithm: 'srgb8-rgba-absolute-v1',
  baselinePreviewDigest: 'a'.repeat(64),
  baselineRevision: 3,
  documentHeight: 32,
  documentWidth: 32,
  metrics: { 'changed-pixel-coverage': 5000, 'mean-delta-e': 500 },
  previewDigest: 'b'.repeat(64),
  samplerVersion: 'automation-critic-evidence-v1',
  scope: 'document',
  version: 'checkpoint-diff-v1',
} as unknown as AgentCheckpointDiffResultV1;

function inspection(digest: string): AgentImageInspectionV1 {
  return Object.freeze({
    digest,
    metrics: Object.freeze({ clipping: Object.freeze({ highlights: 0, shadows: 0 }) }),
    sampleCount: 512,
    scope: 'document' as const,
    version: 'agent-image-inspection-v1' as const,
  });
}

function identity(revision: number): AutomationCriticEvidenceIdentityV1 {
  return {
    documentId: useEditorStore.getState().document?.id ?? 'missing',
    documentRevision: revision,
    leaseId: 'lease-1',
    metrics: ['clipping'],
  };
}

function actionsMock(overrides: Partial<CanvasActions> = {}) {
  const handle = Object.freeze(Object.create(null)) as PrivateCheckpointBaselineHandleV1;
  const digests: string[] = [];
  const released: PrivateCheckpointBaselineHandleV1[] = [];
  const capture = vi.fn(async (request: { previewDigest: string; mode: string }) => {
    digests.push(`${request.mode}:${request.previewDigest}`);
    return handle;
  });
  const diff = vi.fn(async (given: PrivateCheckpointBaselineHandleV1, request: { previewDigest: string; mode: string }) => {
    digests.push(`${request.mode}:${request.previewDigest}`);
    return given === handle ? DIFF : null;
  });
  const release = vi.fn((given: PrivateCheckpointBaselineHandleV1) => { released.push(given); });
  const inspectImage = vi.fn(async () => inspection('a'.repeat(64)));
  const actions = {
    capturePrivateCheckpointBaseline: capture,
    diffPrivateCheckpoint: diff,
    inspectImage,
    releasePrivateCheckpointBaseline: release,
    ...overrides,
  } as unknown as CanvasActions;
  return { actions, capture, diff, digests, handle, inspectImage, release, released };
}

describe('the production critic evidence port (cr8c)', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.getState().setDocument(createBlankDocument(32, 32, 'Jobs target'));
  });

  it('serves a real ΔE receipt through a baseline it owns privately', async () => {
    const revision = useEditorStore.getState().document?.revision ?? 0;
    const mock = actionsMock();
    const port = createCriticEvidencePort(mock.actions);

    const token = await port.begin(identity(revision));
    expect(token).not.toBeNull();
    const result = await port.finish(token!, identity(revision));

    expect(result?.diff).toBe(DIFF);
    expect(result?.before).not.toBeNull();
    expect(result?.after).not.toBeNull();
    // The private capability, never the shipped `checkpointDiff` action's
    // single CanvasView-scoped baseline ref.
    expect(mock.capture).toHaveBeenCalledOnce();
    expect(mock.diff).toHaveBeenCalledOnce();
    expect(mock.diff.mock.calls[0]?.[0]).toBe(mock.handle);
    expect(mock.digests).toEqual([`capture:${'a'.repeat(64)}`, `diff:${'a'.repeat(64)}`]);
  });

  it('degrades to diff: null when no private capability is available', async () => {
    const revision = useEditorStore.getState().document?.revision ?? 0;
    const mock = actionsMock({
      capturePrivateCheckpointBaseline: (async () => null) as CanvasActions['capturePrivateCheckpointBaseline'],
    });
    const port = createCriticEvidencePort(mock.actions);

    const token = await port.begin(identity(revision));
    const result = await port.finish(token!, identity(revision));

    // The before/after pair still lands, so six critics still measure.
    expect(result?.before).not.toBeNull();
    expect(result?.after).not.toBeNull();
    expect(result?.diff).toBeNull();
    expect(mock.diff).not.toHaveBeenCalled();
  });

  it('releases the capability rather than leaking it when the identity drifts', async () => {
    const revision = useEditorStore.getState().document?.revision ?? 0;
    const mock = actionsMock();
    const port = createCriticEvidencePort(mock.actions);

    const token = await port.begin(identity(revision));
    const result = await port.finish(token!, { ...identity(revision), leaseId: 'a-different-lease' });

    expect(result).toBeNull();
    expect(mock.released).toEqual([mock.handle]);
  });

  it('releases the capability on revoke, and the token is one-use', async () => {
    const revision = useEditorStore.getState().document?.revision ?? 0;
    const mock = actionsMock();
    const port = createCriticEvidencePort(mock.actions);

    const token = await port.begin(identity(revision));
    port.revoke(token!);
    expect(mock.released).toEqual([mock.handle]);
    expect(await port.finish(token!, identity(revision))).toBeNull();
  });

  it('a consumed token cannot be replayed onto a second target', async () => {
    const revision = useEditorStore.getState().document?.revision ?? 0;
    const mock = actionsMock();
    const port = createCriticEvidencePort(mock.actions);

    const token = await port.begin(identity(revision));
    expect(await port.finish(token!, identity(revision))).not.toBeNull();
    expect(await port.finish(token!, identity(revision))).toBeNull();
    expect(mock.diff).toHaveBeenCalledOnce();
  });

  it('captures nothing when the store document is not the identity it was asked about', async () => {
    const mock = actionsMock();
    const port = createCriticEvidencePort(mock.actions);

    // A revision the live store does not carry: the inspection itself refuses.
    expect(await port.begin({ ...identity(999), documentId: 'another-document' })).toBeNull();
    expect(mock.capture).not.toHaveBeenCalled();
  });
});
