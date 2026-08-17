import { describe, expect, it, vi } from 'vitest';
import { createCreativeStudioCoordinatorV1 } from './creativeStudioCoordinator';
import { CREATIVE_STUDIO_V1, digestCreativeStudioArtifactV1, type CreativeDirectionV1, type StudioDigest, type StudioRuntimeSourceV1 } from '@/lib/automation/studio';
import { createSystemPresetCandidateSpecV1 } from '@/lib/automation/studio/candidates';

const hex = (char: string) => char.repeat(64) as StudioDigest;
const source = { sourceDigest: hex('a'), sourceRevision: 2 } as const;

async function setup() {
  const sourceObject = {};
  let runtime: StudioRuntimeSourceV1 = { sourceObject, source, generation: 9 };
  const directions = await Promise.all(['Editorial', 'Poster', 'Quiet'].map(async (direction) => ({ version: CREATIVE_STUDIO_V1, kind: 'creative-direction', direction, rationale: `${direction} direction`, hierarchy: ['Headline'], referenceDigests: [] } as CreativeDirectionV1)));
  const directionDigests = await Promise.all(directions.map(digestCreativeStudioArtifactV1));
  const candidates = (['editorial-hero', 'asymmetric-poster', 'minimal-quote'] as const).map((preset, index) => createSystemPresetCandidateSpecV1({ briefDigest: hex('b'), brandPolicyDigest: null, referenceBoardDigest: hex('c'), source, directionDigest: directionDigests[index]!, preset, canvasWidth: 1200, canvasHeight: 1500 }));
  const render = vi.fn(async ({ spec }: { spec: typeof candidates[number] }) => ({ version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact' as const, candidateDigest: await digestCreativeStudioArtifactV1(spec), source, previewDigest: hex('d'), previewWidth: 512, previewHeight: 512, previewByteLength: 100 }));
  const coordinator = createCreativeStudioCoordinatorV1({ runtime: { ...runtime, readCurrentSource: () => runtime }, renderPort: { readCurrentSource: () => runtime.source, render }, publishPort: { publishAsNewEditableDocument: vi.fn(async () => null) } });
  return { coordinator, directions, candidates, render, mutate: (next: StudioRuntimeSourceV1) => { runtime = next; } };
}

describe('Creative Studio coordinator', () => {
  it('requires a rendered review, explicit selection, and never retries uncertain publication', async () => {
    const subject = await setup();
    const rendered = await subject.coordinator.render({ briefDigest: hex('b'), directions: subject.directions, candidates: subject.candidates });
    expect(rendered.code).toBe('rendered');
    if (rendered.code !== 'rendered') return;
    expect(await subject.coordinator.publish(2)).toEqual({ code: 'not-selected' });
    const selected = await subject.coordinator.select({ candidateDigest: rendered.candidates[0]!.compiled.candidateDigest, rationale: 'Keep hierarchy and contrast.', nowMs: 1 });
    expect(selected.code).toBe('selected');
    expect(await subject.coordinator.publish(2)).toEqual({ code: 'publish-failed' });
    expect(await subject.coordinator.publish(3)).toEqual({ code: 'not-selected' });
  });

  it('refuses selection after exact runtime generation drift', async () => {
    const subject = await setup();
    const rendered = await subject.coordinator.render({ briefDigest: hex('b'), directions: subject.directions, candidates: subject.candidates });
    if (rendered.code !== 'rendered') throw new Error('Expected render.');
    subject.mutate({ sourceObject: {}, source, generation: 10 });
    await expect(subject.coordinator.select({ candidateDigest: rendered.candidates[0]!.compiled.candidateDigest, rationale: 'Keep type.', nowMs: 1 })).resolves.toEqual({ code: 'source-stale' });
  });
});
