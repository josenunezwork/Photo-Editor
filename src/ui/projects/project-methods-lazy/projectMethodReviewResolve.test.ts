import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { keepProjectMethodResults, undoProjectMethodResult } from '@/lib/automation/project/jobs/projectMethodKeep';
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
  // 2 thin-stroke lines on left plain margin (gap > 1.5% = 6 px)
  for (const y0 of [120, 150]) {
    for (let i = 0; i < 7; i++) {
      const gx = 20 + i * 14;
      paintRect(rgba, w, gx, y0, 2, 14, [90, 90, 90]);
      paintRect(rgba, w, gx, y0, 8, 2, [90, 90, 90]);
      paintRect(rgba, w, gx, y0 + 6, 6, 2, [90, 90, 90]);
      paintRect(rgba, w, gx, y0 + 12, 8, 2, [90, 90, 90]);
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
    expect(afterItems[tinyOrd]!.status).toBe('skipped');
  });
});
