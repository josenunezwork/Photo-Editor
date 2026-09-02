import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import { digestCreativeStudioArtifactV1, CREATIVE_STUDIO_V1 } from '@/lib/automation/studio/contracts';
import { CREATIVE_STUDIO_SYSTEM_PRESETS_V1 } from '@/lib/automation/studio/presets';
import { STUDIO_EVIDENCE_V1 } from '@/lib/automation/studio/evidence';
import { useAgentWorkspaceGoalDraftStore } from '@/lib/shell/agentWorkspaceGoalDraft';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { CREATIVE_STUDIO_AGENT_RUN_DRAFT_CHAR_CAP, compileCreativeStudioAgentRunDraftV1, handoffCreativeStudioDecisionToAgentRunV1 } from './creativeStudioAgentRunHandoff';

const h = (character: string) => character.repeat(64);
const source = { sourceDigest: h('a'), sourceRevision: 7 } as const;
const sourceObject = Object.freeze({}); const sourceHistoryObject = Object.freeze({});
const witness = (overrides: Record<string, unknown> = {}) => ({ sourceObject, sourceHistoryObject, source, generation: 3, documentReplacementEpoch: 0, ...overrides });

async function fixture() {
  const brief = { version: CREATIVE_STUDIO_V1, kind: 'creative-studio-brief', objective: 'Introduce a quiet spring collection', audience: 'Returning customers', deliverable: 'A launch hero and social crop', hierarchy: ['Lead with the collection name'], requiredCopy: ['New spring collection'], constraints: ['Avoid hard sell language'], acceptanceCriteria: ['The collection name is legible', 'The call to action is clear'] } as const;
  const direction = { version: CREATIVE_STUDIO_V1, kind: 'creative-direction', direction: 'Soft editorial arrival', rationale: 'Use a calm, generous composition with one clear focal point', hierarchy: ['Collection name first'], referenceDigests: [] } as const;
  const briefDigest = await digestCreativeStudioArtifactV1(brief); const directionDigest = await digestCreativeStudioArtifactV1(direction);
  const candidate = { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-spec', briefDigest, brandPolicyDigest: null, referenceBoardDigest: h('b'), source, directionDigest, canvasWidth: 1600, canvasHeight: 900, layout: CREATIVE_STUDIO_SYSTEM_PRESETS_V1['editorial-hero'].layout, elements: [] } as const;
  const candidateDigest = await digestCreativeStudioArtifactV1(candidate); const materializationDigest = h('d'); const previewDigest = h('c');
  const artifact = { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact', candidateDigest, materializationDigest, source, previewDigest, previewWidth: 400, previewHeight: 225, previewByteLength: 1_000 } as const;
  const unsignedEvidence = { version: STUDIO_EVIDENCE_V1, sourceDigest: source.sourceDigest, sourceRevision: source.sourceRevision, briefDigest, brandDigest: null, referenceDigest: h('b'), directionDigest, candidateDigest, materializationDigest, previewDigest, images: [{ role: 'full', cropOrdinal: null, digest: h('1'), width: 400, height: 225, byteLength: 1 }, { role: 'before', cropOrdinal: null, digest: h('2'), width: 400, height: 225, byteLength: 1 }, { role: 'diff', cropOrdinal: null, digest: h('3'), width: 400, height: 225, byteLength: 1 }], qa: { classes: [{ id: 'text', complete: true, status: 'pass' }, { id: 'contrast', complete: true, status: 'pass' }, { id: 'palette', complete: true, status: 'pass' }, { id: 'font', complete: true, status: 'pass' }, { id: 'safe-area', complete: true, status: 'pass' }] }, authority: 'read-only' as const };
  const evidenceDigest = await digestCanonicalJson(unsignedEvidence, AUTOMATION_CORE_BUDGETS.parser, { domain: STUDIO_EVIDENCE_V1 }); const evidencePack = { ...unsignedEvidence, digest: evidenceDigest } as const;
  const decision = { version: CREATIVE_STUDIO_V1, kind: 'studio-decision', candidateDigest, materializationDigest, previewDigest, evidenceDigest, rationale: 'The reviewer selected this direction', accepted: true } as const;
  const decisionDigest = await digestCreativeStudioArtifactV1(decision);
  const receipt = { version: CREATIVE_STUDIO_V1, kind: 'studio-receipt', briefDigest, source, generation: 3, candidateDigest, materializationDigest, previewDigest, evidenceDigest, decisionDigest, materializerVersion: 'creative-studio-materializer-v1', mappingVersion: 'creative-studio-materialization-mapping-v1', publicationKind: 'new-unsaved-editable-tab', revision: 1, outcome: 'selected' } as const;
  const session = { version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: 'selected', briefDigest, source, generation: 3, candidateDigests: [candidateDigest], selectedCandidateDigest: candidateDigest, publishedReceiptDigest: null } as const;
  return { session, brief, direction, candidate, artifact, decision, receipt, evidencePack };
}

describe('creativeStudioAgentRunHandoff', () => {
  it('compiles a deterministic, bounded UTF-16 draft without source material', () => {
    const input = { brief: { version: CREATIVE_STUDIO_V1, kind: 'creative-studio-brief', objective: 'A considered creative objective '.repeat(16).trim(), audience: 'Audience', deliverable: 'Deliverable', hierarchy: [], requiredCopy: [], constraints: [], acceptanceCriteria: [] }, direction: { version: CREATIVE_STUDIO_V1, kind: 'creative-direction', direction: 'Direction...', rationale: 'Strategy', hierarchy: [], referenceDigests: [] } };
    const first = compileCreativeStudioAgentRunDraftV1(input); expect(first).toBe(compileCreativeStudioAgentRunDraftV1(input)); expect(first).toContain('Direction: Direction…'); expect(first?.length).toBeLessThanOrEqual(CREATIVE_STUDIO_AGENT_RUN_DRAFT_CHAR_CAP);
    expect(compileCreativeStudioAgentRunDraftV1({ ...input, brief: { ...input.brief, objective: '😀'.repeat(300) } })).toBeNull();
  });

  it('binds exact evidence/materialization/preview/receipt lineage before publishing once then focusing', async () => {
    const evidence = await fixture(); const order: string[] = []; const publishDraft = vi.fn((text: string) => { order.push(`publish:${text.slice(0, 20)}`); }); const openWorkspace = vi.fn(() => { order.push('open'); });
    await expect(handoffCreativeStudioDecisionToAgentRunV1(evidence, { readCurrentSource: () => witness(), isAgentRunLocked: () => false, publishDraft, openWorkspace })).resolves.toMatchObject({ code: 'draft-published' });
    expect(publishDraft).toHaveBeenCalledTimes(1); expect(openWorkspace).toHaveBeenCalledTimes(1); expect(order[0]).toMatch(/^publish:/u); expect(order[1]).toBe('open');
    const rehashedEvidence = async (changes: Record<string, unknown>) => { const { digest: _digest, ...unsigned } = { ...evidence.evidencePack, ...changes }; return { ...unsigned, digest: await digestCanonicalJson(unsigned, AUTOMATION_CORE_BUDGETS.parser, { domain: STUDIO_EVIDENCE_V1 }) }; };
    for (const altered of [{ artifact: { ...evidence.artifact, materializationDigest: h('e') } }, { decision: { ...evidence.decision, previewDigest: h('e') } }, { evidencePack: { ...evidence.evidencePack, digest: h('e') } }, { evidencePack: await rehashedEvidence({ brandDigest: h('e') }) }, { evidencePack: await rehashedEvidence({ referenceDigest: h('e') }) }, { receipt: { ...evidence.receipt, materializerVersion: 'wrong' } }, { receipt: { ...evidence.receipt, outcome: 'published' } }]) await expect(handoffCreativeStudioDecisionToAgentRunV1({ ...evidence, ...altered }, { readCurrentSource: () => witness(), isAgentRunLocked: () => false, publishDraft })).resolves.not.toMatchObject({ code: 'draft-published' });
  });

  it('queues a brief instead of overwriting a pending or mounted composer draft, and never publishes', async () => {
    // AX5: every locked case queues; the mailbox draft is never overwritten
    // and the composer text is never replaced. Queueing starts nothing — the
    // only calls here are the seam's, and publishDraft stays untouched.
    const evidence = await fixture(); const publishDraft = vi.fn(); const queueBrief = vi.fn((_input: Readonly<{ origin: 'creative-studio'; goalText: string }>) => Object.freeze({ ok: true as const, position: 2 })); const original = useAgentWorkspaceGoalDraftStore.getState(); const workspaceOriginal = useAgentWorkspaceStore.getState();
    try {
      useAgentWorkspaceGoalDraftStore.setState({ pending: { goalText: 'Existing unsent draft', seq: 1 }, composerOccupied: false });
      await expect(handoffCreativeStudioDecisionToAgentRunV1(evidence, { readCurrentSource: () => witness(), publishDraft, queueBrief })).resolves.toMatchObject({ code: 'brief-queued', position: 2 });
      useAgentWorkspaceGoalDraftStore.setState({ pending: null, composerOccupied: true });
      await expect(handoffCreativeStudioDecisionToAgentRunV1(evidence, { readCurrentSource: () => witness(), publishDraft, queueBrief })).resolves.toMatchObject({ code: 'brief-queued', position: 2 });
      useAgentWorkspaceGoalDraftStore.setState({ pending: null, composerOccupied: false });
      useAgentWorkspaceStore.setState({ liveRunGuard: true });
      await expect(handoffCreativeStudioDecisionToAgentRunV1(evidence, { readCurrentSource: () => witness(), publishDraft, queueBrief })).resolves.toMatchObject({ code: 'brief-queued', position: 2 });
      expect(publishDraft).not.toHaveBeenCalled();
      expect(queueBrief).toHaveBeenCalledTimes(3);
      expect(queueBrief.mock.calls[0]![0]).toMatchObject({ origin: 'creative-studio' });
      expect(queueBrief.mock.calls[0]![0].goalText).toContain('Objective: Introduce a quiet spring collection');
    } finally { useAgentWorkspaceGoalDraftStore.setState({ pending: original.pending, composerOccupied: original.composerOccupied }); useAgentWorkspaceStore.setState({ liveRunGuard: workspaceOriginal.liveRunGuard }); }
  });

  it("keeps resume-required's original meaning for the case the inbox cannot accept", async () => {
    const evidence = await fixture(); const publishDraft = vi.fn(); const queueBrief = vi.fn(() => Object.freeze({ ok: false as const })); const original = useAgentWorkspaceGoalDraftStore.getState();
    try {
      useAgentWorkspaceGoalDraftStore.setState({ pending: { goalText: 'Existing unsent draft', seq: 1 }, composerOccupied: false });
      await expect(handoffCreativeStudioDecisionToAgentRunV1(evidence, { readCurrentSource: () => witness(), publishDraft, queueBrief })).resolves.toEqual({ code: 'resume-required' });
      // A throwing queue seam also fails closed to the same refusal.
      await expect(handoffCreativeStudioDecisionToAgentRunV1(evidence, { readCurrentSource: () => witness(), publishDraft, queueBrief: () => { throw new Error('storage gone'); } })).resolves.toEqual({ code: 'resume-required' });
      expect(publishDraft).not.toHaveBeenCalled();
    } finally { useAgentWorkspaceGoalDraftStore.setState({ pending: original.pending, composerOccupied: original.composerOccupied }); }
  });

  it('rejects source, generation, source-history, and replacement-epoch drift during the async evidence digest', async () => {
    const evidence = await fixture();
    for (const changed of [witness({ source: { ...source, sourceRevision: 8 } }), witness({ generation: 4 }), witness({ sourceHistoryObject: Object.freeze({}) }), witness({ documentReplacementEpoch: 1 })]) { let call = 0; await expect(handoffCreativeStudioDecisionToAgentRunV1(evidence, { readCurrentSource: () => (++call === 1 ? witness() : changed), isAgentRunLocked: () => false, publishDraft: vi.fn() })).resolves.toEqual({ code: 'source-stale' }); }
  });

  it('only changes the mailbox and focus request, never a plan, run, history, or document revision', async () => {
    const evidence = await fixture(); const workspaceBefore = useAgentWorkspaceStore.getState(); const mailboxBefore = useAgentWorkspaceGoalDraftStore.getState(); const editorBefore = useEditorStore.getState();
    try { useAgentWorkspaceGoalDraftStore.setState({ pending: null, composerOccupied: false }); useAgentWorkspaceStore.setState({ open: false, liveRunGuard: false }); const focusBefore = useAgentWorkspaceStore.getState().focusRequest; await expect(handoffCreativeStudioDecisionToAgentRunV1(evidence, { readCurrentSource: () => witness() })).resolves.toMatchObject({ code: 'draft-published' }); expect(useAgentWorkspaceGoalDraftStore.getState().pending?.goalText).toContain('Objective:'); expect(useAgentWorkspaceStore.getState().focusRequest).toBe(focusBefore + 1); expect(useEditorStore.getState().history).toBe(editorBefore.history); expect(useEditorStore.getState().document).toBe(editorBefore.document); } finally { useAgentWorkspaceGoalDraftStore.setState({ pending: mailboxBefore.pending, composerOccupied: mailboxBefore.composerOccupied }); useAgentWorkspaceStore.setState({ open: workspaceBefore.open, focusRequest: workspaceBefore.focusRequest, liveRunGuard: workspaceBefore.liveRunGuard }); }
  });

  it('fails closed for hostile descriptors, Proxy runtime, forbidden paths/bytes, and records partial open failure truthfully', async () => {
    const evidence = await fixture(); const publishDraft = vi.fn(); const accessor = Object.create(null) as Record<string, unknown>; Object.defineProperty(accessor, 'session', { enumerable: true, get: () => evidence.session }); for (const key of ['brief', 'direction', 'candidate', 'artifact', 'decision', 'receipt', 'evidencePack']) Object.defineProperty(accessor, key, { enumerable: true, value: evidence[key as keyof typeof evidence] });
    await expect(handoffCreativeStudioDecisionToAgentRunV1(accessor as never, { readCurrentSource: () => witness(), publishDraft })).resolves.toEqual({ code: 'invalid-input' }); await expect(handoffCreativeStudioDecisionToAgentRunV1(evidence, new Proxy({ readCurrentSource: () => witness() }, { get: () => { throw new Error('hostile'); } }) as never)).resolves.toEqual({ code: 'invalid-input' });
    for (const unsafe of ['See ./hidden\u200b/path.pdf', 'Use source.heic', 'Load campaign.cube', 'Open assets/private-source', 'Fetch s3://private-bucket/source.raw', 'Use /private/source', String.raw`Open \\server\share`, 'Read urn:uuid:123e4567-e89b-12d3-a456-426614174000', 'Reference 123e4567-e89b-12d3-a456-426614174000', 'ID 01ARZ3NDEKTSV4RRFFQ69G5FAV', 'UklGRABCD1234567890123456789', 'payload = iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB']) expect(compileCreativeStudioAgentRunDraftV1({ brief: { ...evidence.brief, objective: unsafe }, direction: evidence.direction })).toBeNull(); await expect(handoffCreativeStudioDecisionToAgentRunV1(evidence, { readCurrentSource: () => witness(), isAgentRunLocked: () => false, publishDraft, openWorkspace: () => { throw new Error('focus unavailable'); } })).resolves.toMatchObject({ code: 'draft-published-open-failed' }); expect(publishDraft).toHaveBeenCalledTimes(1);
  });

  it('has no static Agent Run workspace or provider dependency', () => {
    const sourceText = readFileSync(fileURLToPath(new URL('./creativeStudioAgentRunHandoff.ts', import.meta.url)), 'utf8');
    expect(sourceText).not.toContain(
      'ui/automation/agentRun/AgentRunWorkspace',
    );
    // AX5 converted the blanket `automation/agent/` ban to what it always
    // meant: no STATIC link. The one allowed reference is the on-gesture
    // dynamic import of the brief pump — pinned to exactly one occurrence,
    // in `await import(...)` form, so a hoisted `import ... from` would fail
    // both assertions below.
    expect(sourceText).not.toMatch(/from ['"][^'"]*automation\/agent\/[^'"]*['"]/u);
    expect(sourceText.match(/automation\/agent\//gu)?.length).toBe(1);
    expect(sourceText).toContain("await import('@/lib/automation/agent/brief/agentBriefPump')");
    expect(sourceText).not.toMatch(/from ['"][^'"]*provider[^'"]*['"]/u);
  });
});
