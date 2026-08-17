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
    const renderMaterialization = vi.fn(async ({ compiled: plan, maxPreviewEdge, maxPreviewBytes }: { compiled: typeof compiled[number]; maxPreviewEdge: number; maxPreviewBytes: number }) => {
      calls.push(plan.directionDigest);
      return { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact', candidateDigest: plan.candidateDigest, materializationDigest: plan.materializationDigest, source, previewDigest: digest(String(calls.length)), previewWidth: maxPreviewEdge, previewHeight: maxPreviewEdge, previewByteLength: maxPreviewBytes } as const;
    });
    const result = await renderCreativeStudioDirectionsReadOnlyV1({ source, candidates: [0, 1, 2].map((index) => ({ compiled: compiled[index]!, spec: candidates[index]! })) as never, port: { readCurrentSource: () => source, render: vi.fn(), renderMaterialization } });
    expect(result.code).toBe('rendered');
    expect(calls).toEqual(candidates.map((candidate) => candidate.directionDigest));
    expect(renderMaterialization).toHaveBeenCalledTimes(3);
    expect(renderMaterialization.mock.calls.every(([request]) => request.maxPreviewEdge === 512 && request.maxPreviewBytes === 350_000 && 'compiled' in request && !('spec' in request))).toBe(true);
    const firstRequest = renderMaterialization.mock.calls[0]![0] as { compiled: typeof compiled[number] };
    expect(firstRequest.compiled).not.toBe(compiled[0]);
    expect(firstRequest.compiled.steps.map((step) => step.kind)).toEqual(compiled[0]!.steps.map((step) => step.kind));
  });

  it('refuses a stale source or an oversized preview without continuing', async () => {
    const { candidates, compiled } = await fixture();
    const stale = await renderCreativeStudioDirectionsReadOnlyV1({ source, candidates: [0, 1, 2].map((index) => ({ compiled: compiled[index]!, spec: candidates[index]! })) as never, port: { readCurrentSource: () => ({ ...source, sourceRevision: 4 }), render: vi.fn(), renderMaterialization: vi.fn() } });
    expect(stale).toEqual({ code: 'source-stale' });
    const renderMaterialization = vi.fn(async ({ compiled: plan }: { compiled: typeof compiled[number] }) => ({ version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact' as const, candidateDigest: plan.candidateDigest, materializationDigest: plan.materializationDigest, source, previewDigest: digest('f'), previewWidth: 512, previewHeight: 512, previewByteLength: 350_001 }));
    const result = await renderCreativeStudioDirectionsReadOnlyV1({ source, candidates: [0, 1, 2].map((index) => ({ compiled: compiled[index]!, spec: candidates[index]! })) as never, port: { readCurrentSource: () => source, render: vi.fn(), renderMaterialization } });
    expect(result).toEqual({ code: 'preview-over-budget' });
    expect(renderMaterialization).toHaveBeenCalledTimes(1);
  });

  it('detects a source change after a disposable render before another branch may begin', async () => {
    const { candidates, compiled } = await fixture();
    let current: StudioSourceBindingV1 = source;
    const renderMaterialization = vi.fn(async ({ compiled: plan }: { compiled: typeof compiled[number] }) => {
      current = { ...source, sourceRevision: 4 };
      return { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact' as const, candidateDigest: plan.candidateDigest, materializationDigest: plan.materializationDigest, source, previewDigest: digest('f'), previewWidth: 512, previewHeight: 512, previewByteLength: 12 };
    });
    const result = await renderCreativeStudioDirectionsReadOnlyV1({ source, candidates: [0, 1, 2].map((index) => ({ compiled: compiled[index]!, spec: candidates[index]! })) as never, port: { readCurrentSource: () => current, render: vi.fn(), renderMaterialization } });
    expect(result).toEqual({ code: 'restore-mismatch' });
    expect(renderMaterialization).toHaveBeenCalledTimes(1);
  });

  it('never dispatches a malformed plan or accepts a preview bound to another plan', async () => {
    const { candidates, compiled } = await fixture();
    const renderMaterialization = vi.fn(async ({ compiled: plan }: { compiled: typeof compiled[number] }) => ({ version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact' as const, candidateDigest: plan.candidateDigest, materializationDigest: digest('e'), source, previewDigest: digest('f'), previewWidth: 512, previewHeight: 512, previewByteLength: 12 }));
    const malformed = { ...compiled[0]!, command: 'run-anything' };
    const malformedResult = await renderCreativeStudioDirectionsReadOnlyV1({ source, candidates: [{ compiled: malformed, spec: candidates[0]! }, { compiled: compiled[1]!, spec: candidates[1]! }, { compiled: compiled[2]!, spec: candidates[2]! }] as never, port: { readCurrentSource: () => source, render: vi.fn(), renderMaterialization } });
    expect(malformedResult).toEqual({ code: 'artifact-invalid' });
    expect(renderMaterialization).not.toHaveBeenCalled();
    const result = await renderCreativeStudioDirectionsReadOnlyV1({ source, candidates: [0, 1, 2].map((index) => ({ compiled: compiled[index]!, spec: candidates[index]! })) as never, port: { readCurrentSource: () => source, render: vi.fn(), renderMaterialization } });
    expect(result).toEqual({ code: 'artifact-invalid' });
  });

  it('returns only the verified plan when a render port mutates the caller clone during await', async () => {
    const { candidates, compiled } = await fixture();
    const callerClone = { ...compiled[0]!, layoutFrames: [...compiled[0]!.layoutFrames], steps: [...compiled[0]!.steps] } as { candidateDigest: StudioDigest } & typeof compiled[number];
    const renderMaterialization = vi.fn(async ({ compiled: plan }: { compiled: typeof compiled[number] }) => {
      callerClone.candidateDigest = digest('e');
      return { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact' as const, candidateDigest: plan.candidateDigest, materializationDigest: plan.materializationDigest, source, previewDigest: digest('f'), previewWidth: 512, previewHeight: 512, previewByteLength: 12 };
    });
    const result = await renderCreativeStudioDirectionsReadOnlyV1({ source, candidates: [{ compiled: callerClone, spec: candidates[0]! }, { compiled: compiled[1]!, spec: candidates[1]! }, { compiled: compiled[2]!, spec: candidates[2]! }] as never, port: { readCurrentSource: () => source, render: vi.fn(), renderMaterialization } });
    expect(result.code).toBe('rendered');
    if (result.code !== 'rendered') return;
    expect(result.candidates[0]!.compiled).not.toBe(callerClone);
    expect(result.candidates[0]!.compiled.candidateDigest).toBe(compiled[0]!.candidateDigest);
    expect(result.candidates[0]!.compiled.candidateDigest).not.toBe(callerClone.candidateDigest);
  });
});
