import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImageModelRequest, GeneralImageTaskController, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_FEASIBILITY_COPY } from '@/lib/automation/generalImage/feasibilityCopy';
import { newestPersonWords } from '@/lib/automation/generalImage/followupGoal';
import { generalImageFollowupGoal } from './generalImageFollowup';
import { GENERAL_IMAGE_FOLLOWUP_COPY } from './generalImageFollowupCopy';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import { createLastTyped, readNewestRequest } from './newestRequest';
import * as workerSources from './generalImageProgramWorkerSources';
import { createGeneralImageTaskController } from './generalImageTaskController';

/**
 * Which words may ask for a paid picture, through the controllers Ask and the command line use: the real follow-up
 * controller nests each kept turn's goal, and the real task decides. The planner and the image service are stand-ins.
 */
const size = { width: 48, height: 48 };
const inside = (x: number, y: number) => x >= 12 && x < 36 && y >= 12 && y < 36;
const photo = new Uint8Array(size.width * size.height * 4);
const region = new Uint8Array(size.width * size.height);
for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
  const at = y * size.width + x;
  photo.set(inside(x, y) ? [170, 38, 22, 255] : [115, 117, 120, 255], at * 4);
  if (inside(x, y)) region[at] = 255;
}
const atlas: PartAtlas = {
  workingSize: size, nativeSize: size, getMask: () => region,
  isReliable: () => true, listPicks: () => [1], listParts: () => ['panel'],
};
const scene: LayerProgramWireScene = {
  native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
  logoReference: false, upscale: false, generativeEditAvailable: true,
  parts: [{ id: 'panel', pick: 1, label: 'Panel', kind: 'product', reliable: true,
    box: { left: 2500, top: 2500, right: 7500, bottom: 7500 } }],
};
const imageService = { provider: 'gemini', model: 'gemini-nano-banana-2.1',
  executionRevision: 'gemini-image-jpeg-full-frame-auto-v4', maxCostMicrosPerCall: 1_500_000 };
const PAID = 'Use the image model to repaint the panel';
const B = 'Just make it brighter';
const AGAIN = GENERAL_IMAGE_FOLLOWUP_COPY.tryAgainWords;
type Chain = ReturnType<typeof chain>;

function chain() {
  let current: GeneralImageAsset = { id: 'source', name: 'Panel', role: 'source', ...encodeGeneralImagePixels(size.width, size.height, photo)! };
  let revision = 1, tone = 20, tasks = 0;
  const first = current;
  const binding = () => ({ documentId: 'doc', revision, generation: 1 });
  const plans: GeneralImageModelRequest[] = [];
  const during: { plan?: () => Promise<void>; scene?: () => Promise<void>; status?: () => Promise<void>; question?: boolean; needs?: boolean; whole?: boolean } = {};
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
    if (request.layerProgram?.mode === 'review') return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Done.' });
    plans.push(request);
    await during.plan?.();
    if (during.question) { during.question = false; return generalImageTestTurn(request, { kind: 'question', question: 'Which side?', options: ['Left', 'Right'] }); }
    if (during.needs) {
      during.needs = false;
      return generalImageTestTurn(request, { kind: 'layer-program-cannot-meet', layerId: null, reason: 'New pixels.', deliverBestDraft: false,
        summary: 'Cannot do this on device.', needsNewPixels: { reason: 'A wreath is new.' } });
    }
    tone += 25;
    if (request.layerProgram?.mode === 'diff') return generalImageTestTurn(request, {
      kind: 'layer-program-diff', intent: request.layerProgram.currentProgram?.intent ?? [], queries: [], removeLayerIds: [],
      upsertPre: [{ id: 'panel', kind: 'patch', where: { pick: 1 }, source: { fill: [16, tone, 75] }, detail: 'none' }],
      upsertPost: [], reframe: null, keepReframe: true, summary: 'Changed the panel again.',
    });
    return generalImageTestTurn(request, {
      kind: 'layer-program-plan', intent: [{ id: 'edit', layerId: 'panel', say: 'Change the panel.' }], queries: [],
      pre: [{ id: 'panel', kind: 'patch', where: { pick: 1 }, source: during.whole ? { generative: { prompt: 'Repaint the photo.', refs: [] } } : { fill: [16, tone, 75] }, detail: 'none' }],
      reframe: null, post: [], summary: 'Changed the panel.',
    });
  });
  const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>();
  const parts: PartAtlas = { ...atlas, getMask: () => during.whole ? new Uint8Array(region.length).fill(255) : region };
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(async () => ({ asset: current, binding: binding(), sourceKey: `key-${revision}` })),
    publish: vi.fn(async publication => {
      revision += 1;
      current = { ...first, ...publication.pixels };
      return { status: 'published' as const, historyEntryId: `h-${revision}`, layerId: 'layer', form: publication.form, binding: binding(), sourceKey: `key-${revision}` };
    }),
  };
  const worker: GeneralImageWorkerPort = {
    status: async () => { await during.status?.(); return { ...candidateFixtureStatus, imageService }; }, propose, imageEdit, experiment: vi.fn(), cancel: vi.fn(async () => undefined),
  };
  const task = () => createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${++tasks}`,
    layerProgramHooks: { buildSceneAndAtlas: async () => { await during.scene?.(); return { atlas: parts, scene }; } },
  });
  const controller = createGeneralImageFollowupController(task, canvas, 1_000);
  onTestFinished(() => controller.dispose());
  const session = generalImageFollowups(controller)!;
  const keep = async () => expect(await controller.keep('human')).toMatchObject({ status: 'published' });
  return {
    controller, task, session, plans, imageEdit, keep, during,
    start: (goal: string, on: Pick<GeneralImageTaskController, 'start'> = controller) => on.start({ goal, assets: [first], binding: binding(),
      sourceKey: 'key-1', sharePreviews: true, requireInitialPlan: true, maxImageCostMicros: 4_000_000, maxModelCostMicros: 5_000_000 }),
    /** Whether the first plan of this request was offered a paid picture. */
    offered: (at: number) => !plans.at(at)!.layerProgram!.refusedRungs.includes('source:generative'),
  };
}

const once = (f: Chain, at: 'plan' | 'scene' | 'status', act: () => void) => {
  f.during[at] = async () => { f.during[at] = undefined; act(); };
};

/** Runs `act` while the first plan of its run tries a paid whole-frame call: what that plan was offered, and why the call was refused. */
async function paidCall(f: Chain, act: () => unknown, prompt = 'The panel.') {
  const sources = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources');
  onTestFinished(() => sources.mockRestore());
  const at = f.plans.length, before = f.imageEdit.mock.calls.length;
  let refusal = '';
  f.during.plan = async () => {
    f.during.plan = undefined;
    const crop: RgbCrop = { roi: { x: 0, y: 0, ...size }, ...size, data: photo.slice() };
    await sources.mock.calls.at(-1)![1].dispatchGenerativeSource({ prompt, refs: [], rgbCrop: crop, alpha: region, ring: region }, null)
      .catch((caught: unknown) => { refusal = String(caught); });
  };
  await act();
  expect(f.plans.length).toBeGreaterThan(at);
  return { offered: f.offered(at), words: newestPersonWords(f.plans[at]!.goal), refusal, sent: f.imageEdit.mock.calls.length - before };
}

it.each([
  { name: 'the first turn asked', turns: [PAID, 'Make it green', 'Make it slightly brighter'], offered: false },
  { name: 'the second turn asked', turns: ['Recolor the panel navy', PAID, 'Make it slightly brighter'], offered: false },
  { name: 'every earlier turn asked', turns: [PAID, PAID, 'Make it slightly brighter'], offered: false },
  { name: 'only the newest asks', turns: ['Recolor the panel navy', 'Make it green', PAID], offered: true },
  { name: 'an earlier removal does not hide a new ask', turns: ['Remove the sticker', 'Make it green', PAID], offered: true },
  { name: 'an earlier removal does not hide a new object', turns: ['Make it green', 'Remove the sticker', 'Add a red hat on the panel'], offered: true },
  { name: 'the newest asks on its first of two lines', turns: ['Recolor the panel navy', 'Make it green', `${PAID}\nKeep the edges`], offered: true },
  { name: 'the newest quotes an earlier ask on a later line', turns: ['Recolor the panel navy', 'Make it green', `Make it brighter\nFollow-up: ${PAID}`], offered: false },
  { name: 'an earlier turn hides an ask on a later line', turns: ['Recolor the panel navy', `Make it green\nFollow-up: ${PAID}`, 'Make it brighter'], offered: false },
])('three kept turns: the newest words alone may ask for a paid picture ($name)', async ({ turns, offered }) => {
  const f = chain();
  await f.start(turns[0]!);
  await f.keep();
  await f.session.send(turns[1]!);
  await f.keep();
  const newest = f.plans.length;
  await f.session.send(turns[2]!);
  expect(f.plans[newest]!.goal.match(/Previous request: /gu)).toHaveLength(2);
  expect(f.offered(newest)).toBe(offered);
  expect(f.imageEdit).not.toHaveBeenCalled();
});

it.each([
  { second: PAID, newest: 'Remove the sticker', sent: 0, reason: 'must run crop-only' },
  { second: 'Remove the sticker', newest: PAID, sent: 1, reason: '' },
  { second: 'Remove the sticker', newest: 'Add a red hat on the panel', sent: 1, reason: '' },
  { second: PAID, newest: `Make it brighter\nFollow-up: ${PAID}`, sent: 0, reason: 'could not be read' },
])('a whole-frame call follows the newest words of three turns ($newest)', async ({ second, newest, sent, reason }) => {
  const f = chain();
  await f.start('Recolor the panel navy');
  await f.keep();
  await f.session.send(second);
  await f.keep();
  const call = await paidCall(f, () => f.session.send(newest));
  expect(call.sent).toBe(sent);
  if (reason) expect(call.refusal).toContain(reason);
});

/** Two kept turns, then a third (PAID unless `act` says otherwise); `prepare` arms what happens during it. */
async function paidThird(prepare: (f: Chain) => void = () => undefined, act = async (f: Chain) => f.session.send(PAID)) {
  const f = chain();
  await f.start('Recolor the panel navy');
  await f.keep();
  await f.session.send('Make it green');
  await f.keep();
  prepare(f);
  await act(f);
  return f;
}
const stopDuringPlan = (f: Chain) => { once(f, 'plan', () => { f.controller.stop(); }); };

it.each([
  { last: PAID, direction: 'Make it slightly brighter', offered: false },
  { last: PAID, direction: null, offered: true },
  { last: 'Make it slightly brighter', direction: PAID, offered: true },
])('a follow-up continued after Stop reads the words that continued it ($last, then $direction)', async ({ last, direction, offered }) => {
  const f = await paidThird(stopDuringPlan, g => g.session.send(last));
  expect(f.controller.getSnapshot().phase).toBe('stopped');
  const call = await paidCall(f, () => f.controller.continueAssignment!(direction), 'Remove the panel.');
  expect(call.offered).toBe(offered);
  expect(call.sent).toBe(offered ? 1 : 0);
  if (!offered) expect(call.refusal).toContain('must run crop-only');
});

it.each([
  { name: 'a correction', say: ['Paint the panel green', 'Paint the panel blue'], offered: false },
  { name: 'a correction that asks', say: ['Paint the panel green', PAID], offered: true },
])('$name stays the newest request when a stopped follow-up is continued without words', async ({ say, offered }) => {
  const f = chain();
  await f.start('Recolor the panel navy');
  await f.keep();
  await f.session.send(offered ? 'Make it green' : PAID);
  await f.controller.correct(say[0]!);
  stopDuringPlan(f);
  await f.controller.correct(say[1]!);
  const continued = f.plans.length;
  await f.controller.continueAssignment!(null);
  expect(f.plans.length).toBeGreaterThan(continued);
  expect(f.offered(continued)).toBe(offered);
});

it.each<[string, (f: Chain) => Promise<void>]>([
  ['a repair', async f => f.controller.repairLayerProgramDoubt!({ layerId: 'panel', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, note: 'Uneven edge.' })],
  ['an answer', async f => {
    expect(f.controller.getSnapshot().question?.text).toBe('Which side?');
    await f.controller.answer('Left');
  }],
])('%s after a correction does not bring back the paid words the correction replaced', async (name, next) => {
  const f = chain();
  await f.start('Recolor the panel navy');
  await f.keep();
  await f.session.send(PAID);
  f.during.question = name === 'an answer';
  await f.controller.correct('Paint the panel green');
  const real = workerSources.createGeneralImageProgramWorkerSources;
  const refusals: string[] = [];
  const sources = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources').mockImplementation((...given) => {
    const crop: RgbCrop = { roi: { x: 0, y: 0, ...size }, ...size, data: photo.slice() };
    void given[1].dispatchGenerativeSource({ prompt: 'Remove the panel.', refs: [], rgbCrop: crop, alpha: region, ring: region }, null)
      .catch((caught: unknown) => { refusals.push(String(caught)); });
    return real(...given);
  });
  onTestFinished(() => sources.mockRestore());
  await next(f);
  expect(refusals.join()).toContain('must run crop-only');
  expect(f.imageEdit).not.toHaveBeenCalled();
});

const queueThenStop = (f: Chain) => { expect(f.controller.steer(B)).toBe('queued'); f.controller.stop(); };

it.each<[string, () => Promise<Chain>]>([
  ['before the worker answered', () => paidThird(f => { once(f, 'status', () => { queueThenStop(f); }); })],
  ['while the photo was prepared', () => paidThird(f => { once(f, 'scene', () => { queueThenStop(f); }); })],
  ['while the plan was out', () => paidThird(f => { once(f, 'plan', () => { queueThenStop(f); }); })],
  ['before Stop, which came once the run had ended', async () => {
    const f = await paidThird(g => { once(g, 'scene', () => { expect(g.controller.steer(B)).toBe('queued'); }); });
    f.controller.stop();
    return f;
  }],
  ['while a continued run prepared the photo', () => paidThird(stopDuringPlan, async f => {
    await f.session.send(PAID);
    once(f, 'scene', () => { queueThenStop(f); });
    await f.controller.continueAssignment!(null);
  })],
  ['after the words Continue brought', () => paidThird(stopDuringPlan, async f => {
    await f.session.send('Make it blue');
    once(f, 'status', () => { queueThenStop(f); });
    await f.controller.continueAssignment!(PAID);
  })],
])('a queued direction Stop dropped lets nothing be bought: typed %s', async (_, reach) => {
  const f = await reach();
  expect(f.controller.getSnapshot().phase).toBe('stopped');
  // The first continuation may itself be stopped before it plans; the words stay lost.
  once(f, 'scene', () => { f.controller.stop(); });
  await f.controller.continueAssignment!(null);
  const call = await paidCall(f, () => f.controller.continueAssignment!(null));
  expect(call).toMatchObject({ offered: false, sent: 0 });
  expect(call.refusal).toContain('could not be read');
});

it.each([
  { name: 'new words that ask', words: PAID, withdrawn: false },
  { name: 'taking the direction back', words: null, withdrawn: true },
])('$name after a dropped direction makes the request readable again', async ({ words, withdrawn }) => {
  const f = await paidThird(g => { once(g, 'scene', () => {
    g.controller.steer('Make it calmer');
    expect(g.controller.steer(B)).toBe('replaced');
    if (withdrawn) g.controller.withdrawDirection();
    g.controller.stop();
  }); });
  const continued = f.plans.length;
  await f.controller.continueAssignment!(words);
  expect(f.offered(continued)).toBe(true);
});

/** A chat's first request that asks for the image model, stopped while its plan is out. */
async function firstStopped(stop = (f: Chain) => { f.controller.stop(); }) {
  const f = chain();
  once(f, 'plan', () => { stop(f); });
  await f.start(PAID);
  expect(f.controller.getSnapshot().phase).toBe('stopped');
  return f;
}

it.each([
  { name: 'without words', words: null, offered: true },
  { name: 'with "try again"', words: 'Try again.', offered: true },
  { name: 'with words that do not ask', words: B, offered: false },
])('a stopped first request continued $name: offered $offered', async ({ words, offered }) => {
  const f = await firstStopped();
  const call = await paidCall(f, () => f.controller.continueAssignment!(words), 'Remove the panel.');
  expect(call).toMatchObject({ offered, sent: offered ? 1 : 0 });
  if (offered) return;
  expect(call.refusal).toContain('must run crop-only');
  // Those words stay the newest when the task is stopped and continued once more.
  once(f, 'plan', () => { f.controller.stop(); });
  await f.controller.correct('Make it blue');
  expect(await paidCall(f, () => f.controller.continueAssignment!(null), 'Remove the panel.')).toMatchObject({ offered: false, sent: 0 });
});

it('a direction Stop dropped on a first request lets nothing be bought until the person types again', async () => {
  const f = await firstStopped(queueThenStop);
  const call = await paidCall(f, () => f.controller.continueAssignment!(null));
  expect(call).toMatchObject({ words: PAID, offered: false, sent: 0 });
  expect(call.refusal).toContain('could not be read');
  expect(await paidCall(f, () => f.controller.correct(PAID))).toMatchObject({ offered: true, sent: 1 });
});

it('a repair after a corrected first request does not bring its paid words back', async () => {
  const f = chain();
  await f.start(PAID);
  await f.controller.correct(B);
  stopDuringPlan(f);
  await f.controller.repairLayerProgramDoubt!({ layerId: 'panel', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, note: 'Uneven edge.' });
  f.controller.stop();
  expect(await paidCall(f, () => f.controller.continueAssignment!(null), 'Remove the panel.')).toMatchObject({ offered: false, sent: 0 });
});

it.each([
  { name: 'nothing was typed since', typed: false },
  { name: 'later words were refused', typed: true },
])('the whole-photo choice sends the photo only for the last typed request ($name)', async ({ typed }) => {
  const real = workerSources.createGeneralImageProgramWorkerSources;
  let asked = 0;
  const sources = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources').mockImplementation((...given) => {
    const run = real(...given);
    const counted: typeof run = (...call) => { if ('generative' in call[0]) asked++; return run(...call); };
    return Object.assign(counted, run);
  });
  onTestFinished(() => sources.mockRestore());
  const f = chain();
  f.imageEdit.mockRejectedValue(new Error('No reply.'));
  f.during.whole = true;
  await f.start(PAID);
  expect(f.controller.getSnapshot().question?.canAuthorizeWholePhoto).toBe(true);
  if (typed) await f.controller.correct('Make it brighter. '.repeat(GENERAL_IMAGE_LIMITS.maxGoalCharacters));
  asked = 0;
  await f.controller.authorizeWholePhoto!();
  expect(f.controller.getSnapshot().wholePhotoAuthorized).toBeTruthy();
  // The click opens the task's gate, so the flow's own check is what keeps the paid source closed.
  expect({ asked, sent: f.imageEdit.mock.calls.length }).toEqual(typed ? { asked: 0, sent: 0 } : { asked: 1, sent: 1 });
});

const select = async (f: Chain, step: number) => {
  f.session.select(step);
  await vi.waitFor(() => { expect(f.session.snapshot().selected).toBe(step); });
};
/** The paid request kept, then its strength changed: a newer request now starts a pass of its own. */
async function paidAtHalf(words = PAID) {
  const f = await paidThird(() => undefined, g => g.session.send(words));
  await f.keep();
  await f.session.strength(0.5);
  return f;
}
const newer = async (f: Chain, during?: () => void) => {
  if (during) once(f, 'plan', during);
  await f.session.send(B);
  return f;
};

it.each<[string, boolean, () => Promise<Chain>]>([
  ['nothing else was said', true, () => paidThird()],
  ['it was the first request', true, async () => { const f = chain(); await f.start(PAID); return f; }],
  ['its result was kept', true, async () => { const f = await paidThird(); await f.keep(); return f; }],
  ['it corrected an unkept result', true, async () => { const f = chain(); await f.start('Recolor the panel navy'); await f.session.send(PAID); return f; }],
  ['only the strength changed', true, () => paidAtHalf()],
  ['the result bar tried again', true, async () => { const f = await paidThird(); await f.controller.correct(AGAIN); return f; }],
  ['the result bar tried a correction again', false, async () => {
    const f = await paidThird();
    await f.controller.correct(B);
    await f.controller.correct(AGAIN);
    return f;
  }],
  ['it was stopped and continued with those words', true, async () => {
    const f = await paidThird(stopDuringPlan);
    await f.controller.continueAssignment!('try again');
    return f;
  }],
  ['an engine question was answered', true, async () => {
    const f = await paidThird(g => { g.during.question = true; });
    await f.controller.answer('Left');
    return f;
  }],
  ['a newer request failed', false, async () => newer(await paidAtHalf(), () => { throw new Error('No reply.'); })],
  ['a newer request was stopped', false, async () => { const f = await paidAtHalf(); return newer(f, () => { f.controller.stop(); }); }],
  ['a newer request was undone', false, async () => { const f = await newer(await paidAtHalf()); await f.session.send('undo'); return f; }],
  ['a newer request was left for this version', false, async () => { const f = await newer(await paidThird()); await select(f, 1); return f; }],
  ['a newer request arrived while a pass ran', false, () => paidThird(f => { once(f, 'plan', () => { void f.session.send(B); }); })],
  ['a direction was queued and read', false, () => paidThird(f => { once(f, 'plan', () => { f.controller.steer(B); }); })],
  ['a direction was queued and read, then the result kept', false, async () => {
    const f = await paidThird(g => { once(g, 'plan', () => { g.controller.steer(B); }); });
    await f.keep();
    return f;
  }],
  ['a correction followed', false, async () => { const f = await paidThird(); await f.controller.correct(B); return f; }],
  ['it was the first request and a newer one was undone', false, async () => {
    const f = chain();
    await f.start(PAID);
    await newer(f);
    await f.session.send('undo');
    return f;
  }],
])('"try again" on a paid request when %s: offered %s', async (_, offered, reach) => {
  const f = await reach();
  for (let retry = 0; retry < 2; retry++) {
    const call = await paidCall(f, () => f.session.send('try again'));
    expect(call).toMatchObject({ words: PAID, offered, sent: offered ? 1 : 0 });
    if (!offered) expect(call.refusal).toContain('could not be read');
  }
});

it.each<[string, boolean, (f: Chain) => Promise<void>]>([
  ['the result bar', true, f => f.controller.correct(AGAIN)],
  ['the result bar after a correction', false, async f => { await f.controller.correct(B); await f.controller.correct(AGAIN); }],
  ['Continue', true, async f => { f.controller.stop(); await f.controller.continueAssignment!('try again'); }],
])('trying again through %s repeats the newest request: offered %s', async (_, offered, again) => {
  const f = await paidThird();
  const before = f.plans.length;
  await again(f);
  expect(f.plans.length).toBeGreaterThan(before);
  expect(f.plans.at(-1)!.goal).toContain(PAID);
  expect(f.offered(-1)).toBe(offered);
});

it('"try again" typed to continue a stopped newer request does not reach back to the paid one', async () => {
  const f = await paidAtHalf();
  await newer(f, () => { f.controller.stop(); });
  expect(await paidCall(f, () => f.controller.continueAssignment!('try again'), 'Remove the panel.')).toMatchObject({ words: B, offered: false, sent: 0 });
});

it.each([
  { newerFailed: false, plans: 2 },
  { newerFailed: true, plans: 1 },
])('the planner may ask for new pixels only for the last typed request (a newer one failed: $newerFailed)', async ({ newerFailed, plans }) => {
  const f = await paidAtHalf('Put a wreath on the panel');
  if (newerFailed) await newer(f, () => { throw new Error('No reply.'); });
  const again = f.plans.length;
  f.during.needs = true;
  await f.session.send('try again');
  expect(newestPersonWords(f.plans[again]!.goal)).toBe('Put a wreath on the panel');
  expect(f.plans).toHaveLength(again + plans);
  expect(f.offered(again)).toBe(false);
  expect(f.offered(-1)).toBe(plans === 2);
});

it('a new follow-up that asks is offered a paid picture after an earlier one was corrected', async () => {
  const f = await paidThird(() => undefined, async g => { await g.session.send('Make it blue'); });
  await f.controller.correct(B);
  await f.keep();
  const asked = f.plans.length;
  await f.session.send(PAID);
  expect(f.offered(asked)).toBe(true);
});

it('a follow-up goal from a saved chat buys nothing until the person types again', async () => {
  const saved = generalImageFollowupGoal('Recolor the panel navy', PAID, false);
  const f = chain();
  const alone = f.task();
  onTestFinished(() => { alone.dispose(); });
  expect(await paidCall(f, () => f.start(saved, alone))).toMatchObject({ words: PAID, offered: false, sent: 0 });
  expect(await paidCall(f, () => f.start(saved))).toMatchObject({ words: PAID, offered: false, sent: 0 });
  expect(await paidCall(f, () => f.session.send('try again'))).toMatchObject({ words: PAID, offered: false, sent: 0 });
  await f.keep();
  expect(await paidCall(f, () => f.session.send(PAID))).toMatchObject({ words: PAID, offered: true, sent: 1 });
});

it('the newest request a run holds must be the last one typed', () => {
  const goal = generalImageFollowupGoal('Recolor the panel navy', PAID, false);
  const answers = ['Regarding “Which side?”, the user answered “Left\nor right”.', PIXEL_LOCK_COPY.markedAreaAnswer];
  expect(readNewestRequest(goal, null, answers, PAID)).toBe(PAID);
  expect(readNewestRequest(goal, null, [B, ...answers], B)).toBe(B);
  expect(readNewestRequest(goal, B, [B], B)).toBe(B);
  // Asking for the same thing once more repeats the newest request, whichever that is.
  for (const again of ['Try again!', AGAIN]) {
    expect(readNewestRequest(goal, again, [again], PAID)).toBe(PAID);
    expect(readNewestRequest(goal, again, [B, again], B)).toBe(B);
    expect(readNewestRequest(goal, again, [again], B)).toBeNull();
  }
  for (const [steer, said, lastTyped] of [[null, [], B], [null, answers, B], [null, [B], PAID], [PAID, [], B], [B, [], PAID], ['Undo', ['Undo'], PAID], ['A bit less', [], PAID], [null, [], undefined], [PAID, [PAID], undefined]] as const) {
    expect(readNewestRequest(goal, steer, said, lastTyped)).toBeNull();
  }
  // A goal run again is compared too; only the goal of a task with no chat speaks for itself.
  expect(readNewestRequest(PAID, null, [], B)).toBeNull();
  expect(readNewestRequest(PAID, null, [B])).toBe(PAID);
});

it('only taking waiting words back moves the last typed request, and only while they are the last', () => {
  let waiting: string | undefined;
  const typed = createLastTyped(() => waiting);
  typed.type(` ${PAID}\n`);
  typed.type('  ');
  typed.type(GENERAL_IMAGE_FEASIBILITY_COPY.override);
  typed.type(AGAIN);
  typed.type('Try again');
  typed.withdraw();
  expect(typed.read()).toBe(PAID);
  const queue = (text: string) => { typed.steer(text); waiting = text; };
  queue('Make it calmer');
  queue(B);
  typed.withdraw();
  expect(typed.read()).toBe(PAID);
  queue(B);
  typed.type('Make it blue');
  typed.withdraw();
  expect(typed.read()).toBe('Make it blue');
  queue('Make it calmer');
  typed.withdraw();
  expect(typed.read()).toBe('Make it blue');
});

it('reads all of the newest reply through both real builders', () => {
  const { replanFrame } = GENERAL_IMAGE_FOLLOWUP_COPY;
  const first = generalImageFollowupGoal('Remove the logo.\nKeep the rest', 'Add a red hat', false);
  const twice = replanFrame(first, 'Crop to square');
  expect(newestPersonWords('Follow-up: add a hat')).toBe('Follow-up: add a hat');
  expect(newestPersonWords(first)).toBe('Add a red hat');
  expect(newestPersonWords(twice)).toBe('Crop to square');
  expect(newestPersonWords(generalImageFollowupGoal(twice, 'Add a bow\nand a ribbon', false))).toBe('Add a bow\nand a ribbon');
  // A retry sends the earlier goal again.
  expect(newestPersonWords(generalImageFollowupGoal(twice, 'try again', true))).toBe('Crop to square');
  expect(newestPersonWords(first.slice(0, -5))).toBeNull();
});
