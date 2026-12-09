import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { describePendingPaidAction } from '@/lib/automation/generalImage/paidActionDisclosure';
import { declaredExtraPaidSlots, plannedExtraSlotHolds } from '@/lib/automation/generalImage/paidTurnCalls';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { LIVE_TASK_NEAR_MISS, keepGroundingEvidence, liveTaskImageServiceCheck, liveTaskOptions, liveTaskPaidShownBeforeStart, liveTaskSeconds, liveTaskSpend, liveTaskWorkerNamespace, liveTimelineGaps, providerUsage, rebaseLiveTimelineEvent, refusedRequest } from './liveTask';

const base = ['--allow-live', '--image', '/tmp/photo.png', '--goal', 'Ground the product.', '--out', '/tmp/run'];

describe('live task options', () => {
  it('needs an explicit live flag, an image, a goal and an output directory, all absolute', () => {
    expect(liveTaskOptions(base)).toMatchObject({ image: '/tmp/photo.png', mask: null, goal: 'Ground the product.', out: '/tmp/run', toolkitImage: null, sam31: null, maxModelCostMicros: 1_260_000, maxImageCostMicros: 0 });
    expect(() => liveTaskOptions(base.slice(1))).toThrow('--allow-live');
    expect(() => liveTaskOptions(['--allow-live', '--image', '/tmp/photo.png', '--out', '/tmp/run'])).toThrow('--goal');
    expect(() => liveTaskOptions(['--allow-live', '--image', 'photo.png', '--goal', 'x', '--out', '/tmp/run'])).toThrow('absolute');
    expect(() => liveTaskOptions([...base, '--mask', 'mask.png'])).toThrow('absolute');
  });

  it('takes the toolkit image, a cost allowance and a complete segmentation triple', () => {
    const sam = ['--sam31-python', '/opt/python', '--sam31-checkpoint', '/opt/sam.pt', '--sam31-code-root', '/opt/sam'];
    expect(liveTaskOptions([...base, '--toolkit-image', 'worker:toolkit', '--max-model-cost-micros', '500000', '--mask', '/tmp/mask.png', ...sam])).toMatchObject({ toolkitImage: 'worker:toolkit', maxModelCostMicros: 500_000, mask: '/tmp/mask.png', sam31: { python: '/opt/python', checkpoint: '/opt/sam.pt', codeRoot: '/opt/sam' } });
    expect(() => liveTaskOptions([...base, ...sam.slice(0, 4)])).toThrow('together');
    expect(() => liveTaskOptions([...base, '--max-model-cost-micros', '5'])).toThrow('--max-model-cost-micros');
  });

  it('takes an image allowance, 0 by default, validated like the model allowance', () => {
    expect(liveTaskOptions([...base, '--max-image-cost-micros', '1000000']).maxImageCostMicros).toBe(1_000_000);
    expect(liveTaskOptions([...base, '--max-image-cost-micros', '0']).maxImageCostMicros).toBe(0);
    for (const bad of ['-1', '1.5', 'many', '20000001']) expect(() => liveTaskOptions([...base, '--max-image-cost-micros', bad])).toThrow('--max-image-cost-micros');
    expect(() => liveTaskOptions([...base, '--max-image-cost-micros'])).toThrow('--max-image-cost-micros');
  });

  it('refuses an image allowance with no image service to spend it on, or too small for one request', () => {
    expect(() => liveTaskImageServiceCheck({ maxImageCostMicros: 0 }, { imageCost: null })).not.toThrow();
    expect(() => liveTaskImageServiceCheck({ maxImageCostMicros: 1_000_000 }, { imageCost: null })).toThrow('--image-cost-micros');
    expect(() => liveTaskImageServiceCheck({ maxImageCostMicros: 100_000 }, { imageCost: 250_000 })).toThrow('at least one image request');
    expect(() => liveTaskImageServiceCheck({ maxImageCostMicros: 1_000_000 }, { imageCost: 250_000 })).not.toThrow();
  });

  it('records the paid line shown before start as the panel would show it, and none where it cannot know it', () => {
    const run = { maxImageCostMicros: 2_000_000, paidGraphicPrint: true, markedArea: false }, service = { imageCost: 1_500_000 };
    const plain = { assets: [{ id: 'source', role: 'source' }] };
    const graphic = { assets: [...plain.assets, { id: 'logo', role: 'reference' }], approvedImageReferences: [{ assetId: 'logo' }] };
    // The live task's Start turn always carries the near-miss slot (LIVE_TASK_NEAR_MISS), so the line shows it too.
    expect(liveTaskPaidShownBeforeStart(run, service, plain, null)).toEqual({ images: 1, heldMicros: 1_700_000, tries: 2 });
    expect(liveTaskPaidShownBeforeStart(run, service, graphic, null)).toEqual({ images: 1, heldMicros: 1_900_000, tries: 3 });
    expect(liveTaskPaidShownBeforeStart({ ...run, paidGraphicPrint: false }, service, graphic, null)).toEqual({ images: 1, heldMicros: 1_700_000, tries: 2 });
    // An allowance that covers only the first call shows one call, as the turn plans no extra.
    expect(liveTaskPaidShownBeforeStart({ ...run, maxImageCostMicros: 1_500_000 }, service, plain, null)).toEqual({ images: 1, heldMicros: 1_500_000, tries: 1 });
    // Beside a marked area the panel shows the service's regional hold, which this tool does not read.
    expect(liveTaskPaidShownBeforeStart({ ...run, markedArea: true }, service, graphic, null)).toBeNull();
    expect(liveTaskPaidShownBeforeStart({ ...run, maxImageCostMicros: 0 }, service, graphic, null)).toBeNull();
    expect(liveTaskPaidShownBeforeStart(run, { imageCost: null }, graphic, null)).toBeNull();
  });

  it('writes what the task reserved against both limits, and each step’s seconds since the task started', () => {
    expect(liveTaskSpend({ modelCostMicros: 231_000, imageCostMicros: 250_000 }, { maxModelCostMicros: 1_260_000, maxImageCostMicros: 1_000_000 }))
      .toEqual({ modelCostMicros: 231_000, maxModelCostMicros: 1_260_000, imageCostMicros: 250_000, maxImageCostMicros: 1_000_000, imageReceipts: [] });
    expect(liveTaskSeconds(null, 5_000)).toBe(0);
    expect(liveTaskSeconds(1_000, 45_260)).toBe(44.3);
    expect(liveTaskSeconds(5_000, 1_000)).toBe(0);
  });

  it('records what a refused request asked for without its pixels or program', () => {
    expect(refusedRequest(JSON.stringify({ taskId: 't', intentEpoch: 0, program: 'secret program', assets: [{ rgbaBase64: 'AAAA' }], maskRegionIds: ['region_1_1'], operation: { kind: 'derive', operation: 'dilate' } }))).toEqual({ intentEpoch: 0, maskRegionIds: ['region_1_1'], operation: { kind: 'derive', operation: 'dilate' } });
    expect(refusedRequest('{')).toBeNull();
    expect(refusedRequest(undefined)).toBeNull();
  });

  it('isolates private-port container cleanup from the shared worker and other private ports', () => {
    expect(liveTaskWorkerNamespace(48732)).toBeUndefined();
    expect(liveTaskWorkerNamespace(48798)).toBe('live-task-48798');
    expect(liveTaskWorkerNamespace(48798)).not.toBe(liveTaskWorkerNamespace(48799));
  });
  it('warms the supplied photo only when requested', () => {
    expect(liveTaskOptions(base).prewarmPhoto).toBe(false);
    expect(liveTaskOptions([...base, '--prewarm-photo']).prewarmPhoto).toBe(true);
  });
  it('serves on 48732 unless another port is named, so it can run beside a running engine', () => {
    expect(liveTaskOptions(base).port).toBe(48732);
    expect(liveTaskOptions([...base, '--port', '48799']).port).toBe(48799);
    for (const bad of ['80', '70000', 'x']) expect(() => liveTaskOptions([...base, '--port', bad])).toThrow('--port');
  });

  it('ranks the wall time no step covers, counting overlapping steps once', () => {
    const result = liveTimelineGaps([{ startMs: 100, endMs: 400 }, { startMs: 200, endMs: 300 }, { startMs: 900, endMs: 1000 }, { startMs: -50, endMs: 20 }], 1200);
    expect(result.coveredMs).toBe(20 + 300 + 100);
    expect(result.gaps).toEqual([{ startMs: 400, ms: 500 }, { startMs: 1000, ms: 200 }, { startMs: 20, ms: 80 }]);
  });

  it('moves setup timestamps to the task clock without changing elapsed durations or inventing headers', () => {
    const event = { kind: 'worker' as const, startMs: 100, headersMs: 120, endMs: 150, elapsedMs: 50 };
    expect(rebaseLiveTimelineEvent(event, 200)).toEqual({ kind: 'worker', startMs: -100, headersMs: -80, endMs: -50, elapsedMs: 50 });
    expect(event.headersMs).toBe(120);
    expect(rebaseLiveTimelineEvent({ kind: 'sam', startMs: 100, endMs: 150 }, 200)).toEqual({ kind: 'sam', startMs: -100, endMs: -50 });
  });

  it('reads token counts from a provider body and nothing else', () => {
    expect(providerUsage(JSON.stringify({ model: 'm', output_text: 'secret', usage: { input_tokens: 10, output_tokens: 5, input_tokens_details: { cached_tokens: 2 }, output_tokens_details: { reasoning_tokens: 3 } } })))
      .toEqual({ model: 'm', inputTokens: 10, outputTokens: 5, cachedTokens: 2, reasoningTokens: 3 });
    expect(providerUsage(JSON.stringify({ input_tokens: 7 }))).toEqual({ inputTokens: 7 });
    expect(providerUsage(JSON.stringify({ reasoning: { effort: 'none' } }))).toEqual({ reasoningEffort: 'none' });
    expect(providerUsage('{')).toBeNull();
  });
});

describe('grounding evidence for a points query', () => {
  it('keeps the clicks and label of a segment-points query beside its masks, and leaves a text query as it was', async () => {
    const { mkdtemp, readdir } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const out = await mkdtemp(join(tmpdir(), 'live-task-evidence-'));
    const diagnostics = { evidence: [] as unknown[], images: 0 };
    const reply = JSON.stringify({ masks: [{ alpha8Base64: Buffer.from([255]).toString('base64'), width: 1, height: 1, score: 0.9, label: 'plug' }] });
    const clicks = { foreground: [[7420, 5180], [7550, 5240]], background: [[6950, 4800]], box: { left: 1, top: 2, right: 3, bottom: 4 } };
    await keepGroundingEvidence(out, 'sam/scene-query', JSON.stringify({ kind: 'segment-points', label: 'plug', prompt: clicks, source: { data: 'AAAA' } }), reply, diagnostics);
    expect(diagnostics.evidence[0]).toMatchObject({ index: 0, kind: 'segment-points', label: 'plug', prompt: clicks, masks: [{ file: 'sam-0-0.png', label: 'plug' }] });
    expect(JSON.stringify(diagnostics.evidence)).not.toContain('AAAA');
    await keepGroundingEvidence(out, 'sam/scene-query', JSON.stringify({ kind: 'segment-text', text: 'plug' }), reply, diagnostics);
    expect(Object.keys(diagnostics.evidence[1] as object)).toEqual(['index', 'kind', 'text', 'box', 'masks']);
    expect((await readdir(out)).sort()).toEqual(['sam-0-0.png', 'sam-1-0.png']);
  });
});

describe('the live task near-miss slot (review round 2)', () => {
  it("ATTACK: the line recorded as shown before start covers the turn the 'auto' controller plans", () => {
    const worker = { status: vi.fn(), imageEdit: vi.fn() } as unknown as GeneralImageWorkerPort;
    const controller = createGeneralImageTaskController(worker, {} as never, { createTaskId: () => 'live-task', nearMissSecondPaid: LIVE_TASK_NEAR_MISS });
    const view = controller.getSnapshot();
    const run = { maxImageCostMicros: 2_000_000, paidGraphicPrint: true, markedArea: false }, service = { imageCost: 1_500_000 };
    const plain = { assets: [{ id: 'source', role: 'source' }] } as never;
    const shownLine = liveTaskPaidShownBeforeStart(run, service, plain, view)!;
    // What the controller plans for that Start turn (planTurn: the declared slots that fit the allowance).
    const plannedExtras = plannedExtraSlotHolds({ declared: view.paidStartExtraSlots ?? [], firstCallHoldMicros: 1_500_000, maxCallHoldMicros: 1_500_000, headroomMicros: run.maxImageCostMicros });
    expect(declaredExtraPaidSlots({ nearMissRefine: true })).toEqual(['near-miss']);
    expect(shownLine.tries ?? shownLine.images).toBeGreaterThanOrEqual(1 + plannedExtras.length);
    expect(shownLine.heldMicros).toBeGreaterThanOrEqual(1_500_000 + plannedExtras.reduce((a, b) => a + b, 0));
    controller.dispose();
  });
});
