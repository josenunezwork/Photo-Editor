import type { GeneralImageLocalSkillKind } from './operationRegistry';

export interface GeneralImageLocalArm<T> {
  readonly draft: T;
  readonly loss: number | null;
}

interface CalibratedProxy {
  readonly agreements: number;
  readonly compared: number;
  readonly corpusDigest: string;
}

// Only a source-owned replay of paired preferences may populate this table.
export const GENERAL_IMAGE_CALIBRATED_LOCAL_PROXIES: Readonly<Partial<Record<GeneralImageLocalSkillKind, CalibratedProxy>>> = Object.freeze({});

export async function runGeneralImageLocalSearch<Variant, Draft>(input: {
  readonly kind: GeneralImageLocalSkillKind;
  readonly variants: readonly Variant[];
  readonly render: (variant: Variant, index: number | 'repair') => Promise<GeneralImageLocalArm<Draft> | null>;
  readonly repair?: (variant: Variant, arm: GeneralImageLocalArm<Draft>) => Variant | null;
  readonly signal: AbortSignal;
  readonly proxies?: Readonly<Partial<Record<GeneralImageLocalSkillKind, CalibratedProxy>>>;
}): Promise<GeneralImageLocalArm<Draft> | null> {
  const { kind, variants, render, repair, signal, proxies = GENERAL_IMAGE_CALIBRATED_LOCAL_PROXIES } = input;
  if (signal.aborted || variants.length < 2 || variants.length > 3) return null;
  const outcomes = await Promise.all(variants.map(async (variant, index) => {
    try { return await render(variant, index); } catch { return null; }
  }));
  if (signal.aborted) return null;
  const proxy = proxies[kind];
  if (!proxy || !Number.isSafeInteger(proxy.compared) || proxy.compared < 1 || !Number.isSafeInteger(proxy.agreements)
    || proxy.agreements > proxy.compared || proxy.agreements / proxy.compared < 0.85 || !/^[a-f0-9]{64}$/u.test(proxy.corpusDigest)) {
    // The first variant is the planner's primary result. A missing score or failed render cannot promote another arm.
    return outcomes[0] ?? null;
  }
  let winner: { arm: GeneralImageLocalArm<Draft>; variant: Variant } | null = null;
  for (const [index, arm] of outcomes.entries()) {
    if (!arm || arm.loss === null || !Number.isFinite(arm.loss) || winner && arm.loss >= winner.arm.loss!) continue;
    winner = { arm, variant: variants[index]! };
  }
  if (!winner) return outcomes[0] ?? null;
  const next = repair?.(winner.variant, winner.arm) ?? null;
  if (next === null) return winner.arm;
  const fixed = await render(next, 'repair').catch(() => null);
  if (signal.aborted) return null;
  return fixed && fixed.loss !== null && Number.isFinite(fixed.loss) && fixed.loss < winner.arm.loss! ? fixed : winner.arm;
}
