import { describe, expect, it } from 'vitest';
import { compileCreativeStudioDirectionsV1, createSystemPresetCandidateSpecV1 } from './candidates/compiler';
import { CREATIVE_STUDIO_V1, digestCreativeStudioArtifactV1, type CreativeDirectionV1, type StudioDigest } from './contracts';
import { evaluateStudioEvidenceLadderV1 } from './evidenceLadder';

const digest = (value: string) => value.repeat(64) as StudioDigest;
async function candidates() {
  const directions = await Promise.all(['One', 'Two', 'Three'].map(async (direction): Promise<CreativeDirectionV1> => Object.freeze({ version: CREATIVE_STUDIO_V1, kind: 'creative-direction', direction, rationale: `${direction} rationale`, hierarchy: Object.freeze(['Headline']), referenceDigests: Object.freeze([]) })));
  const directionDigests = await Promise.all(directions.map(digestCreativeStudioArtifactV1));
  const specs = ['editorial-hero', 'asymmetric-poster', 'minimal-quote'].map((preset, index) => createSystemPresetCandidateSpecV1({ briefDigest: digest('a'), brandPolicyDigest: null, referenceBoardDigest: digest('b'), source: { sourceDigest: digest('c'), sourceRevision: 1 }, directionDigest: directionDigests[index]!, preset: preset as 'editorial-hero' | 'asymmetric-poster' | 'minimal-quote', canvasWidth: 100, canvasHeight: 100 }));
  const result = await compileCreativeStudioDirectionsV1({ briefDigest: digest('a'), directions, candidates: specs }); if (result.code !== 'compiled') throw new Error('fixture'); return result.candidates;
}

describe('Studio evidence ladder', () => {
  it('stays honestly schema-only for the exact canonical triplet', async () => {
    const report = await evaluateStudioEvidenceLadderV1(await candidates());
    expect(report).toMatchObject({ status: 'passed', executedCaseCount: 0, pendingSchemaOnlyCaseCount: 1 });
  });
  it('rejects sparse, inherited, extra, prototype, count, and repeated-layout sets without reading accessors', async () => {
    // eslint-disable-next-line no-sparse-arrays -- the hole IS the subject: the poisoned Array.prototype['1'] getter below proves the reader never reads through a missing own index, which a dense `undefined` would not test.
    const value = await candidates(); let reads = 0; const sparse = [value[0], , value[2]] as unknown[];
    Object.defineProperty(Array.prototype, '1', { configurable: true, get() { reads += 1; return value[1]; } });
    try { await expect(evaluateStudioEvidenceLadderV1(sparse)).resolves.toMatchObject({ status: 'failed', pendingSchemaOnlyCaseCount: 0 }); } finally { delete (Array.prototype as unknown as Record<string, unknown>)['1']; }
    expect(reads).toBe(0);
    await expect(evaluateStudioEvidenceLadderV1([...value, value[0]])).resolves.toMatchObject({ status: 'failed' });
    // Identity moved from array position to layout digest in CS4a, so a
    // reordered board is the same three layouts and still passes, while a board
    // that repeats a layout no longer proves three distinct materializations.
    await expect(evaluateStudioEvidenceLadderV1([value[1], value[0], value[2]])).resolves.toMatchObject({ status: 'passed', pendingSchemaOnlyCaseCount: 1 });
    await expect(evaluateStudioEvidenceLadderV1([value[0], value[0], value[2]])).resolves.toMatchObject({ status: 'failed', pendingSchemaOnlyCaseCount: 0 });
    await expect(evaluateStudioEvidenceLadderV1([{ ...value[0]!, layoutDigest: digest('d') }, value[1], value[2]])).resolves.toMatchObject({ status: 'failed' });
    await expect(evaluateStudioEvidenceLadderV1(Object.assign(Object.create({ inherited: true }), value))).resolves.toMatchObject({ status: 'failed' });
  });
});
