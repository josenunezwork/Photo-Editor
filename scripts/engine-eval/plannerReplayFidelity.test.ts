/**
 * Planner replay fidelity: the replay's agreement reference is the capture's turn-1 plan program, and it must be what
 * the planner sent on that turn. The capture recorder (`createFrozenReplayRecorder`) stores the parsed plan reply in
 * `observeProposal`, then `observeView` overwrites the same turn with the task's current program on every change,
 * after the host's repair ladder has spliced in its own sources (a competition alternative, the paid regional
 * removal). On the three livebank "SALE sticker" captures the replay therefore compares today's planner reply with the
 * host's last applied fallback, not with the live planner reply.
 *
 * Fixed (q4-replyrecord): the recorder now also writes the plan turn's own reply as `programs/<turn>.reply.json`
 * (`replyFile`), and the replay uses it as the reference when present. The applied `programs/<turn>.json` keeps the
 * host's rewrite, so a capture without a reply file (every capture recorded before the fix) still compares against
 * the rewrite: the old pin below stays true for those. Synthetic programs only; no photo is read.
 *
 * Fixed (q4-replyscore; found by q4-rerecord): the replay rebuilt every request with the image service on
 * (`imageServicesAllowed`, `scene.generativeEditAvailable`), so for a capture recorded with no image provider it
 * advertised the `generative` Source and its hint sentence, which the live planner never saw (about 1.6 kB more prompt
 * on the re-recorded livebank). The bank now stamps the capture's `imageServicesAllowed` from the live receipt and the
 * replay rebuilds from it (`--image-services capture`, the default); an unstamped capture keeps the service on.
 *
 * Fixed (q4-promptoffset): the replayed prompt was still 19 bytes shorter than live on all 19 livebank-reply2 captures:
 * with the service off, the live plan turn refuses `source:generative` (`layerProgramFlow.ts` runInitialPlanCall), so
 * its context reads `"refusedRungs":["source:generative"]` where the rebuild sent `[]`. The rebuild now refuses it
 * whenever the service is off. New captures also carry the plan request's own facts (`planRequest`), which the replay
 * uses verbatim: a paid run may allow the service yet refuse generative on its first plan.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createFrozenReplayRecorder } from './frozenCapture';
import { rebuildFirstTurn } from './plannerReplay';
import { projectAgyRequest } from '../generalImageWorker/agyCliProtocol';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { replySignature } from './plannerReplayScore';

type Turn = Awaited<ReturnType<GeneralImageWorkerPort['propose']>>;
type Request = Parameters<GeneralImageWorkerPort['propose']>[0];

const SIZE = 64;
const SHA = createHash('sha256').update('planner-replay-fidelity').digest('hex');
const tempDirs: string[] = [];
afterEach(async () => { await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

const layerId = 'remove-sticker';
const query = { id: 'sticker', query: { kind: 'find', noun: 'red sticker', count: 'one' } } as const;
/** The planner's own turn-1 reply: the on-device mark remover. */
const planReply = {
  kind: 'layer-program-plan' as const,
  intent: [{ id: 'i1', say: 'Remove the red sticker.', layerId }],
  queries: [query],
  pre: [{ id: layerId, kind: 'patch' as const, where: { part: 'sticker' }, source: { op: 'remove-mark', params: { left: 3700, top: 3700, right: 6300, bottom: 6300 } }, detail: 'none' as const }],
  reframe: null,
  post: [],
  summary: 'Remove the sticker on device.',
};

function program(source: unknown, attempts: readonly unknown[]): LayerProgram {
  const parsed = parseLayerProgram({
    programId: 'lp-live-task', sourceSha256: SHA, steerEpoch: 0, intent: planReply.intent, queries: planReply.queries,
    pre: [{ ...planReply.pre[0], source }], reframe: null, post: [], attempts,
  });
  if (!parsed) throw new Error('The synthetic program must satisfy the contract.');
  return parsed;
}

interface RecordedTurnOne { readonly root: string; readonly applied: unknown; readonly reply: unknown; readonly replyFile: string | undefined }

/** Records one live task: the plan reply, then each program the task held, then writes the capture. */
async function recordTurnOne(views: readonly LayerProgram[], request: Request = { role: 'planner' } as unknown as Request): Promise<RecordedTurnOne> {
  const root = await mkdtemp(join(tmpdir(), 'planner-replay-fidelity-'));
  tempDirs.push(root);
  const recorder = createFrozenReplayRecorder({ runKey: 'r', workingWidth: SIZE, workingHeight: SIZE, workingSourceSha256: SHA });
  const turn = recorder.beginTurn();
  expect(recorder.observeProposal(turn, request, planReply as unknown as Turn['proposal'])).toBe(true);
  for (const view of views) recorder.observeView({ layerProgram: view });
  const capture = await recorder.write(join(root, 'runs', 'r'), { layerProgram: views.at(-1) ?? null });
  await writeFile(join(root, 'runs', 'r', 'capture.json'), JSON.stringify(capture));
  const plan = capture?.programs.find(entry => entry.turnIndex === 1 && entry.mode === 'plan');
  expect(plan?.file).toBe('runs/r/programs/1.json');
  const read = async (file: string) => JSON.parse(await readFile(join(root, file), 'utf8')) as unknown;
  return { root, applied: await read(plan!.file), reply: plan?.replyFile ? await read(plan.replyFile) : undefined, replyFile: plan?.replyFile };
}

/** The applied turn-1 program: what every capture recorded before the reply file existed. */
async function recordedTurnOne(views: readonly LayerProgram[]): Promise<unknown> {
  return (await recordTurnOne(views)).applied;
}

describe('planner replay reference = the live turn-1 planner reply', () => {
  it('control: with no host rewrite, the turn-1 program carries the planner source', async () => {
    const asPlanned = program(planReply.pre[0].source, []);
    const saved = await recordedTurnOne([asPlanned]);
    expect(replySignature(saved)?.opKinds).toEqual(['patch:op:remove-mark']);
  });

  // The applied program still holds the host's rewrite (that is what it is); captures without a reply file compare
  // against it, so these old pins stay true for them. The cases below read the reply file instead.
  it.fails('keeps the planner source on turn 1 after the host splices in its paid regional removal', async () => {
    const asPlanned = program(planReply.pre[0].source, []);
    const afterHostLadder = program(
      { generative: { kind: 'remove', prompt: 'the surface continuing unbroken where the sticker was', refs: [] } },
      [
        { attemptId: 'att-1', layerId, rung: 'source:op:remove-mark', sourceKind: 'source:op:remove-mark', outcome: 'refused', reason: 'Patch synthesis is not offered when LaMa can inpaint the region.', costMicros: 0 },
        { attemptId: 'att-2', layerId, rung: 'source:generative', sourceKind: 'source:generative', outcome: 'applied', costMicros: 0, replacementLayerIds: [layerId] },
      ],
    );
    const saved = await recordedTurnOne([asPlanned, afterHostLadder]);
    expect(replySignature(saved)?.opKinds).toEqual(['patch:op:remove-mark']);
  });

  it.fails('keeps the planner source on turn 1 after a host competition alternative replaces it', async () => {
    const asPlanned = program(planReply.pre[0].source, []);
    const afterAlternative = program({ inpaint: 'donor' }, [
      { attemptId: 'att-1', layerId, rung: `host:competition-alternative:${layerId}:donor`, sourceKind: 'source:inpaint:donor', outcome: 'applied', costMicros: 0 },
    ]);
    const saved = await recordedTurnOne([asPlanned, afterAlternative]);
    expect(replySignature(saved)?.opKinds).toEqual(['patch:op:remove-mark']);
  });

  const hostRewrites = (): Readonly<Record<string, LayerProgram>> => ({
    regional: program(
      { generative: { kind: 'remove', prompt: 'the surface continuing unbroken where the sticker was', refs: [] } },
      [
        { attemptId: 'att-1', layerId, rung: 'source:op:remove-mark', sourceKind: 'source:op:remove-mark', outcome: 'refused', reason: 'Patch synthesis is not offered when LaMa can inpaint the region.', costMicros: 0 },
        { attemptId: 'att-2', layerId, rung: 'source:generative', sourceKind: 'source:generative', outcome: 'applied', costMicros: 0, replacementLayerIds: [layerId] },
      ],
    ),
    alternative: program({ inpaint: 'donor' }, [
      { attemptId: 'att-1', layerId, rung: `host:competition-alternative:${layerId}:donor`, sourceKind: 'source:inpaint:donor', outcome: 'applied', costMicros: 0 },
    ]),
  });

  for (const [name, rewrite] of Object.entries(hostRewrites())) {
    it(`the reply file keeps the planner source after a host ${name} rewrite, and the replay compares against it`, async () => {
      const asPlanned = program(planReply.pre[0].source, []);
      const recorded = await recordTurnOne([asPlanned, rewrite]);
      expect(recorded.replyFile).toBe('runs/r/programs/1.reply.json');
      expect(replySignature(recorded.reply)?.opKinds).toEqual(['patch:op:remove-mark']);
      expect(replySignature(recorded.applied)?.opKinds).not.toEqual(['patch:op:remove-mark']);
      // The replay's reference choice on this capture: the reply, labelled as such.
      await writeCaptureRecord(recorded.root);
      const rebuilt = await rebuildFirstTurn(recorded.root, 'r', new AbortController().signal);
      expect(rebuilt.ok && rebuilt.turn.referenceSource).toBe('reply');
      expect(rebuilt.ok && rebuilt.turn.reference?.opKinds).toEqual(['patch:op:remove-mark']);
    });
  }
});

/** A minimal live-task record beside the recorded programs, with a synthetic flat source, so the replay can rebuild it. */
async function writeCaptureRecord(root: string, extra: Record<string, unknown> = {}): Promise<void> {
  const capture = JSON.parse(await readFile(join(root, 'runs', 'r', 'capture.json'), 'utf8')) as unknown;
  const data = new Uint8Array(SIZE * SIZE * 4).fill(180);
  await writeFile(join(root, 'runs', 'r', 'source.png'), encodeRgba8Png({ width: SIZE, height: SIZE, data }));
  await writeFile(join(root, 'runs', 'r.json'), JSON.stringify({
    schemaVersion: 1, captureKind: 'live-task', runKey: 'r', taskId: 'r', prompt: 'Remove the red sticker.',
    approvedArea: 'engine-finds-it', workingWidth: SIZE, workingHeight: SIZE, sourceFile: 'runs/r/source.png', capturedReplay: capture, ...extra,
  }));
}

const promptText = (request: unknown): string => {
  const projected = projectAgyRequest(request as GeneralImageModelRequest);
  return [projected.systemAppend, ...projected.promptBlocks.flatMap(block => block.type === 'text' ? [block.text] : [])].join('\n');
};

describe('planner replay asks the live question', () => {
  it('a capture recorded with no image service is rebuilt without the generative Source', async () => {
    const recorded = await recordTurnOne([program(planReply.pre[0].source, [])]);
    await writeCaptureRecord(recorded.root, { imageServicesAllowed: false });
    const rebuilt = await rebuildFirstTurn(recorded.root, 'r', new AbortController().signal);
    if (!rebuilt.ok) throw new Error(`rebuild failed: ${rebuilt.reason}`);
    expect(rebuilt.turn.imageServices).toEqual({ allowed: false, from: 'capture', generativeEditAvailable: false, refusedRungs: ['source:generative'] });
    const text = promptText(rebuilt.turn.request);
    // The live no-provider turn offers only on-device Sources.
    expect(text).toContain('Use deterministic on-device Sources');
    expect(text).not.toContain('"generative"');
    // ...and its plan context refuses the generative rung, as the live task's first plan does with the service off.
    expect(rebuilt.turn.request.layerProgram?.refusedRungs).toEqual(['source:generative']);
    expect(text).toContain('"refusedRungs":["source:generative"]');
    // `--image-services on` asks the old question on the same capture.
    const forced = await rebuildFirstTurn(recorded.root, 'r', new AbortController().signal, 'on');
    if (!forced.ok) throw new Error(`rebuild failed: ${forced.reason}`);
    expect(forced.turn.imageServices).toEqual({ allowed: true, from: 'override', generativeEditAvailable: true, refusedRungs: [] });
    expect(promptText(forced.turn.request)).toContain('"generative"');
  });

  it('an unstamped capture keeps today\'s request (service on), and `off` removes the generative Source', async () => {
    const recorded = await recordTurnOne([program(planReply.pre[0].source, [])]);
    await writeCaptureRecord(recorded.root);
    const signal = new AbortController().signal;
    const byDefault = await rebuildFirstTurn(recorded.root, 'r', signal);
    const on = await rebuildFirstTurn(recorded.root, 'r', signal, 'on');
    const off = await rebuildFirstTurn(recorded.root, 'r', signal, 'off');
    if (!byDefault.ok || !on.ok || !off.ok) throw new Error('rebuild failed');
    expect(byDefault.turn.imageServices).toEqual({ allowed: true, from: 'default', generativeEditAvailable: true, refusedRungs: [] });
    expect(byDefault.turn.request.layerProgram?.refusedRungs).toEqual([]);
    expect(byDefault.turn.request.imageServicesAllowed).toBe(true);
    expect(byDefault.turn.request.layerProgram?.scene.generativeEditAvailable).toBe(true);
    expect(promptText(byDefault.turn.request)).toBe(promptText(on.turn.request));
    expect(off.turn.request.layerProgram?.scene).not.toHaveProperty('generativeEditAvailable');
    expect(promptText(off.turn.request)).not.toContain('"generative"');
    expect(off.turn.request.layerProgram?.refusedRungs).toEqual(['source:generative']);
  });

  it('the plan request stamp wins over the receipt stamp: a paid run that allowed the service but refused generative on its first plan', async () => {
    const live = { imageServicesAllowed: true, layerProgram: { mode: 'plan', scene: { generativeEditAvailable: true }, refusedRungs: ['source:generative'] } };
    const recorded = await recordTurnOne([program(planReply.pre[0].source, [])], live as unknown as Request);
    // The receipt-inferred stamp disagrees (the allowance was spent by the end): the plan stamp is what was asked.
    await writeCaptureRecord(recorded.root, { imageServicesAllowed: false });
    const rebuilt = await rebuildFirstTurn(recorded.root, 'r', new AbortController().signal);
    if (!rebuilt.ok) throw new Error(`rebuild failed: ${rebuilt.reason}`);
    expect(rebuilt.turn.imageServices).toEqual({ allowed: true, from: 'plan', generativeEditAvailable: true, refusedRungs: ['source:generative'] });
    expect(rebuilt.turn.request.imageServicesAllowed).toBe(true);
    expect(rebuilt.turn.request.layerProgram?.scene.generativeEditAvailable).toBe(true);
    expect(rebuilt.turn.request.layerProgram?.refusedRungs).toEqual(['source:generative']);
    // An override still overrides the stamp.
    const off = await rebuildFirstTurn(recorded.root, 'r', new AbortController().signal, 'off');
    expect(off.ok && off.turn.imageServices.from).toBe('override');
  });
});
