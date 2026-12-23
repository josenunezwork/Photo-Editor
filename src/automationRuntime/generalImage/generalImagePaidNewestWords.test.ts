import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImageModelRequest, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_FEASIBILITY_COPY } from '@/lib/automation/generalImage/feasibilityCopy';
import { likelyPersonWords, newestPersonWords } from '@/lib/automation/generalImage/followupGoal';
import { generalImageFollowupGoal } from './generalImageFollowup';
import { GENERAL_IMAGE_FOLLOWUP_COPY } from './generalImageFollowupCopy';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import { createTypedRequests, readNewestRequest } from './newestRequest';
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

function chain() {
  let current: GeneralImageAsset = { id: 'source', name: 'Panel', role: 'source', ...encodeGeneralImagePixels(size.width, size.height, photo)! };
  let revision = 1, tone = 20, tasks = 0;
  const first = current;
  const binding = () => ({ documentId: 'doc', revision, generation: 1 });
  const plans: GeneralImageModelRequest[] = [];
  const during: { plan?: () => Promise<void>; scene?: () => Promise<void>; status?: () => Promise<void>; question?: boolean } = {};
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
    if (request.layerProgram?.mode === 'review') return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Done.' });
    plans.push(request);
    await during.plan?.();
    if (during.question) { during.question = false; return generalImageTestTurn(request, { kind: 'question', question: 'Which side?', options: ['Left', 'Right'] }); }
    tone += 25;
    return generalImageTestTurn(request, {
      kind: 'layer-program-plan', intent: [{ id: 'edit', layerId: 'panel', say: 'Change the panel.' }], queries: [],
      pre: [{ id: 'panel', kind: 'patch', where: { pick: 1 }, source: { fill: [16, tone, 75] }, detail: 'none' }],
      reframe: null, post: [], summary: 'Changed the panel.',
    });
  });
  const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>();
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
  const controller = createGeneralImageFollowupController(() => createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${++tasks}`,
    layerProgramHooks: { buildSceneAndAtlas: async () => { await during.scene?.(); return { atlas, scene }; } },
  }), canvas, 1_000);
  onTestFinished(() => controller.dispose());
  const session = generalImageFollowups(controller)!;
  const keep = async () => expect(await controller.keep('human')).toMatchObject({ status: 'published' });
  return {
    controller, session, plans, imageEdit, keep, during,
    start: (goal: string) => controller.start({ goal, assets: [first], binding: binding(), sourceKey: 'key-1', sharePreviews: true,
      requireInitialPlan: true, maxImageCostMicros: 4_000_000, maxModelCostMicros: 5_000_000 }),
    /** Whether the first plan of this request was offered a paid picture. */
    offered: (at: number) => !plans.at(at)!.layerProgram!.refusedRungs.includes('source:generative'),
  };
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
  { second: PAID, newest: `Make it brighter\nFollow-up: ${PAID}`, sent: 0, reason: 'could not be read' },
])('a whole-frame call follows the newest words of three turns ($newest)', async ({ second, newest, sent, reason }) => {
  const sources = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources');
  onTestFinished(() => sources.mockRestore());
  const f = chain();
  await f.start('Recolor the panel navy');
  await f.keep();
  await f.session.send(second);
  await f.keep();
  const refusals: string[] = [];
  f.during.plan = async () => {
    f.during.plan = undefined;
    const crop: RgbCrop = { roi: { x: 0, y: 0, ...size }, ...size, data: photo.slice() };
    await sources.mock.calls.at(-1)![1].dispatchGenerativeSource({ prompt: 'The panel.', refs: [], rgbCrop: crop, alpha: region, ring: region }, null)
      .catch((caught: unknown) => { refusals.push(String(caught)); });
  };
  await f.session.send(newest);
  expect(f.imageEdit).toHaveBeenCalledTimes(sent);
  expect(f.during.plan).toBeUndefined();
  if (reason) expect(refusals.join()).toContain(reason);
});

/** Two kept turns, then a third that `last` asks for; Stop lands while its first plan is out. */
async function stoppedThird(last: string) {
  const f = chain();
  await f.start('Recolor the panel navy');
  await f.keep();
  await f.session.send('Make it green');
  await f.keep();
  f.during.plan = async () => { f.during.plan = undefined; f.controller.stop(); };
  await f.session.send(last);
  expect(f.controller.getSnapshot().phase).toBe('stopped');
  return f;
}

it.each([
  { last: PAID, direction: 'Make it slightly brighter', offered: false },
  { last: PAID, direction: null, offered: true },
  { last: 'Make it slightly brighter', direction: PAID, offered: true },
])('a follow-up continued after Stop reads the words that continued it ($last, then $direction)', async ({ last, direction, offered }) => {
  const f = await stoppedThird(last);
  const continued = f.plans.length;
  await f.controller.continueAssignment!(direction);
  expect(f.plans.length).toBeGreaterThan(continued);
  expect(f.offered(continued)).toBe(offered);
  expect(f.imageEdit).not.toHaveBeenCalled();
});

it('a whole-frame call from the words of a stopped follow-up is refused once new words continue it', async () => {
  const sources = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources');
  onTestFinished(() => sources.mockRestore());
  const f = await stoppedThird(PAID);
  const refusals: string[] = [];
  f.during.plan = async () => {
    f.during.plan = undefined;
    const crop: RgbCrop = { roi: { x: 0, y: 0, ...size }, ...size, data: photo.slice() };
    await sources.mock.calls.at(-1)![1].dispatchGenerativeSource({ prompt: 'Remove the panel.', refs: [], rgbCrop: crop, alpha: region, ring: region }, null)
      .catch((caught: unknown) => { refusals.push(String(caught)); });
  };
  await f.controller.continueAssignment!('Make it slightly brighter');
  expect(f.imageEdit).not.toHaveBeenCalled();
  expect(refusals.join()).toContain('must run crop-only');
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
  f.during.plan = async () => { f.during.plan = undefined; f.controller.stop(); };
  await f.controller.correct(say[1]!);
  const continued = f.plans.length;
  await f.controller.continueAssignment!(null);
  expect(f.plans.length).toBeGreaterThan(continued);
  expect(f.offered(continued)).toBe(offered);
});

it.each<[string, (f: ReturnType<typeof chain>) => Promise<void>]>([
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

it('a direction Stop dropped before any plan read it lets nothing be bought', async () => {
  const f = chain();
  await f.start('Recolor the panel navy');
  await f.keep();
  f.during.plan = async () => {
    f.during.plan = undefined;
    expect(f.controller.steer!('Just make it brighter')).toBe('queued');
    f.controller.stop();
  };
  await f.session.send(PAID);
  const continued = f.plans.length;
  await f.controller.continueAssignment!(null);
  expect(f.plans.length).toBeGreaterThan(continued);
  expect(f.offered(continued)).toBe(false);
});

const B = 'Just make it brighter';
/** Two kept turns, then a third (PAID unless `act` says otherwise); `prepare` arms what happens during it. */
async function paidThird(prepare: (f: ReturnType<typeof chain>) => void, act = async (f: ReturnType<typeof chain>) => f.session.send(PAID)) {
  const f = chain();
  await f.start('Recolor the panel navy');
  await f.keep();
  await f.session.send('Make it green');
  await f.keep();
  prepare(f);
  await act(f);
  return f;
}
const once = (f: ReturnType<typeof chain>, at: 'plan' | 'scene' | 'status', act: () => void) => {
  f.during[at] = async () => { f.during[at] = undefined; act(); };
};
const queueThenStop = (f: ReturnType<typeof chain>) => { expect(f.controller.steer(B)).toBe('queued'); f.controller.stop(); };

it.each<[string, () => Promise<ReturnType<typeof chain>>]>([
  ['before the worker answered', () => paidThird(f => { once(f, 'status', () => { queueThenStop(f); }); })],
  ['while the photo was prepared', () => paidThird(f => { once(f, 'scene', () => { queueThenStop(f); }); })],
  ['while the plan was out', () => paidThird(f => { once(f, 'plan', () => { queueThenStop(f); }); })],
  ['before Stop, which came once the run had ended', async () => {
    const f = await paidThird(g => { once(g, 'scene', () => { expect(g.controller.steer(B)).toBe('queued'); }); });
    f.controller.stop();
    return f;
  }],
  ['while a continued run prepared the photo', () => paidThird(f => { once(f, 'plan', () => { f.controller.stop(); }); }, async f => {
    await f.session.send(PAID);
    once(f, 'scene', () => { queueThenStop(f); });
    await f.controller.continueAssignment!(null);
  })],
  ['after the words Continue brought', () => paidThird(f => { once(f, 'plan', () => { f.controller.stop(); }); }, async f => {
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
  const sources = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources');
  onTestFinished(() => sources.mockRestore());
  const refusals: string[] = [];
  f.during.plan = async () => {
    f.during.plan = undefined;
    const crop: RgbCrop = { roi: { x: 0, y: 0, ...size }, ...size, data: photo.slice() };
    await sources.mock.calls.at(-1)![1].dispatchGenerativeSource({ prompt: 'The panel.', refs: [], rgbCrop: crop, alpha: region, ring: region }, null)
      .catch((caught: unknown) => { refusals.push(String(caught)); });
  };
  const continued = f.plans.length;
  await f.controller.continueAssignment!(null);
  expect(f.plans.length).toBeGreaterThan(continued);
  expect(f.offered(continued)).toBe(false);
  expect(refusals.join()).toContain('could not be read');
  expect(f.imageEdit).not.toHaveBeenCalled();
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

it.each([
  { name: 'a direction queued during the plan', kept: false, later: B, offered: false },
  { name: 'that direction, once its result was kept', kept: true, later: B, offered: false },
  { name: 'nothing', kept: false, later: null, offered: true },
  { name: 'nothing, once the result was kept', kept: true, later: null, offered: true },
])('try again offers no paid picture from words replaced by $name', async ({ kept, later, offered }) => {
  const f = await paidThird(g => { if (later) once(g, 'plan', () => { expect(g.controller.steer(later)).toBe('queued'); }); });
  if (kept) await f.keep();
  for (let retry = 0; retry < 2; retry++) {
    const again = f.plans.length;
    await f.session.send('try again');
    expect(f.plans.length).toBeGreaterThan(again);
    expect(f.offered(again)).toBe(offered);
  }
});

it('an earlier step tried again after a later pass still knows the words that replaced its goal', async () => {
  const f = await paidThird(g => { once(g, 'plan', () => { expect(g.controller.steer(B)).toBe('queued'); }); });
  await f.session.send('try again');
  const select = async (step: number) => {
    f.session.select(step);
    await vi.waitFor(() => { expect(f.session.snapshot().selected).toBe(step); });
  };
  await select(1);
  await f.session.send('Make it blue');
  expect(f.session.snapshot().count).toBe(2);
  await select(1);
  const again = f.plans.length;
  await f.session.send('try again');
  expect(newestPersonWords(f.plans[again]!.goal)).toBe(PAID);
  expect(f.offered(again)).toBe(false);
});

it('a new follow-up that asks is offered a paid picture after an earlier one was corrected', async () => {
  const f = await paidThird(() => undefined, async g => { await g.session.send('Make it blue'); });
  await f.controller.correct(B);
  await f.keep();
  const asked = f.plans.length;
  await f.session.send(PAID);
  expect(f.offered(asked)).toBe(true);
});

it('an answer replaces no request, and what cannot be known allows nothing', () => {
  const goal = generalImageFollowupGoal('Recolor the panel navy', PAID, false);
  const answer = 'Regarding “Which side?”, the user answered “Left\nor right”.';
  const read = (said: readonly string[], lastTyped: string | null = null, of = goal) => readNewestRequest(of, null, said, lastTyped);
  expect(read([])).toBe(PAID);
  expect(read([answer, PIXEL_LOCK_COPY.markedAreaAnswer])).toBe(PAID);
  expect(read([B, answer], B)).toBe(B);
  expect(read(Array<string>(GENERAL_IMAGE_LIMITS.maxHistory).fill(answer))).toBeNull();
  expect(read([B], B, PAID)).toBe(PAID);
  // Words the task never got: still unknown after an answer or a marked area.
  expect(read([], B)).toBeNull();
  expect(read([answer, PIXEL_LOCK_COPY.markedAreaAnswer], B)).toBeNull();
  expect(readNewestRequest(goal, PAID, [], B)).toBeNull();
  expect(readNewestRequest(goal, B, [B], B)).toBe(B);
});

it('a retry matches no goal when its step and the ending pass were given different later words', () => {
  const typed = createTypedRequests();
  typed.type(GENERAL_IMAGE_FEASIBILITY_COPY.override);
  expect(typed.last()).toBeNull();
  typed.type(PAID);
  typed.retryPass(B);
  expect(readNewestRequest(generalImageFollowupGoal('Navy', PAID, false), null, [], typed.last())).toBeNull();
  typed.startPass();
  typed.retryPass(B);
  expect(typed.last()).toBe(B);
  typed.steer('Make it calmer', () => 'refused');
  expect(typed.last()).toBe(B);
});

it('reads all of the newest reply through both real builders, and nothing when the lines do not pair up', () => {
  const { replanFrame } = GENERAL_IMAGE_FOLLOWUP_COPY;
  const once = generalImageFollowupGoal('Remove the logo.\nKeep the rest', 'Add a red hat', false);
  const twice = replanFrame(once, 'Crop to square');
  expect(newestPersonWords('Follow-up: add a hat')).toBe('Follow-up: add a hat');
  expect(newestPersonWords(once)).toBe('Add a red hat');
  expect(newestPersonWords(twice)).toBe('Crop to square');
  expect(newestPersonWords(generalImageFollowupGoal(twice, 'Add a bow\nand a ribbon', false))).toBe('Add a bow\nand a ribbon');
  // A retry sends the earlier goal again, so its own newest words still hold.
  expect(newestPersonWords(generalImageFollowupGoal(twice, 'try again', true))).toBe('Crop to square');
  expect(newestPersonWords(generalImageFollowupGoal('Previous request: a hat', 'Add a bow', false))).toBeNull();
  expect(newestPersonWords(generalImageFollowupGoal(once, 'Brighter\nFollow-up: add a bow', false))).toBeNull();
  expect(newestPersonWords(once.slice(0, -5))).toBeNull();
  // Only the check of a plan's coverage may guess.
  expect(likelyPersonWords(once.slice(0, once.lastIndexOf('\n')))).toBe('Add a red hat');
});
