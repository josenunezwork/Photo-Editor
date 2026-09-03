import { describe, expect, it } from 'vitest';
import { CREATIVE_STUDIO_V1 } from '@/lib/automation/studio/contracts';
import { parseCreativeStudioIntakeV1, studioUpstreamFreshnessV1 } from './localIntake';

const d = 'a'.repeat(64);
const intake = () => ({ brief: { version: CREATIVE_STUDIO_V1, kind: 'creative-studio-brief', objective: 'Sell', audience: 'Designers', deliverable: 'Poster', hierarchy: ['headline'], requiredCopy: ['hello'], constraints: ['clean'], acceptanceCriteria: ['legible'] }, brandPolicy: null, referenceBoard: { version: CREATIVE_STUDIO_V1, kind: 'reference-board', references: [{ digest: d, role: 'mood', summary: 'quiet', width: 10, height: 10 }] }, directions: [{ version: CREATIVE_STUDIO_V1, kind: 'creative-direction', direction: 'Quiet', rationale: 'Careful', hierarchy: ['headline'], referenceDigests: [d] }] });
describe('Creative Studio local intake', () => {
  it('admits only closed artifacts and rejects authority-shaped keys', () => { expect(parseCreativeStudioIntakeV1(intake())).not.toBeNull(); expect(parseCreativeStudioIntakeV1({ ...intake(), documentId: 'no' })).toBeNull(); expect(parseCreativeStudioIntakeV1({ ...intake(), directions: [{ ...intake().directions[0], providerTranscript: 'no' }] })).toBeNull(); });
  it('does not invoke hostile getters and refuses invalid non-null brand policies', () => { const hostile = intake(); Object.defineProperty(hostile, 'brief', { enumerable: true, get: () => { throw new Error('getter'); } }); expect(parseCreativeStudioIntakeV1(hostile)).toBeNull(); expect(parseCreativeStudioIntakeV1({ ...intake(), brandPolicy: {} })).toBeNull(); });
  it('marks upstream change stale without deleting a record', () => { const current = { source: { sourceDigest: d, sourceRevision: 1 }, briefDigest: d, brandPolicyDigest: null, referenceBoardDigest: d, directionDigest: d }; expect(studioUpstreamFreshnessV1(current, { ...current, source: { sourceDigest: d, sourceRevision: 2 } })).toEqual({ stale: true, reason: 'source-revision' }); });
});
