/**
 * Candidate-only probe. Test-only, separately bundled, never shipped.
 *
 * `fixtureProbe.ts` is bundled against BOTH artifact sources, so it may only
 * touch APIs that exist in both. The candidate's new context writers —
 * `saveProjectDirectionWithExampleV1`, which emits the `context-owned-preview`
 * claim and the `lifecycle` row — do not exist at the compatible rollback
 * revision, so importing them there would fail the rollback probe's build.
 * They live here, in an entry only the candidate artifact ever loads.
 */
import { pngFixture } from '@/lib/referenceImages/testFixtures';
import { sha256Blob } from '@/lib/automation/core/digest';
import { saveProjectDirectionWithExampleV1 } from '@/lib/library/creativeContinuityDb';
import type { CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { inspect } from './fixtureProbe';

const projectId = 'project-1';

/**
 * Save one named direction together with the preview it owns, through the
 * candidate's own production API. Writes a `context-record`, its
 * `context-owned-preview` claim, and the `lifecycle` row.
 */
export async function saveOwnedDirection(expectedProjectRevision: number) {
  const preview = pngFixture();
  const previewDigest = await sha256Blob(preview);
  const example: CreativeProjectExampleV1 = { version: 'creative-project-example-v1', id: 'candidate-owned-example', projectId,
    assignmentId: null, sourceDigest: 'd'.repeat(64), sourceGeneration: 1, candidateId: 'candidate-owned',
    treatment: { templateId: 'temperature-v1', temperaturePermille: 140 }, previewDigest, createdAt: 3 };
  const result = await saveProjectDirectionWithExampleV1({ projectId, id: 'candidate-owned-direction', assignmentId: null,
    expectedProjectRevision, expectedRevision: null,
    payload: { version: 'project-context-payload-v1', scope: 'project', kind: 'direction', property: 'temperature',
      name: 'Owned warmth', reference: { exampleId: example.id, previewDigest } } }, example, preview);
  return { result, snapshot: await inspect() };
}
