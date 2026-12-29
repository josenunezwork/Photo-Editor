import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { buildApprovedMarginTextSetting, encodeApprovedMarginMarkPng } from '@/lib/automation/generalImage/methodBrandMarks';
import { localMethodPlanPayload, runLocalMethod, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { AUTOMATION_JOB_ITEMS_STORE } from '@/lib/automation/project/jobs/database';
import { createMethodCandidateRecord, deriveReviewedMethodDefinition } from '@/lib/automation/project/jobs/projectMethodCandidate';
import { keepProjectMethodResults, undoProjectMethodResult } from '@/lib/automation/project/jobs/projectMethodKeep';
import { readProjectMethodCoverage, readProjectPhotoLooks } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { methodJobJson } from '@/lib/automation/project/jobs/projectMethodPlan';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import * as shownOutlines from '@/lib/library/shownOutlineStore';
import { projectMethodWaiting } from '@/ui/projects/projectWaitingModel';
import * as subjectCutout from '@/ui/projects/marketplace-batch-lazy/subjectCutout';
import { passingOrdinals, projectMethodResultRows } from './projectMethodFlow';
import { PROJECT_METHODS_COPY } from './projectMethodsCopy';
import {
  eligibleMarginTextOrdinals,
  preparePointCutoutInReview,
  removeCapabilityFromLook,
  resolveNeedCheckGroupInReview,
  saveToggledCapabilityToLook,
  scanMarginTextGroupMarks,
} from './projectMethodReviewResolve';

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

async function makeSmallEligibleSource(identity: string, productHeight: number, w = 32, h = 32): Promise<LocalMethodSource> {
  // sampleTestVersion targets 32x32 with margin 0.1 -> subject band = 25.6x25.6 px, maxEnlargement 1.25.
  // An 18 px product needs 1.42x enlargement (> 1.25x), native fill = 18/25.6 = 0.70 >= 0.50 -> eligible for keep-size.
  // A 10 px product needs 2.56x enlargement, native fill = 10/25.6 = 0.39 < 0.50 -> stays held even under keep-size.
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
  it('uses the picked product to stage a checked draft while preserving the original until Keep and Undo', async () => {
    const s = await methodJobTestSetup();
    const source = s.sources[0]!;
    const pixelDigest = await sha256Bytes(source.rgba);
    s.publication.readSource.mockResolvedValueOnce({ ...source, evidence: {
      width: source.width, height: source.height, pixelDigest,
      refusalReason: 'not-separated; local-object-model-unavailable',
    } });
    await s.coordinator.runNext();
    const before = structuredClone(s.project);
    const initial = (await s.database.listItems('method-job')).items[0]!;
    expect(initial).toMatchObject({ status: 'skipped', needsCheck: true });
    const signal = new AbortController().signal;
    const input = {
      database: s.database, jobId: 'method-job', project: s.project, readSource: s.publication.readSource,
      ordinal: 0, documentRefId: source.identity, signal,
    };
    expect(await preparePointCutoutInReview({ ...input, documentRefId: s.sources[1]!.identity })).toBeNull();
    expect(await preparePointCutoutInReview({ ...input, readSource: async () => ({ ...source, revision: 'changed' }) })).toBeNull();
    const review = await preparePointCutoutInReview(input);
    expect(review?.source.rgba).toEqual(source.rgba);
    const alpha = Uint8Array.from({ length: source.width * source.height }, (_, i) => source.rgba[i * 4 + 3]!);
    const compute = vi.spyOn(subjectCutout, 'computeSubjectCutout').mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ method: 'contrast', alpha });
    try {
      expect(await review?.retry({ x: NaN, y: 0.5 }, signal)).toBe(false);
      s.publication.readSource.mockResolvedValueOnce({ ...source, revision: 'changed' });
      expect(await review?.retry({ x: 0.42, y: 0.54 }, signal)).toBe(false);
      expect(compute).not.toHaveBeenCalled();
      expect(await review?.retry({ x: 0.01, y: 0.01 }, signal)).toBe(false);
      expect((await s.database.listItems('method-job')).items[0]).toEqual(initial);
      expect(await review?.retry({ x: 0.42, y: 0.54 }, signal)).toBe(true);
      expect(compute).toHaveBeenLastCalledWith({
        width: source.width, height: source.height, rgba: source.rgba, documentId: source.identity,
        hint: { point: { x: 0.42, y: 0.54 } },
      }, signal, undefined, { retainRuntime: true, onFaceGrid: expect.any(Function) });
      expect(await review?.retry({ x: 0.5, y: 0.5 }, signal)).toBe(false);
      expect(compute).toHaveBeenCalledTimes(2);
      expect(s.project).toEqual(before);
      expect(s.commands()).toBe(0);
      expect(s.publication.publish).not.toHaveBeenCalled();
      expect(passingOrdinals(await projectMethodResultRows(s.database, 'method-job'))).toContain(0);
      const candidate = await s.database.readMethodCandidate('method-job', 0);
      expect(candidate?.receipt.subject?.route).toBe('product-click');
      expect(candidate?.receipt.methodDigest).toBe(s.version.contentDigest);
      expect(candidate?.receipt.failures).toEqual([]);
      expect(await keepProjectMethodResults('method-job', [0], { database: s.database, ...s.publication })).toEqual(['kept']);
      expect(s.commands()).toBe(1);
      expect(await undoProjectMethodResult('method-job', 0, { database: s.database, ...s.publication })).toBe('undone');
      expect(s.project).toEqual(before);
    } finally {
      compute.mockRestore();
    }
  });

  it.each([
    ['refuses to stage a passing point result against a non-cutout hold', 'incomplete-pair', 'invalid-transition'],
    // The person's click on the product overrides the person-or-pet flag, as Ask's "Choose the Product" does.
    ['stages a passing point result against a person-or-animal hold', 'person-or-animal', 'updated'],
  ])('%s', async (_name, refusalReason, status) => {
    const s = await methodJobTestSetup();
    const source = s.sources[0]!;
    const pixelDigest = await sha256Bytes(source.rgba);
    s.publication.readSource.mockResolvedValueOnce({ ...source, evidence: {
      width: source.width, height: source.height, pixelDigest, refusalReason,
    } });
    await s.coordinator.runNext();
    const initial = (await s.database.listItems('method-job')).items[0]!;
    const result = await runLocalMethod(s.version.definition, source, s.proof.parameters);
    if (result.status !== 'checks-passed' || !result.receipt.subject) throw new Error('Expected a fixture candidate');
    const candidate = await createMethodCandidateRecord('method-job', 0, {
      ...result, receipt: { ...result.receipt, subject: { ...result.receipt.subject, route: 'product-click' } },
    });
    expect(await s.database.stageReviewedMethodCandidate('method-job', initial.methodFailureJson!, candidate))
      .toMatchObject({ status });
    if (status === 'invalid-transition') expect((await s.database.listItems('method-job')).items[0]).toEqual(initial);
    expect(s.commands()).toBe(0);
  });
  it('offers reusable scan results only when the stored mark set and every snapshot witness are verified', async () => {
    const source = await makeMarginTextSource('margin-1');
    const s = await methodJobTestSetup(undefined, false, [source]);
    expect(await s.coordinator.runNext()).toMatchObject({ status: 'ran' });
    const loaded = await s.database.load('method-job');
    const ordinal = loaded.job!.plan.projectMethod!.targets.findIndex(target => target.documentRefId === source.identity);
    const scan = {
      jobId: 'method-job',
      ordinals: [ordinal],
      project: s.project,
      database: s.database,
      readSource: s.publication.readSource,
    };
    expect((await scanMarginTextGroupMarks(scan)).snapshotMarkSetDigest).toBeUndefined();

    const markSetDigest = '0'.repeat(64);
    const database = {
      load: async () => ({ ...loaded, job: { ...loaded.job!, methodMarkLearning: {
        status: 'ok' as const, markSetDigest, photoSetDigest: '1'.repeat(64),
      } } }),
      listItems: s.database.listItems.bind(s.database),
      readProjectMethodMarkSetJson: s.database.readProjectMethodMarkSetJson.bind(s.database),
    };
    expect((await scanMarginTextGroupMarks({ ...scan, database })).snapshotMarkSetDigest).toBe(markSetDigest);
    const stale = await scanMarginTextGroupMarks({ ...scan, database, readSource: async () => ({ ...source, revision: 'changed' }) });
    expect(stale.markIdsByOrdinal.get(ordinal)).toBeNull();
    expect(stale.snapshotMarkSetDigest).toBeUndefined();
  });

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

    // Scan proposed detached marks first, approve the grouped mark, then re-run just the margin-text group.
    const scanned = await scanMarginTextGroupMarks({
      jobId: 'method-job',
      ordinals: [marginOrdinal],
      project: s.project,
      database: s.database,
      readSource: s.publication.readSource,
    });
    expect(scanned.overflow).toBe(false);
    expect(scanned.marks).toHaveLength(1);
    expect(eligibleMarginTextOrdinals(scanned, new Set())).toEqual([]);
    const ticked = new Set([scanned.marks[0]!.id]);
    expect(eligibleMarginTextOrdinals(scanned, ticked)).toEqual([marginOrdinal]);
    const marginText = await buildApprovedMarginTextSetting([scanned.marks[0]!.mark]);

    const outcome = await resolveNeedCheckGroupInReview({
      jobId: 'method-job',
      ordinals: [marginOrdinal],
      override: { kind: 'margin-text-leave-out', marginText },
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

  it('stages source-sized drafts on request, keeps the enlargement limit, and uses the checked dimensions for Keep', async () => {
    const small = await makeSmallEligibleSource('small-source', 18, 24, 22);
    const tiny = await makeSmallEligibleSource('tiny-product', 10, 24, 22);
    const s = await methodJobTestSetup(undefined, false, [small, tiny]);
    const before = structuredClone(s.project);
    expect(await s.coordinator.runNext()).toMatchObject({ status: 'ran' });
    const { items } = await s.database.listItems('method-job');
    const smallItem = items.find(item => item.documentRefId === small.identity)!;
    const tinyItem = items.find(item => item.documentRefId === tiny.identity)!;
    for (const item of [smallItem, tinyItem]) {
      expect(JSON.parse(item.methodFailureJson!).failures).toEqual(['source-enlargement-required']);
    }

    // A passing draft calculated for a different source size cannot be staged for this row.
    const wrongDefinition = deriveReviewedMethodDefinition(s.version.definition, 'smaller-result', { width: 20, height: 20 });
    const wrong = await runLocalMethod(wrongDefinition, small, s.proof.parameters);
    if (wrong.status !== 'checks-passed') throw new Error(wrong.receipt.failures.join(', '));
    const foreignSize = await createMethodCandidateRecord('method-job', smallItem.ordinal, wrong, 'smaller-result');
    expect(await s.database.stageReviewedMethodCandidate('method-job', smallItem.methodFailureJson!, foreignSize))
      .toEqual({ status: 'invalid-transition' });

    expect(await resolveNeedCheckGroupInReview({
      jobId: 'method-job', ordinals: [smallItem.ordinal, tinyItem.ordinal], override: 'smaller-result',
      project: s.project, database: s.database, readSource: s.publication.readSource,
    })).toEqual({ promoted: 1, stillNeedsCheck: 1, total: 2 });
    expect(s.project).toEqual(before);
    expect(s.commands()).toBe(0);
    const reviewRows = await projectMethodResultRows(s.database, 'method-job');
    expect(reviewRows[smallItem.ordinal]).toMatchObject({ state: 'changed', resultSize: { width: 22, height: 22 } });
    expect(reviewRows[tinyItem.ordinal]).toMatchObject({ state: 'needs-check', failure: { failures: ['source-enlargement-required'] } });
    const candidate = await s.database.readMethodCandidate('method-job', smallItem.ordinal);
    expect(candidate?.candidate.transform.scale).toBeLessThanOrEqual(1.25);
    expect(candidate?.candidate.source.rgba).toEqual(small.rgba);
    const refusePublication = vi.fn(async () => null);
    const ports = { database: s.database, ...s.publication, refusePublication };
    expect(await keepProjectMethodResults('method-job', [smallItem.ordinal], ports)).toEqual(['kept']);
    expect(refusePublication).toHaveBeenCalledWith(s.project, expect.anything(), expect.objectContaining({ width: 22, height: 22 }), false);
    expect(s.commands()).toBe(1);
    expect(await undoProjectMethodResult('method-job', smallItem.ordinal, ports)).toBe('undone');
    expect(s.project.documents[smallItem.ordinal]).toEqual(before.documents[smallItem.ordinal]);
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

  it.each(['keep-size', 'smaller-result'] as const)('refuses %s promotion when a second failure is present on the receipt', async override => {
    const eligibleSmall = override === 'keep-size'
      ? await makeSmallEligibleSource('small-two-fail', 18)
      : await makeSmallEligibleSource('small-two-fail', 18, 24, 22);
    const s = await methodJobTestSetup(undefined, false, [eligibleSmall]);
    expect(await s.coordinator.runNext()).toMatchObject({ status: 'ran' });
    const initialItems = (await s.database.listItems('method-job')).items;
    const ord = initialItems.findIndex(item => item.documentRefId === 'small-two-fail');
    const origFailureJson = initialItems[ord]!.methodFailureJson!;

    // Use the same draft bytes for the valid receipt and for the receipt with a second failure.
    const sValid = await methodJobTestSetup(undefined, false, [eligibleSmall]);
    expect(await sValid.coordinator.runNext()).toMatchObject({ status: 'ran' });
    expect(await resolveNeedCheckGroupInReview({
      jobId: 'method-job', ordinals: [ord], override,
      project: sValid.project, database: sValid.database, readSource: sValid.publication.readSource,
    })).toMatchObject({ promoted: 1 });
    const validCandidate = (await sValid.database.readMethodCandidate('method-job', ord))!;

    // Seed a stored receipt with two failures directly in IDB (simulating a multi-failure run receipt).
    const parsedFailure = JSON.parse(origFailureJson) as { failures: string[] };
    const twoFailureJson = methodJobJson({
      ...parsedFailure,
      failures: [...parsedFailure.failures, 'source-preservation:outside-method-threshold'],
    });
    await new Promise<void>((resolve, reject) => {
      const req = s.indexedDb.open(s.databaseName);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(AUTOMATION_JOB_ITEMS_STORE, 'readwrite');
        const store = tx.objectStore(AUTOMATION_JOB_ITEMS_STORE);
        const getReq = store.get(['method-job', ord]);
        getReq.onsuccess = () => {
          store.put({ ...getReq.result, methodFailureJson: twoFailureJson });
        };
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });

    // Direct storage call must refuse promoting a two-failure receipt.
    expect(await s.database.stageReviewedMethodCandidate('method-job', twoFailureJson, validCandidate)).toEqual({ status: 'invalid-transition' });

    // Resolver must also refuse promoting it.
    const outcome = await resolveNeedCheckGroupInReview({
      jobId: 'method-job',
      ordinals: [ord],
      override,
      project: s.project,
      database: s.database,
      readSource: s.publication.readSource,
    });
    expect(outcome).toEqual({ promoted: 0, stillNeedsCheck: 1, total: 1 });
    const afterItems = (await s.database.listItems('method-job')).items;
    expect(afterItems[ord]!.status).toBe('skipped');
    expect(afterItems[ord]!.methodFailureJson).toBe(twoFailureJson);
  });

  it('R5 refuses staging when the photo head is replaced during the asynchronous source read (enforced in storage)', async () => {
    const eligibleSmall = await makeSmallEligibleSource('small-race-head', 18);
    const s = await methodJobTestSetup(undefined, false, [eligibleSmall]);
    expect(await s.coordinator.runNext()).toMatchObject({ status: 'ran' });
    const initialItems = (await s.database.listItems('method-job')).items;
    const ord = initialItems.findIndex(item => item.documentRefId === 'small-race-head');
    const origFailureJson = initialItems[ord]!.methodFailureJson!;

    // Pass a stale snapshot of `project` to the resolver while replacing the live photo head during async readSource.
    const staleProjectSnapshot = structuredClone(s.project);
    const outcome = await resolveNeedCheckGroupInReview({
      jobId: 'method-job',
      ordinals: [ord],
      override: 'keep-size',
      project: staleProjectSnapshot,
      database: s.database,
      readSource: async (proj, id) => {
        const src = await s.publication.readSource(proj, id);
        // Simulate replacing the live photo head in Library while readSource was awaiting.
        const liveRef = s.project.documents.find(d => d.id === id)!;
        liveRef.source = { kind: 'snapshot', tileDocumentId: 'replaced-head-during-read', fidelity: 'editable' };
        return src;
      },
    });
    expect(outcome).toEqual({ promoted: 0, stillNeedsCheck: 1, total: 1 });
    const afterItems = (await s.database.listItems('method-job')).items;
    expect(afterItems[ord]!.status).toBe('skipped');
    expect(afterItems[ord]!.methodFailureJson).toBe(origFailureJson);
  });

  it('a photo whose shown outline holds is held for what is left, and that reason answers with the same outline', async () => {
    const s = await methodJobTestSetup(undefined, false, [await makeSmallEligibleSource('small-shown', 18)]);
    expect(await s.coordinator.runNext()).toMatchObject({ status: 'ran' });
    const read = async () => (await s.database.listItems('method-job')).items;
    const ord = (await read()).findIndex(item => item.documentRefId === 'small-shown');
    const tooSmall = (await read())[ord]!.methodFailureJson!;
    const outline = methodJobJson({ ...JSON.parse(tooSmall) as object, failures: ['not-separated'] });
    await new Promise<void>((resolve, reject) => {
      const req = s.indexedDb.open(s.databaseName);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result, tx = db.transaction(AUTOMATION_JOB_ITEMS_STORE, 'readwrite'), store = tx.objectStore(AUTOMATION_JOB_ITEMS_STORE);
        const get = store.get(['method-job', ord]);
        get.onsuccess = () => { store.put({ ...get.result, methodFailureJson: outline }); };
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });
    const update = (next: string) => s.database.updateReviewedMethodFailure('method-job', ord, 'shown-outline', outline, next, 'Too small.');
    // Still about the outline, or about other pixels: the reason the person sees stands.
    expect(await update(methodJobJson({ ...JSON.parse(outline) as object, failures: ['low-contrast'] }))).toEqual({ status: 'invalid-transition' });
    expect(await update(methodJobJson({ ...JSON.parse(tooSmall) as object, pixelDigest: '0'.repeat(64) }))).toEqual({ status: 'invalid-transition' });
    expect((await read())[ord]!.methodFailureJson).toBe(outline);
    expect(await update(tooSmall)).toMatchObject({ status: 'updated' });
    expect((await read())[ord]).toMatchObject({ status: 'skipped', needsCheck: true, methodFailureJson: tooSmall, skipReason: 'Too small.' });
    // 18 px tall and 14 px wide, in the middle of 32, as the source draws it.
    const alpha = Uint8Array.from({ length: 32 * 32 }, (_, i) => i % 32 >= 9 && i % 32 < 23 && i >= 7 * 32 && i < 25 * 32 ? 255 : 0);
    const asked = vi.spyOn(shownOutlines, 'readShownOutline').mockResolvedValue({ width: 32, height: 32, alpha });
    expect(await resolveNeedCheckGroupInReview({ jobId: 'method-job', ordinals: [ord], override: 'keep-size', project: s.project, database: s.database,
      readSource: s.publication.readSource })).toEqual({ promoted: 1, stillNeedsCheck: 0, total: 1 });
    expect(asked).toHaveBeenCalledWith(expect.objectContaining({ photoId: 'small-shown' }), expect.objectContaining({ pixelDigest: (JSON.parse(tooSmall) as { pixelDigest: string }).pixelDigest }));
    // The samples of a look read shown outlines too: left in place, every later test here would get this one.
    asked.mockRestore();
    expect((JSON.parse((await read())[ord]!.methodResult!.executionJson) as { subject?: { route?: string } }).subject?.route).toBe('person-outline');
  });

  it('R5 writes nothing at all (no receipt rewrite or digest change) when an action is applied to a row it does not fit', async () => {
    const eligibleSmall = await makeSmallEligibleSource('small-wrong-action', 18);
    const s = await methodJobTestSetup(undefined, false, [eligibleSmall]);
    expect(await s.coordinator.runNext()).toMatchObject({ status: 'ran' });
    const beforeJob = (await s.database.load('method-job')).job!;
    const beforeItems = (await s.database.listItems('method-job')).items;
    const ord = beforeItems.findIndex(item => item.documentRefId === 'small-wrong-action');
    const beforeItem = structuredClone(beforeItems[ord]!);

    const dummyRgba = new Uint8Array(12 * 10 * 4);
    for (let i = 0; i < 12 * 10; i++) dummyRgba.set([40, 40, 40, 255], i * 4);
    const dummyMark = await encodeApprovedMarginMarkPng({ width: 12, height: 10, rgba: dummyRgba });
    const dummyMarginOverride = {
      kind: 'margin-text-leave-out' as const,
      marginText: await buildApprovedMarginTextSetting([dummyMark]),
    };

    // Direct storage call to rewrite a too-small row via margin-text-leave-out or keep-size must be refused without writes.
    expect(await s.database.updateReviewedMethodFailure(
      'method-job', ord, dummyMarginOverride, beforeItem.methodFailureJson!, beforeItem.methodFailureJson!, 'Failed',
    )).toEqual({ status: 'invalid-transition' });
    expect(await s.database.updateReviewedMethodFailure(
      'method-job', ord, 'keep-size', beforeItem.methodFailureJson!, beforeItem.methodFailureJson!, 'Failed',
    )).toEqual({ status: 'invalid-transition' });

    // Apply margin-text-leave-out to a too-small row via resolver: must refuse AND write nothing at all.
    const outcome = await resolveNeedCheckGroupInReview({
      jobId: 'method-job',
      ordinals: [ord],
      override: dummyMarginOverride,
      project: s.project,
      database: s.database,
      readSource: s.publication.readSource,
    });
    expect(outcome).toEqual({ promoted: 0, stillNeedsCheck: 1, total: 1 });
    const afterJob = (await s.database.load('method-job')).job!;
    const afterItems = (await s.database.listItems('method-job')).items;
    expect(afterItems[ord]).toEqual(beforeItem);
    expect(afterJob.updatedAt).toBe(beforeJob.updatedAt);
  });

  it('D3 records sourceHead on staged candidates and derives staleness across Review, waiting line, coverage, badges, and Keep even after a post-stage head mutation', async () => {
    const eligibleSmall = await makeSmallEligibleSource('small-derived-stale', 18);
    const s = await methodJobTestSetup(undefined, false, [eligibleSmall]);
    expect(await s.coordinator.runNext()).toMatchObject({ status: 'ran' });
    const initialItems = (await s.database.listItems('method-job')).items;
    const ord = initialItems.findIndex(item => item.documentRefId === 'small-derived-stale');
    expect(ord).toBeGreaterThanOrEqual(0);

    // Promote via keep-size while head matches; verify sourceHead is recorded on both item receipt and candidate record.
    const promoted = await resolveNeedCheckGroupInReview({
      jobId: 'method-job',
      ordinals: [ord],
      override: 'keep-size',
      project: s.project,
      database: s.database,
      readSource: s.publication.readSource,
    });
    expect(promoted).toEqual({ promoted: 1, stillNeedsCheck: 0, total: 1 });
    const stagedItem = (await s.database.listItems('method-job')).items[ord]!;
    const stagedCandidate = await s.database.readMethodCandidate('method-job', ord);
    expect(stagedItem.methodResult?.sourceHead).toBeDefined();
    expect(stagedCandidate?.sourceHead).toEqual(stagedItem.methodResult?.sourceHead);

    // Mutate the photo's Library head after staging (simulating a write race or later edit).
    const job = (await s.database.load('method-job')).job!;
    const ref = s.project.documents.find(d => d.id === 'small-derived-stale')!;
    ref.source = { kind: 'snapshot', tileDocumentId: 'mutated-after-stage', fidelity: 'editable' };

    const rows = await projectMethodResultRows(s.database, 'method-job', {
      finishedTargets: job.plan.projectMethod!.targets,
      project: s.project,
      projectCreatedAt: job.plan.projectMethod!.projectCreatedAt,
    });
    expect(rows[ord]!.state).toBe('stale');
    expect(rows[ord]!.reason).toBe(PROJECT_METHODS_COPY.stalePhoto);
    expect(passingOrdinals(rows)).not.toContain(ord);

    const waiting = projectMethodWaiting(job, (await s.database.listItems('method-job')).items, undefined, s.project);
    expect(waiting?.label).not.toBe(`${rows.length} ready to keep`);
    const states = (await readProjectPhotoLooks(s.project, s.database)).states;
    expect(states.get('small-derived-stale')).toBeUndefined();
    const coverage = await readProjectMethodCoverage(s.project, [s.version.methodId], s.database);
    expect(coverage.get(s.version.methodId)?.newPhotoIds).toContain('small-derived-stale');

    // Keep refuses the stale staged candidate without mutating the photo.
    expect(await keepProjectMethodResults('method-job', [ord], { database: s.database, ...s.publication })).toEqual(['stale-source']);
    expect(ref.source).toEqual({ kind: 'snapshot', tileDocumentId: 'mutated-after-stage', fidelity: 'editable' });
  });

  it('records sourceHead on failure receipts and treats them as stale on read when the photo head differs', async () => {
    const eligibleSmall = await makeSmallEligibleSource('small-failure-stale', 18);
    const s = await methodJobTestSetup(undefined, false, [eligibleSmall]);
    expect(await s.coordinator.runNext()).toMatchObject({ status: 'ran' });
    const initialItems = (await s.database.listItems('method-job')).items;
    const ord = initialItems.findIndex(item => item.documentRefId === 'small-failure-stale');
    expect(ord).toBeGreaterThanOrEqual(0);
    const failedItem = initialItems[ord]!;
    expect(failedItem.status).toBe('skipped');
    expect(failedItem.needsCheck).toBe(true);
    expect(failedItem.methodFailureSourceHead).toBeDefined();

    const job = (await s.database.load('method-job')).job!;
    // While head matches, the failure receipt stays in needs-check under its original reason.
    const freshRows = await projectMethodResultRows(s.database, 'method-job', {
      finishedTargets: job.plan.projectMethod!.targets,
      project: s.project,
      projectCreatedAt: job.plan.projectMethod!.projectCreatedAt,
    });
    expect(freshRows[ord]!.state).toBe('needs-check');

    // After the photo's Library head changes, the failure receipt is treated as stale on read.
    const ref = s.project.documents.find(d => d.id === 'small-failure-stale')!;
    ref.source = { kind: 'snapshot', tileDocumentId: 'mutated-after-failure', fidelity: 'editable' };

    const staleRows = await projectMethodResultRows(s.database, 'method-job', {
      finishedTargets: job.plan.projectMethod!.targets,
      project: s.project,
      projectCreatedAt: job.plan.projectMethod!.projectCreatedAt,
    });
    expect(staleRows[ord]!.state).toBe('stale');
    expect(staleRows[ord]!.reason).toBe(PROJECT_METHODS_COPY.stalePhoto);
  });

  it('runs photo-and-set-summary capabilities with project set summaries during resolveNeedCheckGroupInReview', async () => {
    const { vi } = await import('vitest');
    const { digestGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
    const { buildMethodCapabilityBinding } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
    const { CAPABILITY_RUNTIME_DIGEST } = await import('@/lib/automation/generalImage/capability/capabilityProof');
    const { createProjectMethodSubmission } = await import('@/lib/automation/project/jobs/projectMethodPlan');
    const { methodSampleWitness } = await import('@/lib/automation/generalImage/methodSampleProof');
    const { IDBFactory } = await import('fake-indexeddb');
    const { AutomationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
    const { AutomationJobCoordinator } = await import('@/lib/automation/project/jobs/coordinator');

    const eligibleSmall = await makeSmallEligibleSource('small-set-cap', 18);
    const s = await methodJobTestSetup(undefined, false, [eligibleSmall]);
    if (s.version.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
    const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 } as const;
    const setCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-review-set',
      name: 'Review Set Check',
      sentence: 'Checks photo against project set during review resolution.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-and-set-summary',
      outputKind: 'verdict',
      limits,
      setReducerSource: 'function reduceSet(rasters, std) { const o = std.u8(2); o[0] = rasters.count >= 3 ? 1 : 0; o[1] = rasters.count; return o; }',
      source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = summary && summary[0] === 1 ? 1 : 0; o[1] = o[0] ? 0 : 1; return o; }',
      proofDigest: '7'.repeat(64),
    });
    const capDef = { ...s.version.definition, artifact: { ...s.version.definition.artifact, capabilities: [setCap] } };
    const capVersion = { ...s.version, definition: capDef, contentDigest: await digestGeneralImageMethodDefinition(capDef) };
    const capProof = { ...s.proof, methodContentDigest: capVersion.contentDigest };
    const witnesses = await Promise.all(s.sources.map(src => methodSampleWitness(src.identity, src)));
    const db = new AutomationJobsDatabase({ indexedDb: new IDBFactory(), databaseName: `rev-set-${crypto.randomUUID()}`, readProject: async () => s.project });
    await db.submit(await createProjectMethodSubmission({
      id: 'review-set-job',
      dedupeKey: 'review-set-job',
      project: s.project,
      version: capVersion,
      proof: capProof,
      targets: s.sources.map((src, idx) => ({ documentRefId: src.identity, source: witnesses[idx]! })),
    }));
    let closedCount = 0;
    const reducedCounts: number[] = [];
    const openCapabilitySandbox = vi.fn(async () => ({
      reduceSet: async (rasters: { readonly count: number }) => {
        reducedCounts.push(rasters.count);
        return { summary: new Uint8Array([rasters.count >= 3 ? 1 : 0, rasters.count]), elapsedMs: 1, usedBytes: 2, fuelRemaining: 100 };
      },
      executePhoto: async (_photo: unknown, summary?: Uint8Array) => {
        const ok = Boolean(summary && summary[0] === 1);
        return {
          result: { kind: 'verdict' as const, pass: ok, reasonCode: ok ? 0 : 1, reasonText: ok ? '' : 'missing-summary' },
          elapsedMs: 1,
          usedBytes: 2,
          fuelRemaining: 100,
        };
      },
      close: async () => { closedCount++; },
    }));
    const coord = new AutomationJobCoordinator({
      database: db,
      ownerId: 'tab',
      getRuntime: () => null,
      getProject: async () => s.project,
      projectMethod: { readSource: s.publication.readSource, openCapabilitySandbox },
    });
    await coord.runNext();

    const items = (await db.listItems('review-set-job')).items;
    const smallOrdinal = items.findIndex(item => item.documentRefId === 'small-set-cap');
    expect(items[smallOrdinal]?.status).toBe('skipped');

    reducedCounts.length = 0;
    closedCount = 0;
    openCapabilitySandbox.mockClear();

    const outcome = await resolveNeedCheckGroupInReview({
      jobId: 'review-set-job',
      ordinals: [smallOrdinal],
      override: 'keep-size',
      project: s.project,
      database: db,
      readSource: s.publication.readSource,
      openCapabilitySandbox,
    });

    expect(outcome).toEqual({ promoted: 1, stillNeedsCheck: 0, total: 1 });
    expect(reducedCounts).toEqual([4]);
    expect(openCapabilitySandbox).toHaveBeenCalledTimes(1);
    expect(closedCount).toBe(1);
  });

  it('toggles a bound capability off/on across versions and removes it cleanly via saveToggledCapabilityToLook / removeCapabilityFromLook', async () => {
    const { vi } = await import('vitest');
    const { IDBFactory } = await import('fake-indexeddb');
    const {
      buildSavedCapability,
      CAPABILITY_PROOF_SCHEMA,
      CAPABILITY_RUNTIME_DIGEST,
      computeCapabilityOutputDigest,
      computeCapabilityTaskDigest,
      finalizeCapabilityProof,
    } = await import('@/lib/automation/generalImage/capability/capabilityProof');
    const {
      CAPABILITY_RUNTIME_ID,
      CAPABILITY_STD_REVISION,
      computeCapabilitySourceDigest,
    } = await import('@/lib/automation/generalImage/capability/capabilityProtocol');
    const { buildMethodCapabilityBindingFromSaved } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
    const { digestGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
    const { isMethodCapabilityBindingEnabled } = await import('@/lib/automation/generalImage/methodRecipeTypes');
    const { readSavedProjectMethods } = await import('./projectMethodSavedLooks');
    const { saveProject } = await import('@/lib/library/libraryDb');
    const { acceptProjectSample, proveProjectMethod, saveProvenProjectMethod, tryProjectMethodOnSamples } = await import('./projectMethodFlow');
    const { AutomationJobsDatabase } = await import('@/lib/automation/project/jobs/database');

    const prevIdb = globalThis.indexedDB;
    globalThis.indexedDB = new IDBFactory();
    try {
      const s = await methodJobTestSetup();
      await saveProject(s.project);
      if (s.version.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
      const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 } as const;
      const verdictSource = 'function run(photo, std) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }';
      const sampleDigests = ['1'.repeat(64), '2'.repeat(64)];
      const heldOutDigests = ['3'.repeat(64), '4'.repeat(64), '5'.repeat(64), '6'.repeat(64)];
      const passOut = computeCapabilityOutputDigest({ kind: 'verdict', pass: true, reasonCode: 0, reasonText: '' });
      const failOut = computeCapabilityOutputDigest({ kind: 'verdict', pass: false, reasonCode: 2, reasonText: 'Kit with several separate parts.' });
      const taskDigest = computeCapabilityTaskDigest({
        taskKind: 'verdict',
        outputKind: 'verdict',
        stage: 'pre-check',
        thresholdPolicyName: null,
        samples: [
          { photoDigest: sampleDigests[0]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
          { photoDigest: sampleDigests[1]!, width: 16, height: 16, expected: { kind: 'verdict', pass: false, allowedReasonCodes: [2] } },
        ],
        heldOut: [
          { photoDigest: heldOutDigests[0]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
          { photoDigest: heldOutDigests[1]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
          { photoDigest: heldOutDigests[2]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
          { photoDigest: heldOutDigests[3]!, width: 16, height: 16, expected: { kind: 'verdict', pass: false, allowedReasonCodes: [2] } },
        ],
      });
      const capProof = finalizeCapabilityProof({
        schema: CAPABILITY_PROOF_SCHEMA,
        languageVersion: CAPABILITY_RUNTIME_ID,
        stdRevision: CAPABILITY_STD_REVISION,
        runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
        taskDigest,
        taskKind: 'verdict',
        outputKind: 'verdict',
        inputKind: 'photo-rgba8',
        stage: 'pre-check',
        thresholdPolicyName: null,
        limits,
        sourceDigest: computeCapabilitySourceDigest({ runtime: CAPABILITY_RUNTIME_ID, stdRevision: CAPABILITY_STD_REVISION, source: verdictSource }),
        setSummaryDigest: null,
        status: 'proven',
        attemptsUsed: 1,
        distinctHeldOut: 4,
        samplePhotoDigests: sampleDigests,
        heldOutPhotoDigests: heldOutDigests,
        samples: [
          { photoId: 's0', photoDigest: sampleDigests[0]!, width: 16, height: 16, passed: true, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 50, usedBytes: 2, outputDigest: passOut },
          { photoId: 's1', photoDigest: sampleDigests[1]!, width: 16, height: 16, passed: true, score: { kind: 'verdict', passed: true, actualPass: false, expectedPass: false, reasonCode: 2, failureReason: null }, fuelUsed: 50, usedBytes: 2, outputDigest: failOut },
        ],
        heldOut: [
          { photoId: 'h0', photoDigest: heldOutDigests[0]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 50, usedBytes: 2, outputDigest: passOut },
          { photoId: 'h1', photoDigest: heldOutDigests[1]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 50, usedBytes: 2, outputDigest: passOut },
          { photoId: 'h2', photoDigest: heldOutDigests[2]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 50, usedBytes: 2, outputDigest: passOut },
          { photoId: 'h3', photoDigest: heldOutDigests[3]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: false, expectedPass: false, reasonCode: 2, failureReason: null }, fuelUsed: 50, usedBytes: 2, outputDigest: failOut },
        ],
      });
      const savedCap = buildSavedCapability({ source: verdictSource, proof: capProof });
      const verdictBinding = await buildMethodCapabilityBindingFromSaved(savedCap, {
        capabilityId: 'hold-kits',
        name: 'Hold kits',
        sentence: 'Hold multi-part kits for review.',
      });
      const capDef = {
        ...s.version.definition,
        artifact: { ...s.version.definition.artifact, capabilities: [verdictBinding] },
      };
      const v1 = {
        ...s.version,
        definition: capDef,
        contentDigest: await digestGeneralImageMethodDefinition(capDef),
      };
      const openSandbox = vi.fn(async () => ({
        reduceSet: async () => ({ summary: new Uint8Array(0), elapsedMs: 1, usedBytes: 0, fuelRemaining: 100 }),
        executePhoto: async () => ({
          result: { kind: 'verdict' as const, pass: true, reasonCode: 0, reasonText: '' },
          elapsedMs: 1,
          usedBytes: 2,
          fuelRemaining: 100,
        }),
        close: async () => {},
      }));
      const sampleIds = s.sources.slice(0, 3).map(src => src.identity);
      const trials = await tryProjectMethodOnSamples(
        s.project, v1, {}, sampleIds, s.publication.readSource,
        undefined, undefined, undefined, null, undefined, undefined, openSandbox,
      );
      for (const trial of trials) expect(await acceptProjectSample(trial)).toBe(true);
      const proved = await proveProjectMethod(v1, {}, trials);
      expect(proved).not.toBeNull();
      const jobsDb = new AutomationJobsDatabase({
        indexedDb: new IDBFactory(),
        databaseName: `cap-toggle-${crypto.randomUUID()}`,
        readProject: async () => s.project,
      });
      const savedV1 = await saveProvenProjectMethod(s.project.id, proved!.context, proved!.proof, {
        capabilityProofs: { 'hold-kits': savedCap },
        savedAt: 1_700_000_000_000,
        capabilityUpdatedAt: { 'hold-kits': 1_700_000_000_000 },
        jobsDatabase: jobsDb,
      });
      expect(savedV1).toBe('saved');

      const readLatest = async () => (await readSavedProjectMethods(s.project.id))!.methods.find(m => m.methodId === v1.methodId)!;

      // Turn step OFF -> Version 2 (sandbox never opened because binding is disabled)
      openSandbox.mockClear();
      const offOutcome = await saveToggledCapabilityToLook({
        project: s.project,
        savedMethod: await readLatest(),
        capabilityId: 'hold-kits',
        enabled: false,
        readSource: s.publication.readSource,
        markSet: null,
        openCapabilitySandbox: openSandbox,
        jobsDatabase: jobsDb,
        now: 1_700_000_060_000,
      });
      expect(offOutcome).toEqual({ status: 'saved', name: v1.definition.name, version: 2, stepName: 'Hold kits' });
      expect(openSandbox).not.toHaveBeenCalled();

      const afterOff = await readLatest();
      const v2 = afterOff.versions.at(-1)!;
      expect(v2.version.version).toBe(2);
      expect(v2.capabilityUpdatedAt?.['hold-kits']).toBe(1_700_000_060_000);
      const v2Cap = v2.version.definition.schema === 'general-image-method-v6'
        ? v2.version.definition.artifact.capabilities?.[0]
        : undefined;
      expect(v2Cap && isMethodCapabilityBindingEnabled(v2Cap)).toBe(false);

      // Turn step back ON -> Version 3
      const onOutcome = await saveToggledCapabilityToLook({
        project: s.project,
        savedMethod: afterOff,
        capabilityId: 'hold-kits',
        enabled: true,
        readSource: s.publication.readSource,
        markSet: null,
        openCapabilitySandbox: openSandbox,
        jobsDatabase: jobsDb,
        now: 1_700_000_120_000,
      });
      expect(onOutcome).toEqual({ status: 'saved', name: v1.definition.name, version: 3, stepName: 'Hold kits' });
      expect(openSandbox).toHaveBeenCalledTimes(1);

      // Remove step permanently -> Version 4 (also exercises version pruning across 3-version cap)
      const removeOutcome = await removeCapabilityFromLook({
        project: s.project,
        savedMethod: await readLatest(),
        capabilityId: 'hold-kits',
        readSource: s.publication.readSource,
        markSet: null,
        openCapabilitySandbox: openSandbox,
        jobsDatabase: jobsDb,
        now: 1_700_000_180_000,
      });
      expect(removeOutcome).toEqual({ status: 'saved', name: v1.definition.name, version: 4, stepName: 'Hold kits' });
      const afterRemove = await readLatest();
      const v4 = afterRemove.versions.at(-1)!;
      expect(v4.version.version).toBe(4);
      expect(v4.version.definition.schema === 'general-image-method-v6' ? v4.version.definition.artifact.capabilities : undefined).toBeUndefined();
      expect(v4.capabilityUpdatedAt).toBeUndefined();
    } finally {
      globalThis.indexedDB = prevIdb;
    }
  });
});
