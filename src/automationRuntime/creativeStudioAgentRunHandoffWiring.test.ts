/*
 * The shipped Delivery-stage gesture, end to end.
 *
 * `creativeStudioAgentRunHandoff.test.ts` proves the boundary against a
 * hand-built evidence set. That cannot prove the wiring: a hand-built fixture
 * is written to satisfy the checker, so it would stay green even if the real
 * controller never produced a set the checker accepts. These cases drive a real
 * review through `createCreativeStudioArtifactReviewV1` and
 * `approveCreativeStudioReviewV1`, then hand the resulting one-use intent to
 * the exact function the Delivery button calls.
 *
 * The property under test is the one the button's copy promises: it DRAFTS and
 * STARTS NOTHING. That is asserted three ways — the mailbox holds an unconsumed
 * pending draft, no run/plan/live-run state moved, and the approval is not
 * spent, so the separate Create Editable Document gesture still owns the only
 * path that changes a document.
 */
import { describe, expect, it, vi } from 'vitest';

import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import { digestCreativeStudioArtifactV1, type StudioDigest, type StudioRuntimeSourceV1 } from '@/lib/automation/studio/contracts';
import { STUDIO_EVIDENCE_V1, type StudioEvidencePackV1 } from '@/lib/automation/studio/evidence';
import { useAgentWorkspaceGoalDraftStore } from '@/lib/automation/agent/agentWorkspaceGoalDraft';
import { useAgentWorkspaceStore } from '@/lib/automation/agent/agentWorkspaceLayout';
import {
  clearAgentBriefInboxV1,
  readAgentBriefInboxV1,
} from '@/lib/automation/agent/brief/agentBriefInbox';
import { armAgentBriefPumpV1 } from '@/lib/automation/agent/brief/agentBriefPump';
import { useEditorStore } from '@/state/editorStore';
import { offerCreativeStudioSelectionToAgentRunV1 } from './creativeStudioAgentRunHandoff';
import {
  approveCreativeStudioReviewV1,
  consumeCreativeStudioSelectedIntentV1,
  createCreativeStudioArtifactReviewV1,
  markCreativeStudioEvidencePresentedV1,
  markCreativeStudioPreviewPresentedV1,
  readCreativeStudioSelectedDecisionEvidenceV1,
  releaseCreativeStudioReviewV1,
  type CreativeStudioArtifactHostV1,
  type CreativeStudioCapturedSourceV1,
  type CreativeStudioHostCandidateReviewV1,
  type CreativeStudioSelectedIntentV1,
} from './creativeStudioArtifactController';

const d = (value: string): StudioDigest => value.repeat(64) as StudioDigest;

const brief = Object.freeze({
  version: 'creative-studio-v1', kind: 'creative-studio-brief',
  objective: 'Introduce the spring collection with calm confidence',
  audience: 'Returning customers',
  deliverable: 'A launch hero image',
  hierarchy: ['Lead with the collection name'],
  requiredCopy: ['New spring collection'],
  constraints: ['Avoid hard sell language'],
  acceptanceCriteria: ['The collection name stays legible'],
} as const);
const references = Object.freeze({ version: 'creative-studio-v1', kind: 'reference-board', references: Object.freeze([]) } as const);

async function evidenceFor(input: Readonly<{
  sourceDigest: StudioDigest; sourceRevision: number; briefDigest: StudioDigest; referenceDigest: StudioDigest;
  directionDigest: StudioDigest; candidateDigest: StudioDigest; materializationDigest: StudioDigest; previewDigest: StudioDigest;
}>): Promise<StudioEvidencePackV1> {
  const unsigned = Object.freeze({
    version: STUDIO_EVIDENCE_V1,
    sourceDigest: input.sourceDigest, sourceRevision: input.sourceRevision, briefDigest: input.briefDigest,
    brandDigest: null, referenceDigest: input.referenceDigest, directionDigest: input.directionDigest,
    candidateDigest: input.candidateDigest, materializationDigest: input.materializationDigest, previewDigest: input.previewDigest,
    images: Object.freeze([
      Object.freeze({ role: 'full' as const, cropOrdinal: null, digest: d('1'), width: 1, height: 1, byteLength: 70 }),
      Object.freeze({ role: 'before' as const, cropOrdinal: null, digest: d('2'), width: 1, height: 1, byteLength: 70 }),
      Object.freeze({ role: 'diff' as const, cropOrdinal: null, digest: d('3'), width: 1, height: 1, byteLength: 70 }),
    ]),
    qa: Object.freeze({ classes: Object.freeze([
      Object.freeze({ id: 'text' as const, complete: true, status: 'pass' as const }),
      Object.freeze({ id: 'contrast' as const, complete: false, status: 'unmeasurable' as const }),
      Object.freeze({ id: 'palette' as const, complete: true, status: 'pass' as const }),
      Object.freeze({ id: 'font' as const, complete: true, status: 'pass' as const }),
      Object.freeze({ id: 'safe-area' as const, complete: true, status: 'pass' as const }),
    ] as const) }),
    authority: 'read-only' as const,
  });
  return Object.freeze({ ...unsigned, digest: await digestCanonicalJson(unsigned, AUTOMATION_CORE_BUDGETS.parser, { domain: STUDIO_EVIDENCE_V1 }) });
}

/** The minimum honest read-only host: it renders, and it never mutates a document. */
function fixtureHost() {
  const sourceObject = Object.freeze({ source: true });
  const sourceHistoryObject = Object.freeze({ history: true });
  let current: StudioRuntimeSourceV1 | null = Object.freeze({
    sourceObject, sourceHistoryObject, source: Object.freeze({ sourceDigest: d('a'), sourceRevision: 7 }), generation: 11, documentReplacementEpoch: 3,
  });
  const runtime = Object.freeze({ ...current, readCurrentSource: () => current });
  const captured: CreativeStudioCapturedSourceV1 = { capability: Object.freeze(Object.create(null)), runtime, width: 1_200, height: 800 };
  const reviews = new Map<StudioDigest, CreativeStudioHostCandidateReviewV1>();
  let prepared: Parameters<CreativeStudioArtifactHostV1['prepareCandidateSet']>[0] | null = null;
  let renderCount = 0;
  const host: CreativeStudioArtifactHostV1 = {
    captureSource: vi.fn(async () => captured),
    prepareCandidateSet: vi.fn(async (input) => { prepared = input; return Object.freeze(Object.create(null)); }),
    renderMaterialization: vi.fn(async (_set, input) => {
      if (!prepared) return null;
      renderCount += 1;
      const previewDigest = d(String(renderCount));
      const artifact = Object.freeze({
        version: 'creative-studio-v1' as const, kind: 'design-candidate-artifact' as const,
        candidateDigest: input.compiled.candidateDigest, materializationDigest: input.compiled.materializationDigest,
        source: input.expectedSource, previewDigest, previewWidth: 1, previewHeight: 1, previewByteLength: 70,
      });
      const index = prepared.compiled.findIndex((candidate) => candidate.candidateDigest === input.compiled.candidateDigest);
      const [briefDigest, referenceDigest] = await Promise.all([
        digestCreativeStudioArtifactV1(prepared.brief), digestCreativeStudioArtifactV1(prepared.references),
      ]);
      const evidence = await evidenceFor({
        sourceDigest: input.expectedSource.sourceDigest, sourceRevision: input.expectedSource.sourceRevision,
        briefDigest, referenceDigest, directionDigest: prepared.directions[index]!.directionDigest,
        candidateDigest: artifact.candidateDigest, materializationDigest: artifact.materializationDigest, previewDigest,
      });
      reviews.set(artifact.candidateDigest, Object.freeze({ artifact, evidence, preview: Object.freeze({ objectUrl: `blob:${artifact.candidateDigest}`, width: 1, height: 1, byteLength: 70 }) }));
      return artifact;
    }),
    takeCandidateReview: vi.fn((_set, candidateDigest) => reviews.get(candidateDigest) ?? null),
    releaseCandidateSet: vi.fn(),
    releaseSource: vi.fn(),
  };
  return { host, drift: () => { current = Object.freeze({ ...current!, source: Object.freeze({ ...current!.source, sourceRevision: current!.source.sourceRevision + 1 }) }); } };
}

/** Drives the real review + approval the Delivery stage reaches before the button is enabled. */
async function approvedIntent(fixture = fixtureHost()): Promise<Readonly<{
  intent: CreativeStudioSelectedIntentV1;
  handle: Parameters<typeof releaseCreativeStudioReviewV1>[0];
  candidateDigest: StudioDigest;
  fixture: ReturnType<typeof fixtureHost>;
}>> {
  const created = await createCreativeStudioArtifactReviewV1({ brief, brandPolicy: null, references }, fixture.host);
  if (created.code !== 'review-ready') throw new Error(`review not ready: ${created.code}`);
  const candidate = created.review.candidates[0];
  expect(markCreativeStudioPreviewPresentedV1(created.review.handle, candidate.candidateDigest, { currentSrc: candidate.preview.objectUrl, naturalWidth: 1, naturalHeight: 1 })).toBe(true);
  expect(markCreativeStudioEvidencePresentedV1(created.review.handle, candidate.candidateDigest, candidate.evidence.digest)).toBe(true);
  const approval = await approveCreativeStudioReviewV1(created.review.handle, candidate.candidateDigest, 'Selected after reviewing the exact local preview');
  if (approval.code !== 'selected') throw new Error(`approval failed: ${approval.code}`);
  return Object.freeze({ intent: approval.intent, handle: created.review.handle, candidateDigest: candidate.candidateDigest, fixture });
}

/** Restores every store this file writes, so a failure cannot leak into another suite. */
async function withCleanAgentState<T>(run: () => Promise<T>): Promise<T> {
  const mailbox = useAgentWorkspaceGoalDraftStore.getState();
  const workspace = useAgentWorkspaceStore.getState();
  useAgentWorkspaceGoalDraftStore.setState({ pending: null, composerOccupied: false });
  useAgentWorkspaceStore.setState({ open: false, liveRunGuard: false });
  try { return await run(); } finally {
    useAgentWorkspaceGoalDraftStore.setState({ pending: mailbox.pending, composerOccupied: mailbox.composerOccupied });
    useAgentWorkspaceStore.setState({ open: workspace.open, focusRequest: workspace.focusRequest, liveRunGuard: workspace.liveRunGuard });
  }
}

describe('Creative Studio → Agent Run draft offer (wired gesture)', () => {
  it('drafts a goal from a real approved selection and starts nothing', async () => {
    await withCleanAgentState(async () => {
      const { intent, handle } = await approvedIntent();
      const focusBefore = useAgentWorkspaceStore.getState().focusRequest;
      const editorBefore = useEditorStore.getState();

      const result = await offerCreativeStudioSelectionToAgentRunV1(intent);

      expect(result.code).toBe('draft-published');
      // Drafted: the text is sitting unconsumed in the goal composer's mailbox.
      const pending = useAgentWorkspaceGoalDraftStore.getState().pending;
      expect(pending?.goalText).toContain('Objective: Introduce the spring collection with calm confidence');
      expect(pending?.goalText).toContain('Creative Studio Direction:');
      // Started nothing: focus moved, and nothing else did.
      expect(useAgentWorkspaceStore.getState().open).toBe(true);
      expect(useAgentWorkspaceStore.getState().focusRequest).toBe(focusBefore + 1);
      expect(useAgentWorkspaceStore.getState().liveRunGuard).toBe(false);
      expect(useEditorStore.getState().document).toBe(editorBefore.document);
      expect(useEditorStore.getState().history).toBe(editorBefore.history);
      expect(useEditorStore.getState().documentReplacementEpoch).toBe(editorBefore.documentReplacementEpoch);
      // Spent nothing: the approval still belongs to the publication gesture.
      expect(consumeCreativeStudioSelectedIntentV1(intent)).not.toBeNull();
      releaseCreativeStudioReviewV1(handle);
    });
  });

  it('queues a durable brief while a run is live, starts nothing, and drains when the run ends', async () => {
    // AX5, the whole invariant on the real production path: no seams, the
    // actual dynamic import, the actual pump, and the actual inbox — against
    // a stubbed ambient localStorage (this suite runs in Node).
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: (key: string) => values.get(key) ?? null,
      key: (index: number) => [...values.keys()][index] ?? null,
      removeItem: (key: string) => { values.delete(key); },
      setItem: (key: string, value: string) => { values.set(key, value); },
    } as Storage);
    try {
      await withCleanAgentState(async () => {
        const { intent, handle } = await approvedIntent();
        const editorBefore = useEditorStore.getState();
        useAgentWorkspaceStore.setState({ liveRunGuard: true });

        const result = await offerCreativeStudioSelectionToAgentRunV1(intent);

        if (result.code !== 'brief-queued') throw new Error(`expected brief-queued, got ${result.code}`);
        expect(result.position).toBe(1);
        // Queued, not drafted: the mailbox slot and the workspace are untouched.
        expect(useAgentWorkspaceGoalDraftStore.getState().pending).toBeNull();
        expect(useAgentWorkspaceStore.getState().open).toBe(false);
        // Durable: the brief sits in the persisted inbox with the exact text.
        const queuedBriefs = readAgentBriefInboxV1();
        expect(queuedBriefs).toHaveLength(1);
        expect(queuedBriefs[0]!.origin).toBe('creative-studio');
        expect(queuedBriefs[0]!.goalText).toBe(result.text);
        // Started nothing: no run, plan, or document state moved.
        expect(useEditorStore.getState().document).toBe(editorBefore.document);
        expect(useEditorStore.getState().history).toBe(editorBefore.history);
        // The run ends. The armed pump promotes the head into the mailbox as
        // an ordinary UNCONSUMED draft — still nothing started or opened, and
        // every consent gate is still ahead of the text.
        useAgentWorkspaceStore.setState({ liveRunGuard: false });
        expect(useAgentWorkspaceGoalDraftStore.getState().pending?.goalText).toBe(result.text);
        expect(readAgentBriefInboxV1()).toHaveLength(0);
        expect(useAgentWorkspaceStore.getState().open).toBe(false);
        expect(useAgentWorkspaceStore.getState().liveRunGuard).toBe(false);
        // The approval is still not spent.
        expect(consumeCreativeStudioSelectedIntentV1(intent)).not.toBeNull();
        releaseCreativeStudioReviewV1(handle);
      });
    } finally {
      armAgentBriefPumpV1()();
      clearAgentBriefInboxV1();
      vi.unstubAllGlobals();
    }
  });

  it('never carries a digest, id, preview, or brand policy into the drafted text', async () => {
    await withCleanAgentState(async () => {
      const { intent, handle, candidateDigest } = await approvedIntent();
      await expect(offerCreativeStudioSelectionToAgentRunV1(intent)).resolves.toMatchObject({ code: 'draft-published' });
      const text = useAgentWorkspaceGoalDraftStore.getState().pending?.goalText ?? '';
      expect(text).not.toContain(candidateDigest);
      expect(text).not.toMatch(/[0-9a-f]{32,}/u);
      expect(text).not.toContain('blob:');
      expect(text.length).toBeLessThanOrEqual(2_000);
      releaseCreativeStudioReviewV1(handle);
    });
  });

  it('refuses an unknown, released, or already-claimed intent without touching the mailbox', async () => {
    await withCleanAgentState(async () => {
      await expect(offerCreativeStudioSelectionToAgentRunV1(Object.freeze(Object.create(null)) as CreativeStudioSelectedIntentV1)).resolves.toEqual({ code: 'evidence-missing' });

      const claimed = await approvedIntent();
      expect(consumeCreativeStudioSelectedIntentV1(claimed.intent)).not.toBeNull();
      await expect(offerCreativeStudioSelectionToAgentRunV1(claimed.intent)).resolves.toEqual({ code: 'evidence-missing' });

      const released = await approvedIntent();
      releaseCreativeStudioReviewV1(released.handle);
      await expect(offerCreativeStudioSelectionToAgentRunV1(released.intent)).resolves.toEqual({ code: 'evidence-missing' });

      expect(useAgentWorkspaceGoalDraftStore.getState().pending).toBeNull();
      expect(useAgentWorkspaceStore.getState().open).toBe(false);
    });
  });

  it('refuses once the captured source has drifted, and leaves the mailbox alone', async () => {
    await withCleanAgentState(async () => {
      const { intent, handle, fixture } = await approvedIntent();
      fixture.drift();
      await expect(offerCreativeStudioSelectionToAgentRunV1(intent)).resolves.toEqual({ code: 'evidence-missing' });
      expect(useAgentWorkspaceGoalDraftStore.getState().pending).toBeNull();
      expect(useAgentWorkspaceStore.getState().open).toBe(false);
      releaseCreativeStudioReviewV1(handle);
    });
  });

  it('reads inert evidence only: no source capability, candidate set, pixels, or compiled plan crosses the seam', async () => {
    const { intent, handle } = await approvedIntent();
    const evidence = await readCreativeStudioSelectedDecisionEvidenceV1(intent);
    expect(evidence).not.toBeNull();
    expect(Object.keys(evidence!).sort()).toEqual([
      'artifact', 'brief', 'candidate', 'decision', 'direction', 'evidencePack', 'readCurrentSource', 'receipt', 'session',
    ]);
    expect(evidence!.receipt).toMatchObject({ outcome: 'selected', publicationKind: 'new-unsaved-editable-tab', revision: 1 });
    expect(evidence!.session.phase).toBe('selected');
    // Reading is repeatable and non-consuming; the publication path still owns the intent.
    expect(await readCreativeStudioSelectedDecisionEvidenceV1(intent)).not.toBeNull();
    expect(consumeCreativeStudioSelectedIntentV1(intent)).not.toBeNull();
    expect(await readCreativeStudioSelectedDecisionEvidenceV1(intent)).toBeNull();
    releaseCreativeStudioReviewV1(handle);
  });
});
