import { describe, expect, it } from 'vitest';
import {
  CREATIVE_STUDIO_V1,
  digestCreativeStudioArtifactV1,
  parseBrandPolicyV1,
  parseCreativeStudioBriefV1,
  parseReferenceBoardV1,
  type DesignCandidateArtifactV1,
  type DesignCandidateSpecV1,
  type StudioDigest,
} from '../contracts';
import {
  CREATIVE_COUNCIL_BUDGETS_V1,
  createCreativeCouncilRoleInputV1,
  createCreativeCouncilTaskPlanV1,
  planCreativeCouncilDirectionsV1,
  runCreativeCouncilCritiqueRoundV1,
  synthesizeCreativeCouncilV1,
} from './creativeCouncil';

const digest = (fill: string): StudioDigest => fill.repeat(64).slice(0, 64) as StudioDigest;
const source = { sourceDigest: digest('a'), sourceRevision: 7 };
const brief = parseCreativeStudioBriefV1({
  version: CREATIVE_STUDIO_V1,
  kind: 'creative-studio-brief',
  objective: 'Launch a local creative studio',
  audience: 'Independent creators',
  deliverable: 'Square social campaign',
  hierarchy: ['Creative Studio', 'Make the direction visible', 'Try it locally'],
  requiredCopy: ['Creative Studio', 'Try it locally'],
  constraints: ['Use high contrast'],
  acceptanceCriteria: ['Readable at phone size'],
})!;
const brand = parseBrandPolicyV1({
  version: CREATIVE_STUDIO_V1,
  kind: 'brand-policy',
  summary: 'Clear and credible',
  allowedColors: ['#112233'],
  allowedFontFamilies: ['Inter'],
  rules: ['Keep the primary message clear'],
})!;
const references = parseReferenceBoardV1({
  version: CREATIVE_STUDIO_V1,
  kind: 'reference-board',
  references: [
    { digest: digest('1'), role: 'composition', summary: 'Large focal statement', width: 120, height: 120 },
    { digest: digest('2'), role: 'typography', summary: 'Tight display type', width: 120, height: 120 },
    { digest: digest('3'), role: 'palette', summary: 'Quiet blue field', width: 120, height: 120 },
  ],
})!;

async function candidatesAndArtifacts(): Promise<Readonly<{ candidates: readonly DesignCandidateSpecV1[]; artifacts: readonly DesignCandidateArtifactV1[] }>> {
  const directions = await planCreativeCouncilDirectionsV1({ brief, brandPolicy: brand, references });
  if (!directions) throw new Error('directions unavailable');
  const candidates: DesignCandidateSpecV1[] = [];
  const artifacts: DesignCandidateArtifactV1[] = [];
  for (let index = 0; index < directions.length; index += 1) {
    const candidate: DesignCandidateSpecV1 = {
      version: CREATIVE_STUDIO_V1,
      kind: 'design-candidate-spec',
      briefDigest: await digestCreativeStudioArtifactV1(brief),
      brandPolicyDigest: await digestCreativeStudioArtifactV1(brand),
      referenceBoardDigest: await digestCreativeStudioArtifactV1(references),
      source,
      directionDigest: directions[index]!.directionDigest,
      canvasWidth: 1080,
      canvasHeight: 1080,
      elements: [{ role: 'headline', x: 64, y: 64, width: 952, height: 180, values: [{ name: 'text', value: 'Creative Studio' }] }],
    };
    const candidateDigest = await digestCreativeStudioArtifactV1(candidate);
    candidates.push(candidate);
    artifacts.push({
      version: CREATIVE_STUDIO_V1,
      kind: 'design-candidate-artifact',
      candidateDigest,
      source,
      previewDigest: digest(String(index + 4)),
      previewWidth: 1080,
      previewHeight: 1080,
      previewByteLength: 32_000,
    });
  }
  return { candidates, artifacts };
}

describe('Creative Council V1', () => {
  it('projects only scoped immutable reference metadata for each closed role', () => {
    const projection = createCreativeCouncilRoleInputV1({ role: 'layout-type', brief, brandPolicy: brand, references });
    expect(projection.references.map((reference) => reference.role)).toEqual(['composition', 'typography']);
    expect(Object.isFrozen(projection)).toBe(true);
    expect(Object.isFrozen(projection.brief.hierarchy)).toBe(true);
    expect(JSON.stringify(projection)).not.toContain('sourceDigest');
  });

  it('makes exactly three independent preset directions and rejects an insufficient cognition budget', async () => {
    const directions = await planCreativeCouncilDirectionsV1({ brief, brandPolicy: brand, references });
    expect(directions?.map((direction) => direction.presetId)).toEqual(['editorial-focus', 'bold-poster', 'quiet-utility']);
    expect(new Set(directions?.map((direction) => direction.direction.direction)).size).toBe(3);
    expect(directions?.every((direction) => direction.authoredBy === 'local-system-preset')).toBe(true);
    await expect(planCreativeCouncilDirectionsV1({ brief, brandPolicy: brand, references, budget: { maxCandidates: 2, maxCritiqueRounds: 2, maxCritiques: 12 } })).resolves.toBeNull();
  });

  it('builds a bounded acyclic DAG without a publish task', async () => {
    const directions = await planCreativeCouncilDirectionsV1({ brief, brandPolicy: brand, references });
    const { candidates } = await candidatesAndArtifacts();
    const candidateDigests = await Promise.all(candidates.map((candidate) => digestCreativeStudioArtifactV1(candidate)));
    const plan = await createCreativeCouncilTaskPlanV1({ directions: directions!, candidateDigests });
    expect(plan?.graph.tasks).toHaveLength(9);
    expect(plan?.graph.tasks.some((task) => task.task === 'publish-candidate')).toBe(false);
    expect(plan?.graph.tasks.length).toBeLessThanOrEqual(CREATIVE_COUNCIL_BUDGETS_V1.maxTaskNodes);
  });

  it('uses the read-only critique port under a bounded round and surfaces dissent without selecting a winner', async () => {
    const { candidates, artifacts } = await candidatesAndArtifacts();
    const result = await runCreativeCouncilCritiqueRoundV1({
      round: 1,
      brief,
      candidates,
      artifacts,
      critiquePort: {
        async critique(input) {
          const candidateDigest = await digestCreativeStudioArtifactV1(input.candidate);
          return {
            version: CREATIVE_STUDIO_V1,
            kind: 'design-critique',
            role: input.role,
            candidateDigest,
            disposition: input.role === 'layout-type' ? 'concern' : 'support',
            rationale: 'The candidate has a bounded critique.',
            evidence: ['hierarchy'],
          };
        },
      },
    });
    expect(result.code).toBe('completed');
    expect(result.critiques).toHaveLength(6);
    const candidateDigests = await Promise.all(candidates.map((candidate) => digestCreativeStudioArtifactV1(candidate)));
    const synthesis = synthesizeCreativeCouncilV1({ candidateDigests, critiques: result.critiques });
    expect(synthesis?.selection).toBeNull();
    expect(synthesis?.requiresHumanSelection).toBe(true);
    expect(synthesis?.dissent.length).toBeGreaterThan(0);
  });

  it('cancels before the critique port is called and never treats a mismatched artifact as reviewable', async () => {
    const { candidates, artifacts } = await candidatesAndArtifacts();
    const controller = new AbortController();
    controller.abort();
    let calls = 0;
    const cancelled = await runCreativeCouncilCritiqueRoundV1({
      round: 1,
      brief,
      candidates,
      artifacts,
      signal: controller.signal,
      critiquePort: { async critique() { calls += 1; return null; } },
    });
    expect(cancelled).toEqual({ code: 'cancelled', critiques: [] });
    expect(calls).toBe(0);
    const invalid = await runCreativeCouncilCritiqueRoundV1({
      round: 1,
      brief,
      candidates,
      artifacts: [{ ...artifacts[0]!, candidateDigest: digest('f') }, artifacts[1]!, artifacts[2]!],
      critiquePort: { async critique() { return null; } },
    });
    expect(invalid.code).toBe('invalid-input');
    const staleArtifact = await runCreativeCouncilCritiqueRoundV1({
      round: 1,
      brief,
      candidates,
      artifacts: [{ ...artifacts[0]!, source: { ...source, sourceRevision: source.sourceRevision + 1 } }, artifacts[1]!, artifacts[2]!],
      critiquePort: { async critique() { return null; } },
    });
    expect(staleArtifact.code).toBe('invalid-input');
  });
});
