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
import {
  consumeStudioPublicationActivationV1,
  createStudioPublicationActivationV1,
  parseStudioPublicationActivationV1,
  verifyStudioPublicationActivationV1,
} from './publicationActivation';

const digest = (letter: string) => letter.repeat(64);
const source = { sourceDigest: digest('a'), sourceRevision: 4 } as const;
const brief = {
  version: CREATIVE_STUDIO_V1, kind: 'creative-studio-brief', objective: 'Launch a local spring campaign', audience: 'People who enjoy printed photography', deliverable: 'Digital campaign poster',
  hierarchy: ['Headline', 'Image', 'Call to action'], requiredCopy: ['Open Studio'], constraints: ['Use high contrast'], acceptanceCriteria: ['Readable at phone size'],
} as const;
const candidate = {
  version: CREATIVE_STUDIO_V1, kind: 'design-candidate-spec', briefDigest: digest('b'), brandPolicyDigest: null, referenceBoardDigest: digest('c'), source, directionDigest: digest('d'), canvasWidth: 1200, canvasHeight: 1500,
  elements: [{ role: 'headline', x: 60, y: 72, width: 900, height: 180, values: [{ name: 'color', value: '#ffffff' }]}],
} as const;

describe('Creative Studio V1 contracts', () => {
  it('strictly parses detached data-only artifacts and canonicalizes key order', async () => {
    const parsed = parseCreativeStudioBriefV1(brief);
    expect(parsed).toEqual(brief); expect(Object.isFrozen(parsed)).toBe(true);
    expect(parseCreativeStudioBriefV1({ ...brief, path: '/private/image.png' })).toBeNull();
    expect(parseCreativeStudioBriefV1({ ...brief, objective: 'x\u0000y' })).toBeNull();
    expect(canonicalCreativeStudioArtifactV1({ ...brief, audience: brief.audience })).toBe(canonicalCreativeStudioArtifactV1(brief));
    await expect(digestCreativeStudioArtifactV1(brief)).resolves.toMatch(/^[a-f0-9]{64}$/u);
  });

  it('rejects aliases, handles, unknown properties, invalid colors, and out-of-range geometry', () => {
    const shared = ['Headline'];
    const detached = parseCreativeStudioBriefV1({ ...brief, hierarchy: shared, requiredCopy: shared });
    expect(detached?.hierarchy).not.toBe(shared);
    expect(detached?.requiredCopy).not.toBe(shared);
    expect(parseReferenceBoardV1({ version: CREATIVE_STUDIO_V1, kind: 'reference-board', references: [{ digest: digest('e'), role: 'mood', summary: 'soft light', width: 400, height: 400, localId: 'layer-1' }] })).toBeNull();
    expect(parseDesignCandidateSpecV1({ ...candidate, elements: [{ ...candidate.elements[0], x: 100_001 }] })).toBeNull();
    expect(parseDesignCandidateSpecV1({ ...candidate, elements: [{ ...candidate.elements[0], values: [{ name: 'color', value: Infinity }] }] })).toBeNull();
  });

  it('only permits forward session transitions and enforces selected/published invariants', () => {
    const session = parseCreativeStudioSessionV1({ version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: 'briefing', briefDigest: digest('b'), source, candidateDigests: [], selectedCandidateDigest: null, publishedReceiptDigest: null });
    expect(session).not.toBeNull();
    const directions = transitionCreativeStudioSessionV1(session!, 'directions', {});
    expect(directions?.phase).toBe('directions');
    expect(transitionCreativeStudioSessionV1(session!, 'published', {})).toBeNull();
    expect(parseCreativeStudioSessionV1({ ...session!, phase: 'selected' })).toBeNull();
  });

  it('refuses cyclic task graphs before orchestration can interpret them', () => {
    expect(() => canonicalCreativeStudioArtifactV1({ version: CREATIVE_STUDIO_V1, kind: 'studio-task-graph', tasks: [
      { task: 'draft-direction', status: 'pending', subjectDigest: digest('1'), dependsOn: [digest('2')] },
      { task: 'render-candidate', status: 'pending', subjectDigest: digest('2'), dependsOn: [digest('1')] },
    ] })).toThrow('Invalid Creative Studio V1 artifact.');
  });

  it('binds a human publication activation to exact candidate, preview, revision and single use', async () => {
    const candidateDigest = await digestCreativeStudioArtifactV1(candidate);
    const artifact = { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact', candidateDigest, source, previewDigest: digest('f'), previewWidth: 1000, previewHeight: 1000, previewByteLength: 200_000 } as const;
    const created = await createStudioPublicationActivationV1({ source, briefDigest: digest('b'), candidate, artifact }, 1_000, 60_000);
    expect(created).not.toBeNull();
    expect(await verifyStudioPublicationActivationV1(created!.activation)).toEqual(created!.activation);
    expect(parseStudioPublicationActivationV1({ ...created!.activation, localHandle: {} })).toBeNull();
    const publish = { publishAsNewEditableDocument: async () => ({ receiptDigest: digest('9') }) };
    await expect(consumeStudioPublicationActivationV1({ token: created!.token, activation: created!.activation, nowMs: 1_001, currentSource: source, publish })).resolves.toEqual({ code: 'published', receiptDigest: digest('9') });
    await expect(consumeStudioPublicationActivationV1({ token: created!.token, activation: created!.activation, nowMs: 1_002, currentSource: source, publish })).resolves.toEqual({ code: 'activation-used' });
  });

  it('fails closed for stale source, expiry, tampering, or candidate/preview drift', async () => {
    const candidateDigest = await digestCreativeStudioArtifactV1(candidate);
    const artifact = { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact', candidateDigest, source, previewDigest: digest('f'), previewWidth: 1000, previewHeight: 1000, previewByteLength: 200_000 } as const;
    expect(await createStudioPublicationActivationV1({ source, briefDigest: digest('b'), candidate: { ...candidate, source: { ...source, sourceRevision: 5 } }, artifact }, 0, 1)).toBeNull();
    const created = await createStudioPublicationActivationV1({ source, briefDigest: digest('b'), candidate, artifact }, 1_000, 1);
    const publish = { publishAsNewEditableDocument: async () => ({ receiptDigest: digest('9') }) };
    await expect(consumeStudioPublicationActivationV1({ token: created!.token, activation: { ...created!.activation, previewDigest: digest('0') }, nowMs: 1_000, currentSource: source, publish })).resolves.toEqual({ code: 'activation-invalid' });
    await expect(consumeStudioPublicationActivationV1({ token: created!.token, activation: created!.activation, nowMs: 1_002, currentSource: source, publish })).resolves.toEqual({ code: 'activation-expired' });
  });
});
