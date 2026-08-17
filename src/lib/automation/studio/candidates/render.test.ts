import { describe, expect, it, vi } from 'vitest';
import { CREATIVE_STUDIO_V1, digestCreativeStudioArtifactV1, type CreativeDirectionV1, type StudioDigest, type StudioSourceBindingV1 } from '../contracts';
import { compileCreativeStudioDirectionsV1, createSystemPresetCandidateSpecV1 } from './compiler';
import { renderCreativeStudioDirectionsReadOnlyV1 } from './render';

const digest = (char: string) => char.repeat(64) as StudioDigest;
const source = { sourceDigest: digest('a'), sourceRevision: 3 } as const;
const briefDigest = digest('b');

async function fixture() {
  const directions = await Promise.all(['Editorial', 'Asymmetric', 'Minimal'].map(async (direction) => Object.freeze({
    version: CREATIVE_STUDIO_V1, kind: 'creative-direction', direction, rationale: `${direction} rationale`, hierarchy: Object.freeze(['Headline']), referenceDigests: Object.freeze([]),
  }) as CreativeDirectionV1));
  const directionDigests = await Promise.all(directions.map(digestCreativeStudioArtifactV1));
  const names = ['editorial-hero', 'asymmetric-poster', 'minimal-quote'] as const;
  const candidates = names.map((preset, index) => createSystemPresetCandidateSpecV1({ briefDigest, brandPolicyDigest: null, referenceBoardDigest: digest('c'), source, directionDigest: directionDigests[index]!, preset, canvasWidth: 1200, canvasHeight: 1500 }));
  const compiled = await compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates });
  if (compiled.code !== 'compiled') throw new Error('Fixture did not compile.');
  return { candidates, compiled: compiled.candidates };
}

describe('Creative Studio read-only candidate render', () => {
  it('renders three directions sequentially with fixed 512px/350KB bounds and no authority', async () => {
    const { candidates, compiled } = await fixture();
    const calls: string[] = [];
    const render = vi.fn(async ({ spec, maxPreviewEdge, maxPreviewBytes }: { spec: typeof candidates[number]; maxPreviewEdge: number; maxPreviewBytes: number }) => {
      calls.push(spec.directionDigest);
      const candidateDigest = await digestCreativeStudioArtifactV1(spec);
      return { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact', candidateDigest, source, previewDigest: digest(String(calls.length)), previewWidth: maxPreviewEdge, previewHeight: maxPreviewEdge, previewByteLength: maxPreviewBytes } as const;
    });
    const result = await renderCreativeStudioDirectionsReadOnlyV1({ source, candidates: [0, 1, 2].map((index) => ({ compiled: compiled[index]!, spec: candidates[index]! })) as never, port: { readCurrentSource: () => source, render } });
    expect(result.code).toBe('rendered');
    expect(calls).toEqual(candidates.map((candidate) => candidate.directionDigest));
    expect(render).toHaveBeenCalledTimes(3);
    expect(render.mock.calls.every(([request]) => request.maxPreviewEdge === 512 && request.maxPreviewBytes === 350_000)).toBe(true);
  });

  it('refuses a stale source or an oversized preview without continuing', async () => {
    const { candidates, compiled } = await fixture();
    const stale = await renderCreativeStudioDirectionsReadOnlyV1({ source, candidates: [0, 1, 2].map((index) => ({ compiled: compiled[index]!, spec: candidates[index]! })) as never, port: { readCurrentSource: () => ({ ...source, sourceRevision: 4 }), render: vi.fn() } });
    expect(stale).toEqual({ code: 'source-stale' });
    const render = vi.fn(async ({ spec }: { spec: typeof candidates[number] }) => ({ version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact' as const, candidateDigest: await digestCreativeStudioArtifactV1(spec), source, previewDigest: digest('f'), previewWidth: 512, previewHeight: 512, previewByteLength: 350_001 }));
    const result = await renderCreativeStudioDirectionsReadOnlyV1({ source, candidates: [0, 1, 2].map((index) => ({ compiled: compiled[index]!, spec: candidates[index]! })) as never, port: { readCurrentSource: () => source, render } });
    expect(result).toEqual({ code: 'preview-over-budget' });
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('detects a source change after a disposable render before another branch may begin', async () => {
    const { candidates, compiled } = await fixture();
    let current: StudioSourceBindingV1 = source;
    const render = vi.fn(async ({ spec }: { spec: typeof candidates[number] }) => {
      current = { ...source, sourceRevision: 4 };
      return { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact' as const, candidateDigest: await digestCreativeStudioArtifactV1(spec), source, previewDigest: digest('f'), previewWidth: 512, previewHeight: 512, previewByteLength: 12 };
    });
    const result = await renderCreativeStudioDirectionsReadOnlyV1({ source, candidates: [0, 1, 2].map((index) => ({ compiled: compiled[index]!, spec: candidates[index]! })) as never, port: { readCurrentSource: () => current, render } });
    expect(result).toEqual({ code: 'restore-mismatch' });
    expect(render).toHaveBeenCalledTimes(1);
  });
});
