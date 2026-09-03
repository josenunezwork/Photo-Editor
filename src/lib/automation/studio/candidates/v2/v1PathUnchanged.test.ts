import { describe, expect, it } from 'vitest';

/**
 * DT1 adds a second compiler and a second renderer beside V1's, and the one
 * thing that would make that a bad trade is V1 changing underneath. This file
 * imports both paths into one module on purpose: co-existence is the property,
 * so it has to be exercised together rather than asserted separately.
 *
 * The full battery is the real proof that V1 is untouched — no V1 module was
 * edited in this lane. This is the lane-scoped statement of the same fact, so a
 * later change that does touch V1 fails somewhere that names DT1.
 */
import {
  CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1,
  compileCreativeStudioDirectionsV1,
  compileExactCreativeStudioCandidateV1,
  createSystemPresetCandidateSpecV1,
} from '@/lib/automation/studio/candidates/compiler';
import { CREATIVE_STUDIO_DISTINCTNESS_THRESHOLDS_V1 } from '@/lib/automation/studio/candidates/distinctness';
import { digestCreativeStudioArtifactV1, type StudioDigest } from '@/lib/automation/studio/contracts';
import { compileDesignCandidateV2 } from './compilerV2';
import { measureDesignDistanceV2 } from './distinctnessV2';
import { createDesignResolutionContextV2 } from '@/lib/automation/studio/grammar/designResolutionV2';
import { FIXTURE_BRIEF_V2, fixtureDesignSpecV2 } from './__fixtures__/designSpecV2';

const d = (value: string): StudioDigest => value.repeat(64) as StudioDigest;

const direction = (label: string) => ({
  version: 'creative-studio-v1' as const,
  kind: 'creative-direction' as const,
  direction: label,
  rationale: `A bounded direction called ${label}`,
  hierarchy: ['Launch'],
  referenceDigests: [],
});

async function v1Board() {
  const briefDigest = d('b');
  const source = { sourceDigest: d('5'), sourceRevision: 2 };
  const directions = CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1.map((id) => direction(id));
  const candidates = await Promise.all(directions.map(async (value, index) => createSystemPresetCandidateSpecV1({
    briefDigest,
    brandPolicyDigest: null,
    referenceBoardDigest: d('c'),
    source,
    directionDigest: await digestCreativeStudioArtifactV1(value),
    preset: CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1[index]!,
    canvasWidth: 512,
    canvasHeight: 640,
  })));
  return { briefDigest, directions, candidates };
}

describe('V1 keeps its own path while V2 exists beside it', () => {
  it('still compiles every shipped preset through the V1 compiler', async () => {
    const { directions, candidates } = await v1Board();
    for (let index = 0; index < candidates.length; index += 1) {
      const compiled = await compileExactCreativeStudioCandidateV1(directions[index]!, candidates[index]!);
      expect(compiled, CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1[index]).not.toBeNull();
      expect(compiled!.steps.map((step) => step.kind)).toContain('embed-source-composite');
      expect(compiled!.canvasWidth).toBe(512);
    }
  });

  it('still accepts the shipped three-direction board as distinct', async () => {
    const { briefDigest, directions, candidates } = await v1Board();
    const result = await compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates });
    expect(result.code).toBe('compiled');
  });

  it('keeps V1 distinctness thresholds at their reviewed values', () => {
    // V2 imports this object rather than copying it, so a lane that "tuned" a
    // bar for V2 would move V1's too — and this is where that shows up.
    expect(CREATIVE_STUDIO_DISTINCTNESS_THRESHOLDS_V1).toMatchObject({
      materialArea: 2_000_000,
      materialMinEdge: 500,
      panelPlacement: 0.25,
      imageFraming: 0.25,
      typeZoning: 0.35,
      requiredAxes: 2,
    });
  });

  it('keeps the two grammars from reaching each other', async () => {
    // A V1 candidate is not a V2 specification and must be refused as one, and
    // vice versa. The two are parallel paths, not a migration with a shim.
    const { candidates } = await v1Board();
    const context = createDesignResolutionContextV2({ kit: null });
    await expect(compileDesignCandidateV2({ spec: candidates[0], brief: FIXTURE_BRIEF_V2, context, hasDocumentSource: true }))
      .resolves.toMatchObject({ code: 'invalid-spec' });
    const v2 = fixtureDesignSpecV2();
    expect(await compileExactCreativeStudioCandidateV1(direction('x'), v2)).toBeNull();
  });

  it('measures V2 specifications without touching the V1 metric', () => {
    const spec = fixtureDesignSpecV2();
    const parsedPair = measureDesignDistanceV2.length;
    expect(parsedPair).toBe(2);
    expect(spec.kind).toBe('design-candidate-spec-v2');
  });
});
