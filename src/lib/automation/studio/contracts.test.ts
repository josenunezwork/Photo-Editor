import { describe, expect, it } from 'vitest';
import {
  CREATIVE_STUDIO_V1,
  canonicalCreativeStudioArtifactV1,
  digestCreativeStudioArtifactV1,
  parseCreativeStudioBriefV1,
  parseCreativeStudioSessionV1,
  parseDesignCandidateSpecV1,
  parseReferenceBoardV1,
  transitionCreativeStudioSessionV1,
} from './contracts';
import { consumeStudioPublicationActivationV1, createStudioPublicationActivationV1, mintStudioReviewedSelectionV1, parseStudioPublicationActivationV1, verifyStudioPublicationActivationV1 } from './publicationActivation';

const digest = (letter: string) => letter.repeat(64);
const source = { sourceDigest: digest('a'), sourceRevision: 4 } as const;
const brief = {
  version: CREATIVE_STUDIO_V1, kind: 'creative-studio-brief', objective: 'Launch a local spring campaign', audience: 'People who enjoy printed photography', deliverable: 'Digital campaign poster',
  hierarchy: ['Headline', 'Image', 'Call to action'], requiredCopy: ['Open Studio'], constraints: ['Use high contrast'], acceptanceCriteria: ['Readable at phone size'],
} as const;
const candidate = {
  version: CREATIVE_STUDIO_V1, kind: 'design-candidate-spec', briefDigest: digest('b'), brandPolicyDigest: null, referenceBoardDigest: digest('c'), source, directionDigest: digest('d'), canvasWidth: 1200, canvasHeight: 1500,
  elements: [{ role: 'headline', x: 60, y: 72, width: 900, height: 180, textSource: 'brief-objective', palette: 'neutral-light', emphasis: 'strong', preset: 'editorial' }],
} as const;
const sourceObject = {};
const runtime = { sourceObject, source, generation: 7, readCurrentSource: () => ({ sourceObject, source, generation: 7 }) } as const;

describe('Creative Studio V1 contracts', () => {
  it('strictly parses detached data-only artifacts and canonicalizes key order', async () => {
    const parsed = parseCreativeStudioBriefV1(brief);
    expect(parsed).toEqual(brief); expect(Object.isFrozen(parsed)).toBe(true);
    expect(parseCreativeStudioBriefV1({ ...brief, path: '/private/image.png' })).toBeNull();
    expect(parseCreativeStudioBriefV1({ ...brief, objective: 'x\u0000y' })).toBeNull();
    expect(canonicalCreativeStudioArtifactV1({ ...brief, audience: brief.audience })).toBe(canonicalCreativeStudioArtifactV1(brief));
    await expect(digestCreativeStudioArtifactV1(brief)).resolves.toMatch(/^[a-f0-9]{64}$/u);
  });

  it('keeps every max-sized parsed artifact within the canonical digest budget', async () => {
    const item = 'x'.repeat(1_024);
    const maximum = { ...brief, objective: 'y'.repeat(4_096), audience: item, deliverable: item, hierarchy: Array.from({ length: 12 }, () => item), requiredCopy: Array.from({ length: 12 }, () => item), constraints: Array.from({ length: 12 }, () => item), acceptanceCriteria: Array.from({ length: 12 }, () => item) };
    expect(parseCreativeStudioBriefV1(maximum)).not.toBeNull();
    await expect(digestCreativeStudioArtifactV1(maximum)).resolves.toMatch(/^[a-f0-9]{64}$/u);
  });

  it('rejects aliases, handles, unknown properties, invalid colors, and out-of-range geometry', () => {
    const shared = ['Headline'];
    const detached = parseCreativeStudioBriefV1({ ...brief, hierarchy: shared, requiredCopy: shared });
    expect(detached?.hierarchy).not.toBe(shared);
    expect(detached?.requiredCopy).not.toBe(shared);
    expect(parseReferenceBoardV1({ version: CREATIVE_STUDIO_V1, kind: 'reference-board', references: [{ digest: digest('e'), role: 'mood', summary: 'soft light', width: 400, height: 400, localId: 'layer-1' }] })).toBeNull();
    expect(parseDesignCandidateSpecV1({ ...candidate, elements: [{ ...candidate.elements[0], x: 100_001 }] })).toBeNull();
    expect(parseDesignCandidateSpecV1({ ...candidate, elements: [{ ...candidate.elements[0], parameter: 'run-command' }] })).toBeNull();
    expect(parseDesignCandidateSpecV1({ ...candidate, elements: [{ ...candidate.elements[0], textSource: 'https://example.invalid' }] })).toBeNull();
  });

  it('only permits forward session transitions and enforces selected/published invariants', () => {
    const session = parseCreativeStudioSessionV1({ version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: 'briefing', briefDigest: digest('b'), source, generation: 7, candidateDigests: [], selectedCandidateDigest: null, publishedReceiptDigest: null });
    expect(session).not.toBeNull();
    const directions = transitionCreativeStudioSessionV1(session!, 'directions', {});
    expect(directions?.phase).toBe('directions');
    expect(transitionCreativeStudioSessionV1(session!, 'published', {})).toBeNull();
    expect(parseCreativeStudioSessionV1({ ...session!, phase: 'selected' })).toBeNull();
    expect(parseCreativeStudioSessionV1({ ...session!, phase: 'directions', selectedCandidateDigest: digest('d') })).toBeNull();
  });

  it('refuses cyclic task graphs before orchestration can interpret them', () => {
    expect(() => canonicalCreativeStudioArtifactV1({ version: CREATIVE_STUDIO_V1, kind: 'studio-task-graph', tasks: [
      { task: 'draft-direction', status: 'pending', subjectDigest: digest('1'), dependsOn: [digest('2')] },
      { task: 'render-candidate', status: 'pending', subjectDigest: digest('2'), dependsOn: [digest('1')] },
    ] })).toThrow('Invalid Creative Studio V1 artifact.');
  });

  async function reviewedFixture() {
    const candidateDigest = await digestCreativeStudioArtifactV1(candidate);
    const artifact = { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact', candidateDigest, source, previewDigest: digest('f'), previewWidth: 1000, previewHeight: 1000, previewByteLength: 200_000 } as const;
    const session = { version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: 'review', briefDigest: digest('b'), source, generation: 7, candidateDigests: [candidateDigest], selectedCandidateDigest: null, publishedReceiptDigest: null } as const;
    const decision = { version: CREATIVE_STUDIO_V1, kind: 'studio-decision', candidateDigest, rationale: 'Human selected this direction', accepted: true } as const;
    const selection = await mintStudioReviewedSelectionV1({ runtime, session, decision, candidate, artifact });
    return { artifact, session, decision, selection };
  }

  it('requires an in-memory reviewed selection and a checked new-document witness', async () => {
    const { artifact, selection } = await reviewedFixture();
    expect(selection).not.toBeNull();
    const created = await createStudioPublicationActivationV1({ reviewedSelection: selection!, nowMs: 1_000, lifetimeMs: 60_000 });
    expect(created).not.toBeNull();
    expect(await verifyStudioPublicationActivationV1(created!.activation)).toEqual(created!.activation);
    expect(parseStudioPublicationActivationV1({ ...created!.activation, localHandle: {} })).toBeNull();
    const decisionDigest = await digestCreativeStudioArtifactV1({ version: CREATIVE_STUDIO_V1, kind: 'studio-decision', candidateDigest: artifact.candidateDigest, rationale: 'Human selected this direction', accepted: true });
    const receipt = { version: CREATIVE_STUDIO_V1, kind: 'studio-receipt', briefDigest: digest('b'), source, candidateDigest: artifact.candidateDigest, previewDigest: artifact.previewDigest, decisionDigest, outcome: 'published' } as const;
    const publish = { publishAsNewEditableDocument: async () => ({ sourceObject, source, generation: 7, newDocumentObject: {}, newDocumentRevision: 0, newDocumentDirty: true as const, newDocumentSaved: false as const, newDocumentEditable: true as const, receipt }) };
    await expect(consumeStudioPublicationActivationV1({ token: created!.token, activation: created!.activation, nowMs: 1_001, publish })).resolves.toEqual({ code: 'published', receipt });
    await expect(consumeStudioPublicationActivationV1({ token: created!.token, activation: created!.activation, nowMs: 1_002, publish })).resolves.toEqual({ code: 'activation-used' });
  });

  it('fails closed for stale source, expiry, tampering, or candidate/preview drift', async () => {
    const { selection } = await reviewedFixture();
    const created = await createStudioPublicationActivationV1({ reviewedSelection: selection!, nowMs: 1_000, lifetimeMs: 1 });
    const publish = { publishAsNewEditableDocument: async () => null };
    await expect(consumeStudioPublicationActivationV1({ token: created!.token, activation: { ...created!.activation, previewDigest: digest('0') }, nowMs: 1_000, publish })).resolves.toEqual({ code: 'activation-invalid' });
    await expect(consumeStudioPublicationActivationV1({ token: created!.token, activation: created!.activation, nowMs: 1_002, publish })).resolves.toEqual({ code: 'activation-used' });
    expect(await createStudioPublicationActivationV1({ reviewedSelection: selection!, nowMs: 1_000, lifetimeMs: 1 })).toBeNull();
    const expiryFixture = await reviewedFixture(); const expired = await createStudioPublicationActivationV1({ reviewedSelection: expiryFixture.selection!, nowMs: 1_000, lifetimeMs: 1 });
    await expect(consumeStudioPublicationActivationV1({ token: expired!.token, activation: expired!.activation, nowMs: 1_002, publish })).resolves.toEqual({ code: 'activation-expired' });
  });

  it('rejects forged reviewed selections, stale runtime bindings, and arbitrary publish success', async () => {
    expect(await createStudioPublicationActivationV1({ reviewedSelection: {} as never, nowMs: 0, lifetimeMs: 1 })).toBeNull();
    const { artifact, session, decision } = await reviewedFixture();
    const original = {}; let live = { sourceObject: original, source, generation: 7 };
    const staleRuntime = { sourceObject: original, source, generation: 7, readCurrentSource: () => live };
    const selection = await mintStudioReviewedSelectionV1({ runtime: staleRuntime, session, decision, candidate, artifact });
    live = { sourceObject: {}, source, generation: 8 };
    expect(await createStudioPublicationActivationV1({ reviewedSelection: selection!, nowMs: 0, lifetimeMs: 1 })).toBeNull();
    const fresh = await reviewedFixture(); const created = await createStudioPublicationActivationV1({ reviewedSelection: fresh.selection!, nowMs: 0, lifetimeMs: 60_000 });
    const arbitrary = { publishAsNewEditableDocument: async () => ({ sourceObject, source, generation: 7, newDocumentObject: {}, newDocumentRevision: 1, newDocumentDirty: true, newDocumentSaved: false, newDocumentEditable: true, receipt: { version: CREATIVE_STUDIO_V1, kind: 'studio-receipt', briefDigest: digest('b'), source, candidateDigest: fresh.artifact.candidateDigest, previewDigest: fresh.artifact.previewDigest, decisionDigest: digest('9'), outcome: 'published' } } as const) };
    await expect(consumeStudioPublicationActivationV1({ token: created!.token, activation: created!.activation, nowMs: 1, publish: arbitrary })).resolves.toEqual({ code: 'publish-failed' });
  });
});
