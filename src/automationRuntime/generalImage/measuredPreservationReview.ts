import type { OverlayDetailConcern } from '@/lib/automation/generalImage/overlayStructureGate';
import type { GeneralImageInspectionRect, GeneralImageProposal } from '@/lib/automation/generalImage/types';

export type MeasuredPreservationConcern = OverlayDetailConcern | {
  readonly kind: 'recolor-residue';
  readonly rect: GeneralImageInspectionRect;
};

const CONCERNS = {
  'overlay-artifacts': {
    id: 'product-faithful',
    summary: 'Fine marks or speckling remain in a retouched area.',
  },
  'recolor-residue': {
    id: 'finish',
    summary: 'Small patches of the original color remain on the recolored surface.',
  },
} as const;

type Critique = Extract<GeneralImageProposal, { kind: 'critique' }>;

/** An independently measured concern is a reason to revise the draft, alongside the critic's other findings. */
export function reconcileMeasuredPreservation(
  verdict: Critique,
  concern: MeasuredPreservationConcern | undefined,
  visualRequirementIds: readonly string[],
): Critique {
  if (!concern) return verdict;
  const { id, summary } = CONCERNS[concern.kind];
  if (verdict.preservationChecks?.some(check => check.id === id && check.result === 'fail')) return verdict;
  const { x, y, width, height } = concern.rect;
  const observation = `${summary} Inspect the ${width} × ${height} px area starting at (${x}, ${y}).`;
  return {
    ...verdict,
    verdict: verdict.verdict === 'reject' ? 'reject' : 'revise',
    summary: verdict.verdict === 'accept' || verdict.verdict === 'uncertain' ? summary : verdict.summary,
    uncertainReason: undefined,
    issues: [observation, ...verdict.issues].slice(0, 12),
    metRequirementIds: [],
    unmetRequirementIds: verdict.unmetRequirementIds?.length ? verdict.unmetRequirementIds : visualRequirementIds,
    preservationChecks: [
      ...(verdict.preservationChecks ?? []).filter(check => check.id !== id),
      { id, result: 'fail', observation },
    ],
  };
}
