import { describe, expect, it } from 'vitest';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { localMethodPlanPayload, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { createMethodCandidateRecord } from '@/lib/automation/project/jobs/projectMethodCandidate';
import { keepProjectMethodResults, undoProjectMethodResult } from '@/lib/automation/project/jobs/projectMethodKeep';
import { methodJobJson } from '@/lib/automation/project/jobs/projectMethodPlan';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import { resolveNeedCheckGroupInReview } from './projectMethodReviewResolve';

function paintRect(rgba: Uint8Array, w: number, x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]) {
  for (let y = y0; y < y0 + rh; y++) {
    for (let x = x0; x < x0 + rw; x++) {
      const p = (y * w + x) * 4;
      rgba[p] = rgb[0]; rgba[p + 1] = rgb[1]; rgba[p + 2] = rgb[2]; rgba[p + 3] = 255;
    }
  }
}

async function makeMarginTextSource(identity: string): Promise<LocalMethodSource> {
  const w = 400, h = 400;
  const rgba = new Uint8Array(w * h * 4).fill(255);
  // Off-centre product on right half
  paintRect(rgba, w, 210, 40, 145, 320, [68, 76, 88]);
  // 2 thin-stroke lines with varied glyph shapes (E/H/L) on left plain margin (gap > 1.5% = 6 px)
  for (const y0 of [120, 150]) {
    for (let i = 0; i < 7; i++) {
      const gx = 20 + i * 14;
      paintRect(rgba, w, gx, y0, 2, 14, [90, 90, 90]);
      if (i % 3 === 0) {
        paintRect(rgba, w, gx, y0, 8, 2, [90, 90, 90]);
        paintRect(rgba, w, gx, y0 + 6, 6, 2, [90, 90, 90]);
        paintRect(rgba, w, gx, y0 + 12, 8, 2, [90, 90, 90]);
      } else if (i % 3 === 1) {
        paintRect(rgba, w, gx + 6, y0, 2, 14, [90, 90, 90]);
        paintRect(rgba, w, gx, y0 + 6, 8, 2, [90, 90, 90]);
      } else {
        paintRect(rgba, w, gx, y0 + 12, 8, 2, [90, 90, 90]);
      }
    }
  }
  const digest = await sha256Bytes(rgba);
  return {
    width: w, height: h, rgba, identity, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
    originalByteDigest: digest, originalByteLength: rgba.byteLength,
  };
}

async function makeSmallEligibleSource(identity: string, productHeight: number): Promise<LocalMethodSource> {
  // sampleTestVersion targets 32x32 with margin 0.1 -> subject band = 25.6x25.6 px, maxEnlargement 1.25.
  // An 18 px product needs 1.42x enlargement (> 1.25x), native fill = 18/25.6 = 0.70 >= 0.50 -> eligible for keep-size.
  // A 10 px product needs 2.56x enlargement, native fill = 10/25.6 = 0.39 < 0.50 -> stays held even under keep-size.
  const w = 32, h = 32;
  const rgba = new Uint8Array(w * h * 4);
  const pw = Math.max(8, Math.round(productHeight * 0.75));
  const x0 = Math.floor((w - pw) / 2), y0 = Math.floor((h - productHeight) / 2);
  paintRect(rgba, w, x0, y0, pw, productHeight, [72, 84, 98]);
  const digest = await sha256Bytes(rgba);
  return {
    width: w, height: h, rgba, identity, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
    originalByteDigest: digest, originalByteLength: rgba.byteLength,
  };
}

describe('resolveNeedCheckGroupInReview', () => {
  it('promotes margin-text rows to Ready without touching Library or History until Keep, and supports exact Undo', async () => {
    const marginSource = await makeMarginTextSource('margin-1');
    const s = await methodJobTestSetup(undefined, false, [marginSource]);
    const beforeProject = structuredClone(s.project);

    expect(await s.coordinator.runNext()).toMatchObject({ status: 'ran' });
    const initialItems = (await s.database.listItems('method-job')).items;
    const marginOrdinal = initialItems.findIndex(item => item.documentRefId === 'margin-1');
    expect(marginOrdinal).toBeGreaterThanOrEqual(0);
    expect(initialItems[marginOrdinal]!.status).toBe('skipped');
    expect(JSON.parse(initialItems[marginOrdinal]!.methodFailureJson!).failures).toEqual(['margin-text']);

    // Re-running just the margin-text group stages the candidate as Ready to keep without mutating any photo or History.
    const outcome = await resolveNeedCheckGroupInReview({
      jobId: 'method-job',
      ordinals: [marginOrdinal],
      override: 'margin-text-leave-out',
      project: s.project,
      database: s.database,
      readSource: s.publication.readSource,
    });
    expect(outcome).toEqual({ promoted: 1, stillNeedsCheck: 0, total: 1 });
    expect(s.project).toEqual(beforeProject);
    expect(s.commands()).toBe(0);

    const afterItems = (await s.database.listItems('method-job')).items;
    expect(afterItems[marginOrdinal]!.status).toBe('succeeded');
    expect(JSON.parse(afterItems[marginOrdinal]!.methodResult!.executionJson).derived.marginTextLeftOut).toBe(true);

    // Keep publishes exactly one History command; Undo restores the exact prior photo state.
    expect(await keepProjectMethodResults('method-job', [marginOrdinal], { database: s.database, ...s.publication })).toEqual(['kept']);
    expect(s.commands()).toBe(1);
    expect(await undoProjectMethodResult('method-job', marginOrdinal, { database: s.database, ...s.publication })).toBe('undone');
    expect(s.project.documents[marginOrdinal]).toEqual(beforeProject.documents[marginOrdinal]);
  });

  it('promotes keep-size eligible rows (>=50% fill) to Ready while leaving undersized rows (<50% fill) held', async () => {
    const eligibleSmall = await makeSmallEligibleSource('small-eligible', 18);
    const tinyIneligible = await makeSmallEligibleSource('small-tiny', 10);
    const s = await methodJobTestSetup(undefined, false, [eligibleSmall, tinyIneligible]);

    expect(await s.coordinator.runNext()).toMatchObject({ status: 'ran' });
    const initialItems = (await s.database.listItems('method-job')).items;
    const eligibleOrd = initialItems.findIndex(item => item.documentRefId === 'small-eligible');
    const tinyOrd = initialItems.findIndex(item => item.documentRefId === 'small-tiny');
    expect(JSON.parse(initialItems[eligibleOrd]!.methodFailureJson!).keepSizeEligible).toBe(true);
    expect(JSON.parse(initialItems[tinyOrd]!.methodFailureJson!).keepSizeEligible).toBe(false);

    const outcome = await resolveNeedCheckGroupInReview({
      jobId: 'method-job',
      ordinals: [eligibleOrd, tinyOrd],
      override: 'keep-size',
      project: s.project,
      database: s.database,
      readSource: s.publication.readSource,
    });
    expect(outcome).toEqual({ promoted: 1, stillNeedsCheck: 1, total: 2 });

    const afterItems = (await s.database.listItems('method-job')).items;
    expect(afterItems[eligibleOrd]!.status).toBe('succeeded');
    expect(JSON.parse(afterItems[eligibleOrd]!.methodResult!.executionJson).derived.marginAdjusted).toBe(true);
    expect(JSON.parse(afterItems[eligibleOrd]!.methodResult!.executionJson).derived.transform.scale).toBe(1);
    expect(afterItems[tinyOrd]!.status).toBe('skipped');
  });

  it('R6 storage refuses a keep-size candidate whose recorded scale is not 1', async () => {
    const eligibleSmall = await makeSmallEligibleSource('small-scale-check', 18);
    const s = await methodJobTestSetup(undefined, false, [eligibleSmall]);
    expect(await s.coordinator.runNext()).toMatchObject({ status: 'ran' });
    const initialItems = (await s.database.listItems('method-job')).items;
    const ord = initialItems.findIndex(item => item.documentRefId === 'small-scale-check');
    const failureJson = initialItems[ord]!.methodFailureJson!;

    // First promote legitimately to grab a valid candidate record shape, then build a forged 1.14x candidate on a fresh job.
    const s2 = await methodJobTestSetup(undefined, false, [eligibleSmall]);
    expect(await s2.coordinator.runNext()).toMatchObject({ status: 'ran' });
    expect(await resolveNeedCheckGroupInReview({
      jobId: 'method-job', ordinals: [ord], override: 'keep-size',
      project: s.project, database: s.database, readSource: s.publication.readSource,
    })).toMatchObject({ promoted: 1 });
    const valid = await s.database.readMethodCandidate('method-job', ord);
    expect(valid).not.toBeNull();

    const upscaledTransform = { ...valid!.candidate.transform, scale: 1.14 };
    const upscaledDerived = { ...valid!.receipt.derived!, transform: upscaledTransform, enlargement: 1.14 };
    const upscaledPlanDigest = await sha256Text(methodJobJson(localMethodPlanPayload({
      methodDigest: valid!.receipt.methodDigest,
      invocationDigest: valid!.receipt.invocationDigest,
      pixelDigest: valid!.receipt.pixelDigest,
      maskDigest: valid!.receipt.maskDigest,
      transform: upscaledTransform,
      background: valid!.candidate.background,
      shadow: valid!.candidate.shadow,
      effects: valid!.candidate.effects,
      derived: upscaledDerived,
    })));
    const upscaledRecord = await createMethodCandidateRecord('method-job', ord, {
      status: 'checks-passed',
      candidate: { ...valid!.candidate, transform: upscaledTransform },
      receipt: { ...valid!.receipt, derived: upscaledDerived, planDigest: upscaledPlanDigest },
    }, 'keep-size');

    expect(await s2.database.stageReviewedMethodCandidate('method-job', failureJson, upscaledRecord)).toEqual({ status: 'invalid-transition' });

    // A downscaled candidate (scale 0.95 — e.g. when 1.0 did not fit with logo clear) is also refused by storage.
    const downscaledTransform = { ...valid!.candidate.transform, scale: 0.95 };
    const downscaledDerived = { ...valid!.receipt.derived!, transform: downscaledTransform, enlargement: 1 };
    const downscaledPlanDigest = await sha256Text(methodJobJson(localMethodPlanPayload({
      methodDigest: valid!.receipt.methodDigest,
      invocationDigest: valid!.receipt.invocationDigest,
      pixelDigest: valid!.receipt.pixelDigest,
      maskDigest: valid!.receipt.maskDigest,
      transform: downscaledTransform,
      background: valid!.candidate.background,
      shadow: valid!.candidate.shadow,
      effects: valid!.candidate.effects,
      derived: downscaledDerived,
    })));
    const downscaledRecord = await createMethodCandidateRecord('method-job', ord, {
      status: 'checks-passed',
      candidate: { ...valid!.candidate, transform: downscaledTransform },
      receipt: { ...valid!.receipt, derived: downscaledDerived, planDigest: downscaledPlanDigest },
    }, 'keep-size');
    expect(await s2.database.stageReviewedMethodCandidate('method-job', failureJson, downscaledRecord)).toEqual({ status: 'invalid-transition' });

    const s2Items = (await s2.database.listItems('method-job')).items;
    expect(s2Items[ord]!.status).toBe('skipped');
    expect(s2Items[ord]!.methodFailureJson).toBe(failureJson);
  });
});
