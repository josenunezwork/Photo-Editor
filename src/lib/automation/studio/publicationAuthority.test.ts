import { describe, expect, it } from 'vitest';
import { digestCreativeStudioArtifactV1 } from './contracts';
import { compileExactCreativeStudioCandidateV1, createSystemPresetCandidateSpecV1 } from './candidates/compiler';
import { buildStudioEvidencePackV1, createStudioEvidenceCaptureV1 } from './evidence';
import { beginStudioPublicationPersistenceAttemptV1, digestStudioSourceRgba8V1, issueReviewedStudioPublicationGrantV1, reserveReviewedStudioPublicationV1, settleStudioPublicationPersistenceAttemptV1 } from './publicationAuthority';
import { captureCanvasStudioHumanSelectionV1, captureCanvasStudioPublicationPostconditionV1, issueCanvasStudioPublicationReceiptV1 } from '@/ui/canvas/studioPublicationIssuer';

const png = () => new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWP4z8DwHwAFAAH/e+m+7wAAAABJRU5ErkJggg==', 'base64'));
const d = (x: string) => x.repeat(64);

async function fixture() {
  const brief = { version: 'creative-studio-v1', kind: 'creative-studio-brief', objective: 'Launch', audience: 'Readers', deliverable: 'Poster', hierarchy: ['Headline'], requiredCopy: ['Copy'], constraints: ['Contrast'], acceptanceCriteria: ['Legible'] } as const;
  const references = { version: 'creative-studio-v1', kind: 'reference-board', references: [] } as const;
  const direction = { version: 'creative-studio-v1', kind: 'creative-direction', direction: 'Editorial', rationale: 'Clear', hierarchy: ['Headline'], referenceDigests: [] } as const;
  const [briefDigest, referenceDigest, directionDigest] = await Promise.all([digestCreativeStudioArtifactV1(brief), digestCreativeStudioArtifactV1(references), digestCreativeStudioArtifactV1(direction)]);
  const source = { sourceDigest: d('a'), sourceRevision: 1 } as const;
  const spec = createSystemPresetCandidateSpecV1({ briefDigest, brandPolicyDigest: null, referenceBoardDigest: referenceDigest, source, directionDigest, preset: 'editorial-hero', canvasWidth: 1, canvasHeight: 1 });
  const compiled = await compileExactCreativeStudioCandidateV1(direction, spec); if (!compiled) throw new Error('compile fixture');
  const previewDigest = await (await import('../core/digest')).sha256Bytes(png(), { domain: 'creative-studio-preview-v1' });
  const artifact = { version: 'creative-studio-v1', kind: 'design-candidate-artifact', candidateDigest: compiled.candidateDigest, materializationDigest: compiled.materializationDigest, source, previewDigest, previewWidth: 1, previewHeight: 1, previewByteLength: png().byteLength } as const;
  const cap = (role: 'full' | 'before' | 'diff') => ({ role, cropOrdinal: null, capture: createStudioEvidenceCaptureV1(png(), 1, 1, { candidateDigest: compiled.candidateDigest, role, cropOrdinal: null }) });
  const evidence = await buildStudioEvidencePackV1({ brief, brand: null, references, direction, spec, compiled, artifact, images: [cap('full'), cap('before'), cap('diff')], qa: { classes: [{ id: 'text', complete: true, status: 'pass' }, { id: 'contrast', complete: true, status: 'pass' }, { id: 'palette', complete: true, status: 'pass' }, { id: 'font', complete: true, status: 'pass' }, { id: 'safe-area', complete: true, status: 'pass' }] } });
  if (!evidence) throw new Error('evidence fixture');
  const decision = { version: 'creative-studio-v1', kind: 'studio-decision', candidateDigest: compiled.candidateDigest, materializationDigest: compiled.materializationDigest, previewDigest, evidenceDigest: evidence.digest, rationale: 'Approved', accepted: true } as const;
  const sourceObject = {}; const sourceHistoryObject = {};
  const runtime = { sourceObject, sourceHistoryObject, source, generation: 4, documentReplacementEpoch: 9, readCurrentSource: () => ({ sourceObject, sourceHistoryObject, source, generation: 4, documentReplacementEpoch: 9 }) };
  const session = { version: 'creative-studio-v1', kind: 'creative-studio-session', phase: 'selected', briefDigest, source, generation: 4, candidateDigests: [compiled.candidateDigest], selectedCandidateDigest: compiled.candidateDigest, publishedReceiptDigest: null } as const;
  return { session, brief, references, direction, spec, compiled, artifact, decision, evidence, runtime };
}

describe('Creative Studio publication authority', () => {
  it('frames source pixels and rejects malformed byte dimensions', async () => {
    expect(await digestStudioSourceRgba8V1(1, 1, new Uint8Array([0, 0, 0, 0]))).toMatch(/^[a-f0-9]{64}$/);
    expect(await digestStudioSourceRgba8V1(1, 1, new Uint8Array(3))).toBeNull();
  });
  it('claims once, reserves once, and bounds receipt persistence retries', async () => {
    const value = await fixture(); const selection = captureCanvasStudioHumanSelectionV1(value.session, value.runtime); const grant = await issueReviewedStudioPublicationGrantV1({ ...value, selection }); expect(grant).not.toBeNull();
    expect(reserveReviewedStudioPublicationV1(grant)).not.toBeNull();
    expect(reserveReviewedStudioPublicationV1(grant)).toBeNull();
    const second = await fixture(); const secondGrant = await issueReviewedStudioPublicationGrantV1({ ...second, selection: captureCanvasStudioHumanSelectionV1(second.session, second.runtime) }); const reservation = reserveReviewedStudioPublicationV1(secondGrant); expect(reservation).not.toBeNull();
    // No fake completion token exists before the real Canvas transaction tail
    // is co-located with its postcondition audit.
    expect(captureCanvasStudioPublicationPostconditionV1(reservation!)).toBeNull();
  });
  it('refuses accepted-false, source ABA, forged capabilities, and wrong receipts', async () => {
    const value = await fixture(); expect(await issueReviewedStudioPublicationGrantV1({ ...value, selection: captureCanvasStudioHumanSelectionV1(value.session, value.runtime), decision: { ...value.decision, accepted: false } })).toBeNull();
    const symbolic = { ...value, selection: captureCanvasStudioHumanSelectionV1(value.session, value.runtime) }; Object.defineProperty(symbolic, Symbol('extra'), { value: true }); expect(await issueReviewedStudioPublicationGrantV1(symbolic)).toBeNull();
    const accessor = { ...value, selection: captureCanvasStudioHumanSelectionV1(value.session, value.runtime) }; Object.defineProperty(accessor, 'session', { enumerable: true, get() { throw new Error('must not read'); } }); expect(await issueReviewedStudioPublicationGrantV1(accessor)).toBeNull();
    expect(await issueReviewedStudioPublicationGrantV1({ ...value, selection: captureCanvasStudioHumanSelectionV1(value.session, value.runtime), runtime: { ...value.runtime, readCurrentSource: () => ({ ...value.runtime.readCurrentSource(), sourceHistoryObject: {} }) } })).toBeNull();
    expect(reserveReviewedStudioPublicationV1(Object.freeze(Object.create(null)))).toBeNull();
    const grant = await issueReviewedStudioPublicationGrantV1({ ...value, selection: captureCanvasStudioHumanSelectionV1(value.session, value.runtime) }); const reservation = reserveReviewedStudioPublicationV1(grant); const postcondition = captureCanvasStudioPublicationPostconditionV1(reservation!); expect(postcondition).toBeNull();
  });
});
