import { beforeEach, describe, expect, it } from 'vitest';

import {
  consumeReviewedRegionAdjustmentCapabilityV1,
  mintReviewedRegionAdjustmentCapabilityV1,
  mintSuccessorReviewedRegionCapabilityV1,
  reviewedRegionCapabilityStageV1,
  revokeAllReviewedRegionAdjustmentCapabilitiesV1,
  revokeReviewedRegionAdjustmentCapabilityV1,
  type MintReviewedRegionCapabilityInputV1,
  type ReviewedRegionCapabilityV1,
} from '@/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability';
import {
  buildSelectionScopedAdjustmentPlanV1,
  type SelectionScopedAdjustmentPlanV1,
} from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import type { AgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';
import { makeSingleLayerDocument } from '@/test/factories';
import type { Document } from '@/model/Document';

const ADJUSTMENT: AgentAddAdjustmentV1 = Object.freeze({
  action: 'add' as const,
  target: 'layer' as const,
  layer: 'layer-1',
  op: 'exposure' as const,
  params: Object.freeze({ exposure: 0.4 }),
});

const APPROVED_DIGEST = 'a8:10x10:100:1234:5678';

function document(revision = 0): Document {
  return { ...makeSingleLayerDocument({ id: 'raster' }, { id: 'doc-1' }), revision };
}

function plan(overrides: Partial<Parameters<typeof buildSelectionScopedAdjustmentPlanV1>[0]> = {}): SelectionScopedAdjustmentPlanV1 {
  const built = buildSelectionScopedAdjustmentPlanV1({
    documentId: 'doc-1',
    basedOnRevision: 0,
    canvasGeneration: 7,
    activeLayerHandle: 'layer-1',
    selection: {
      width: 10,
      height: 10,
      digest: APPROVED_DIGEST,
      coverageBps: 2500,
      provenance: 'lasso',
    },
    adjustment: ADJUSTMENT,
    ...overrides,
  });
  expect(built).not.toBeNull();
  return built!;
}

function mintInput(overrides: Partial<MintReviewedRegionCapabilityInputV1> = {}): MintReviewedRegionCapabilityInputV1 {
  return {
    plan: plan(),
    runSource: 'local-planner',
    sourceDocument: document(),
    canvasGeneration: 7,
    activeLayerHandle: 'layer-1',
    selectionWidth: 10,
    selectionHeight: 10,
    selectionDigest: APPROVED_DIGEST,
    adjustment: ADJUSTMENT,
    ...overrides,
  };
}

function mintOrThrow(overrides: Partial<MintReviewedRegionCapabilityInputV1> = {}): ReviewedRegionCapabilityV1 {
  const minted = mintReviewedRegionAdjustmentCapabilityV1(mintInput(overrides));
  expect(minted.ok).toBe(true);
  return (minted as Extract<typeof minted, { ok: true }>).capability;
}

beforeEach(() => {
  revokeAllReviewedRegionAdjustmentCapabilitiesV1();
});

describe('minting the stage-1 capability', () => {
  it('mints from an approved preview whose bindings all still hold', () => {
    const capability = mintOrThrow();
    expect(reviewedRegionCapabilityStageV1(capability)).toBe('duplicate-active-raster');
  });

  it('is not serializable and discloses nothing through JSON or a spread', () => {
    const capability = mintOrThrow();
    expect(JSON.stringify(capability)).toBe('{}');
    expect(Object.keys(capability as object)).toEqual([]);
    expect({ ...(capability as object) }).toEqual({});
    expect(Object.isFrozen(capability)).toBe(true);
    // A JSON round trip cannot reconstruct it: identity is the capability.
    const reconstructed = JSON.parse(JSON.stringify(capability)) as ReviewedRegionCapabilityV1;
    expect(reviewedRegionCapabilityStageV1(reconstructed)).toBeNull();
  });

  it('refuses a plan this process did not mint, however well shaped', () => {
    const real = plan();
    const forged = JSON.parse(JSON.stringify(real)) as SelectionScopedAdjustmentPlanV1;
    expect(mintReviewedRegionAdjustmentCapabilityV1(mintInput({ plan: forged })))
      .toEqual({ ok: false, code: 'plan-not-minted' });
    expect(mintReviewedRegionAdjustmentCapabilityV1(mintInput({ plan: { ...real } })))
      .toEqual({ ok: false, code: 'plan-not-minted' });
  });

  it('refuses every non-keyless live source, including the companion default', () => {
    for (const source of ['gemini', 'openai-browser', 'gemini-browser', ''] as const) {
      expect(mintReviewedRegionAdjustmentCapabilityV1(mintInput({ runSource: source })))
        .toEqual({ ok: false, code: 'source-not-keyless' });
    }
  });

  it('refuses a moved document, revision, generation, layer, dimension or value', () => {
    const cases: readonly [Partial<MintReviewedRegionCapabilityInputV1>, string][] = [
      [{ sourceDocument: { ...document(), id: 'doc-2' } }, 'document-changed'],
      [{ sourceDocument: document(1) }, 'revision-changed'],
      [{ canvasGeneration: 8 }, 'generation-changed'],
      [{ activeLayerHandle: 'layer-2' }, 'active-layer-changed'],
      [{ selectionWidth: 11 }, 'selection-changed'],
      [{ selectionHeight: 11 }, 'selection-changed'],
      [{ adjustment: { ...ADJUSTMENT, op: 'vibrance' } }, 'adjustment-changed'],
      [{ adjustment: { ...ADJUSTMENT, params: { exposure: 0.5 } } }, 'adjustment-changed'],
      [{ adjustment: { ...ADJUSTMENT, params: { exposure: 0.4, extra: 1 } } }, 'adjustment-changed'],
    ];
    for (const [overrides, code] of cases) {
      expect(mintReviewedRegionAdjustmentCapabilityV1(mintInput(overrides)), code).toEqual({ ok: false, code });
    }
  });
});

describe('consuming a stage capability', () => {
  function consumeInput(overrides: Record<string, unknown> = {}) {
    return {
      capability: null as ReviewedRegionCapabilityV1 | null,
      stage: 'duplicate-active-raster' as const,
      runSource: 'local-planner',
      currentDocument: document(),
      canvasGeneration: 7,
      activeLayerHandle: 'layer-1',
      selectionWidth: 10,
      selectionHeight: 10,
      selectionDigest: APPROVED_DIGEST,
      adjustment: ADJUSTMENT,
      duplicateLayerId: null,
      ...overrides,
    };
  }

  it('admits the stage it was minted for', () => {
    const capability = mintOrThrow();
    const consumed = consumeReviewedRegionAdjustmentCapabilityV1(consumeInput({ capability }));
    expect(consumed.ok).toBe(true);
  });

  it('is one-use: the second consumption refuses, whatever it carries', () => {
    const capability = mintOrThrow();
    expect(consumeReviewedRegionAdjustmentCapabilityV1(consumeInput({ capability })).ok).toBe(true);
    expect(consumeReviewedRegionAdjustmentCapabilityV1(consumeInput({ capability })))
      .toEqual({ ok: false, code: 'already-consumed' });
  });

  it('spends the token even when the bindings then refuse, so a retry cannot mutate', () => {
    const capability = mintOrThrow();
    expect(consumeReviewedRegionAdjustmentCapabilityV1(consumeInput({ capability, canvasGeneration: 8 })))
      .toEqual({ ok: false, code: 'generation-changed' });
    // The refusal did not hand the token back.
    expect(consumeReviewedRegionAdjustmentCapabilityV1(consumeInput({ capability })))
      .toEqual({ ok: false, code: 'already-consumed' });
  });

  it('refuses a stage it was not minted for', () => {
    const capability = mintOrThrow();
    expect(consumeReviewedRegionAdjustmentCapabilityV1(consumeInput({ capability, stage: 'add-adjustment-to-duplicate' })))
      .toEqual({ ok: false, code: 'stage-mismatch' });
  });

  /**
   * Mutation arm A (spec §11).
   *
   * The two cases differ in exactly one fact: whether the digest presented at
   * consumption is the one approval bound. Dimensions, document, generation,
   * layer handle, stage and adjustment are identical — a same-dimensions,
   * different-bytes selection is precisely the drift this guard exists for,
   * and neutralising `selectionDigestMatches` is the only way to make the pair
   * agree.
   */
  it('refuses a selection whose bytes moved after approval, at the same dimensions', () => {
    const good = mintOrThrow();
    expect(consumeReviewedRegionAdjustmentCapabilityV1(consumeInput({ capability: good })).ok).toBe(true);

    const drifted = mintOrThrow();
    expect(consumeReviewedRegionAdjustmentCapabilityV1(
      consumeInput({ capability: drifted, selectionDigest: 'a8:10x10:100:9999:8888' }),
    )).toEqual({ ok: false, code: 'selection-changed' });
  });

  it('refuses an empty or absent digest rather than treating it as a match', () => {
    const capability = mintOrThrow();
    expect(consumeReviewedRegionAdjustmentCapabilityV1(consumeInput({ capability, selectionDigest: '' })))
      .toEqual({ ok: false, code: 'selection-changed' });
  });

  it('refuses a non-keyless source at execution time, not only at approval', () => {
    const capability = mintOrThrow();
    expect(consumeReviewedRegionAdjustmentCapabilityV1(consumeInput({ capability, runSource: 'gemini' })))
      .toEqual({ ok: false, code: 'source-not-keyless' });
  });

  it('refuses a replaced document and a changed adjustment', () => {
    expect(consumeReviewedRegionAdjustmentCapabilityV1(
      consumeInput({ capability: mintOrThrow(), currentDocument: { ...document(), id: 'doc-2' } }),
    )).toEqual({ ok: false, code: 'document-changed' });
    expect(consumeReviewedRegionAdjustmentCapabilityV1(
      consumeInput({ capability: mintOrThrow(), adjustment: { ...ADJUSTMENT, params: { exposure: -0.4 } } }),
    )).toEqual({ ok: false, code: 'adjustment-changed' });
  });

  it('refuses a null token and a revoked token', () => {
    expect(consumeReviewedRegionAdjustmentCapabilityV1(consumeInput({ capability: null })))
      .toEqual({ ok: false, code: 'revoked' });
    const capability = mintOrThrow();
    expect(revokeReviewedRegionAdjustmentCapabilityV1(capability)).toBe(true);
    expect(consumeReviewedRegionAdjustmentCapabilityV1(consumeInput({ capability })))
      .toEqual({ ok: false, code: 'revoked' });
  });
});

describe('minting a successor stage', () => {
  function consumeStageOne(capability: ReviewedRegionCapabilityV1): void {
    expect(consumeReviewedRegionAdjustmentCapabilityV1({
      capability,
      stage: 'duplicate-active-raster',
      runSource: 'local-planner',
      currentDocument: document(),
      canvasGeneration: 7,
      activeLayerHandle: 'layer-1',
      selectionWidth: 10,
      selectionHeight: 10,
      selectionDigest: APPROVED_DIGEST,
      adjustment: ADJUSTMENT,
      duplicateLayerId: null,
    }).ok).toBe(true);
  }

  it('mints stage 2 only from a consumed stage 1 whose document advanced by one', () => {
    const stageOne = mintOrThrow();
    consumeStageOne(stageOne);
    const stageTwo = mintSuccessorReviewedRegionCapabilityV1({
      consumed: stageOne,
      stage: 'add-mask-from-reviewed-selection',
      publishedDocument: document(1),
      duplicateLayerId: 'duplicate-1',
    });
    expect(reviewedRegionCapabilityStageV1(stageTwo)).toBe('add-mask-from-reviewed-selection');
  });

  it('refuses to skip a stage', () => {
    const stageOne = mintOrThrow();
    consumeStageOne(stageOne);
    expect(mintSuccessorReviewedRegionCapabilityV1({
      consumed: stageOne,
      stage: 'add-adjustment-to-duplicate',
      publishedDocument: document(1),
      duplicateLayerId: 'duplicate-1',
    })).toBeNull();
  });

  it('refuses a successor for a token that was never consumed', () => {
    const stageOne = mintOrThrow();
    expect(mintSuccessorReviewedRegionCapabilityV1({
      consumed: stageOne,
      stage: 'add-mask-from-reviewed-selection',
      publishedDocument: document(1),
      duplicateLayerId: 'duplicate-1',
    })).toBeNull();
  });

  it('refuses a published document whose revision did not advance by exactly one', () => {
    for (const revision of [0, 2, 5]) {
      const stageOne = mintOrThrow();
      consumeStageOne(stageOne);
      expect(mintSuccessorReviewedRegionCapabilityV1({
        consumed: stageOne,
        stage: 'add-mask-from-reviewed-selection',
        publishedDocument: document(revision),
        duplicateLayerId: 'duplicate-1',
      }), `revision ${revision}`).toBeNull();
    }
  });

  it('fixes the duplicate id at stage 1 and refuses a different one later', () => {
    const stageOne = mintOrThrow();
    consumeStageOne(stageOne);
    const stageTwo = mintSuccessorReviewedRegionCapabilityV1({
      consumed: stageOne,
      stage: 'add-mask-from-reviewed-selection',
      publishedDocument: document(1),
      duplicateLayerId: 'duplicate-1',
    })!;
    expect(consumeReviewedRegionAdjustmentCapabilityV1({
      capability: stageTwo,
      stage: 'add-mask-from-reviewed-selection',
      runSource: 'local-planner',
      currentDocument: document(1),
      canvasGeneration: 7,
      activeLayerHandle: 'layer-1',
      selectionWidth: 10,
      selectionHeight: 10,
      selectionDigest: APPROVED_DIGEST,
      adjustment: ADJUSTMENT,
      duplicateLayerId: 'someone-elses-layer',
    })).toEqual({ ok: false, code: 'stage-mismatch' });
  });
});

describe('revocation', () => {
  it('revokes every live token at once and reports how many', () => {
    mintOrThrow();
    mintOrThrow();
    expect(revokeAllReviewedRegionAdjustmentCapabilitiesV1()).toBe(2);
    expect(revokeAllReviewedRegionAdjustmentCapabilitiesV1()).toBe(0);
  });

  it('does not resurrect a consumed token', () => {
    const capability = mintOrThrow();
    consumeReviewedRegionAdjustmentCapabilityV1({
      capability,
      stage: 'duplicate-active-raster',
      runSource: 'local-planner',
      currentDocument: document(),
      canvasGeneration: 7,
      activeLayerHandle: 'layer-1',
      selectionWidth: 10,
      selectionHeight: 10,
      selectionDigest: APPROVED_DIGEST,
      adjustment: ADJUSTMENT,
      duplicateLayerId: null,
    });
    expect(revokeReviewedRegionAdjustmentCapabilityV1(capability)).toBe(false);
  });
});
