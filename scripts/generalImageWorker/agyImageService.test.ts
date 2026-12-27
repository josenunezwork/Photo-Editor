import { createHash } from 'node:crypto';
import { access, chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { waitForUnderLoad } from '@/test/waitForUnderLoad';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { PICTURE_LIMIT_REST_MS, PICTURE_NO_ROOM_REST_MS } from '@/lib/shell/pictureRest';
import { sentPhotoShare } from '@/lib/automation/generalImage/sentPhotoShare';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { AGY_IMAGE_EXECUTION_REVISION, AGY_IMAGE_NOMINAL_CEILING_MICROS, createAgyImageService } from './agyImageService';
import { IMAGE_NO_ROOM_COOLDOWN_MS, IMAGE_PROVIDER_COOLDOWN_MS } from './imageProviderFallback';
import { IMAGE_ESCALATION_RECIPIENTS, withImageEscalationAudit } from './imageEscalationReceipt';
import { ImageServiceFailure, isImageNoRoomRefusal, isImageQuotaRefusal } from './imageServiceFailure';
import { createInMemoryImageReservationLedger } from './imageReservationLedger';
import { createPaidImageCallRunner } from './paidImageCall';
import { withPostedImageRequests, type PostedImageRequests } from './postedImageRequests';

// The stand-ins are scripts, which the service refuses; the tests about that rule ask the real check.
const { isNative } = vi.hoisted(() => ({ isNative: vi.fn(async (_path: string) => true) }));
vi.mock('./nativeProgram', () => ({ isNativeProgram: isNative }));

const ID = '11111111-2222-4333-8444-555555555555';
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

/** An agy that answers `--version` and `login --status`, and runs `body` for an edit; `reply.jpg` is the picture it makes. */
async function fakeAgy(body: string, signedIn = true, asksGate = true, version = '1.6.4', choiceFile?: string) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gia-agy-service-'))), path = join(root, 'agy'), results = join(root, 'brain');
  roots.push(root);
  await mkdir(join(results, ID), { recursive: true });
  const script = `#!${process.execPath}
const fs = require('fs'), path = require('path'), root = ${JSON.stringify(root)}, folder = path.join(${JSON.stringify(results)}, ${JSON.stringify(ID)});
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('${version}'); process.exit(0); }
if (args[0] === 'login') fs.writeFileSync(path.join(root, 'asked-sign-in'), '');
if (args[0] === 'login') process.exit(${signedIn ? '0' : '1'});
fs.appendFileSync(path.join(root, 'calls'), JSON.stringify(process.cwd()) + '\\n');
const reply = response => process.stdout.write(JSON.stringify({ event: 'result', result: { conversation_id: ${JSON.stringify(ID)}, status: 'SUCCESS', response } }) + '\\n');
/** Asks this call's gate the way agy does before a tool call, and says whether it allowed it. */
const hook = (event, input) => {
  const entry = JSON.parse(fs.readFileSync('.agents/hooks.json', 'utf8'))['gimpshop-image-gate'][event]?.[0], command = (entry?.hooks?.[0] ?? entry)?.command;
  return command ? JSON.parse(require('child_process').execFileSync('/bin/sh', ['-c', command], { input: JSON.stringify({ hookEventName: event, ...input }), encoding: 'utf8' })) : {};
};
const gate = (name, args = {}) => hook('PreToolUse', { toolCall: { name, args } }).decision === 'allow';
const turn = JSON.parse(fs.readFileSync(0, 'utf8')), brief = turn.message.content;
const given = (more = {}) => ({ ImagePaths: fs.readdirSync('.').filter(name => name.startsWith('image-')).sort().map(name => path.join(process.cwd(), name)),
  Prompt: JSON.parse(brief.split('Prompt (a JSON string): ')[1]), ImageName: 'edit', AspectRatio: '4:3', ...more });
const agent = (more = {}) => ({ TypeName: 'image-generator', Role: 'Image Editor', Prompt: 'Call generate_image once.', ...more });
const edits = () => gate('invoke_subagent', agent()) && gate('generate_image', given());
if (${String(asksGate)}) hook('PreInvocation', { invocationNum: 0 });
if (${String(asksGate)}) edits();
${body}
`;
  await writeFile(path, script);
  await chmod(path, 0o700);
  const profile = { version: 'test', versionLine: version, bytes: (await stat(path)).size, sha256: createHash('sha256').update(script).digest('hex') };
  const said: string[] = [];
  const service = createAgyImageService({ onUnavailable: reason => { said.push(reason); }, executablePath: path, executableProfile: profile, ...(choiceFile === undefined ? {} : { choiceFile }), process: { resultRoot: results, retryWaitMs: 1, killGraceMs: 100 } });
  const calls = () => readFile(join(root, 'calls'), 'utf8').then(text => text.trim().split('\n').map(line => JSON.parse(line) as string), () => []);
  return { root, service, calls, said };
}

const WIDTH = 512, HEIGHT = 400, BOX = { x: 312, y: 216, w: 48, h: 40 };
const inBox = (x: number, y: number) => x >= BOX.x && x < BOX.x + BOX.w && y >= BOX.y && y < BOX.y + BOX.h;
/** A textured wall with a red mark; the mask covers the mark. */
function photo() {
  const source = new Uint8Array(WIDTH * HEIGHT * 4), mask = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
    const at = (y * WIDTH + x) * 4, light = 120 + 50 * (x / WIDTH) + 14 * Math.sin(y / 11 + Math.sin(x / 31) * 2) + 6 * Math.sin(x / 5);
    source.set(inBox(x, y) ? [210, 40, 40, 255] : [light, light * 0.85, light * 0.7, 255], at);
    if (inBox(x, y)) mask.set([255, 255, 255, 255], at);
  }
  const asset = (role: 'source' | 'mask', rgba: Uint8Array) => ({ ...encodeGeneralImagePixels(WIDTH, HEIGHT, rgba)!, id: role, name: role, role }) as GeneralImageAsset;
  return { source, request: { version: GENERAL_IMAGE_PROTOCOL, taskId: 'agy', intentEpoch: 0, prompt: 'the red mark', source: asset('source', source), mask: asset('mask', mask), cropOnly: true, quality: 'low',
    patchKind: 'remove', maxCostMicros: AGY_IMAGE_NOMINAL_CEILING_MICROS } as GeneralImageServiceRequest };
}
const JPEG = JSON.stringify(createRequire(import.meta.url).resolve('jpeg-js'));
/** Paints the red mark over from its left, changes every pixel a little, and answers at another size, as agy does. */
const EDIT = `
const jpeg = require(${JPEG}), input = jpeg.decode(fs.readFileSync(path.join(process.cwd(), 'image-1.jpg')), { useTArray: true });
for (let y = 0; y < input.height; y++) for (let x = 0; x < input.width; x++) {
  const at = (y * input.width + x) * 4;
  if (x > 0 && input.data[at] > input.data[at + 1] + 60) input.data.copyWithin(at, at - 4, at);
}
for (let at = 0; at < input.data.length; at += 4) { input.data[at + 2] = Math.min(255, input.data[at + 2] + 3); }
const w = Math.round(input.width * 0.96), h = Math.round(input.height * 0.96), out = new Uint8Array(w * h * 4);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const from = (Math.min(input.height - 1, Math.round((y + 0.5) / 0.96 - 0.5)) * input.width + Math.min(input.width - 1, Math.round((x + 0.5) / 0.96 - 0.5))) * 4;
  out.set(input.data.subarray(from, from + 4), (y * w + x) * 4);
}
fs.writeFileSync(path.join(folder, 'edit_1.jpg'), jpeg.encode({ data: out, width: w, height: h }, 95).data);
reply(path.join(folder, 'edit_1.jpg'));`;
const never = () => new AbortController().signal;
const failureOf = (promise: Promise<unknown>) => promise.then(() => { throw new Error('Expected a failure.'); }, (error: unknown) => error as ImageServiceFailure);

describe('agy image service', () => {
  it('rests on the Power screen for as long as the engine rests such a service', () => {
    expect([PICTURE_NO_ROOM_REST_MS, PICTURE_LIMIT_REST_MS]).toEqual([IMAGE_NO_ROOM_COOLDOWN_MS, IMAGE_PROVIDER_COOLDOWN_MS]);
  });

  it.each([
    ['1.7.0', /^Antigravity 1\.7\.0 hasn’t been checked with this app, so it can’t make pictures here\. Checked versions: 1\.6\.4\.$/],
    ['1.6.40', /^Antigravity 1\.6\.40 hasn’t/],
    ['1.6.4 beta', /^This version of Antigravity hasn’t/],
    // The planner's reviewed version: no try of the image gate on it is recorded.
    ['1.5.15', /^Antigravity 1\.5\.15 hasn’t/],
  ])('refuses agy %s by its own version line before it is asked anything or given a picture, although the run approved its bytes', async (version, sentence) => {
    const agy = await fakeAgy(EDIT, true, true, version), { request } = photo();
    const status = await failureOf(agy.service.status(never()));
    expect(status).toMatchObject({ kind: 'model-unavailable', dispatch: 'notSent' });
    expect(status.message).toMatch(sentence);
    const imageService = { provider: 'agy' as const, model: 'gemini-nano-banana-3', maxCostMicrosPerCall: 1, executionRevision: AGY_IMAGE_EXECUTION_REVISION };
    expect(await failureOf(agy.service.imageEdit({ ...request, imageService }, never()))).toMatchObject({ dispatch: 'notSent', message: status.message });
    expect(agy.said).toEqual([status.message]);
    expect(await agy.calls()).toEqual([]);
    await expect(access(join(agy.root, 'asked-sign-in'))).rejects.toThrow();
  });

  const agyService = { provider: 'agy' as const, model: 'gemini-nano-banana-3', maxCostMicrosPerCall: 1, executionRevision: AGY_IMAGE_EXECUTION_REVISION };
  /** An answer the app asks once more after: the picture was let through and none came back. */
  const NO_ROOM = `reply('503 No capacity available for model gemini-nano-banana-3');`;

  it('refuses a launcher script by name, since what it runs next cannot be checked, and starts nothing more', async () => {
    const real = await vi.importActual<typeof import('./nativeProgram')>('./nativeProgram');
    isNative.mockImplementation(real.isNativeProgram);
    try {
      const agy = await fakeAgy(EDIT), { request } = photo();
      const refused = await failureOf(agy.service.imageEdit({ ...request, imageService: agyService }, never()));
      expect(refused).toMatchObject({ kind: 'model-unavailable', dispatch: 'notSent' });
      expect(refused.message).toContain(join(agy.root, 'agy'));
      expect(refused.message).toMatch(/launcher script/);
      expect(await agy.calls()).toEqual([]);
      await expect(access(join(agy.root, 'asked-sign-in'))).rejects.toThrow();
      expect(await real.isNativeProgram(process.execPath)).toBe(true);
    } finally { isNative.mockResolvedValue(true); }
  });

  it('checks the program again before every try, so one that changed after the first is not started', async () => {
    const agy = await fakeAgy(`fs.appendFileSync(path.join(root, 'agy'), '\\n// updated'); ${NO_ROOM}`), { request } = photo();
    const failure = await failureOf(agy.service.imageEdit({ ...request, imageService: agyService }, never()));
    // The first try did send a picture, and that is still said.
    expect(failure).toMatchObject({ dispatch: 'sent', message: 'The installed agy changed, so it was not used.' });
    expect(await agy.calls()).toHaveLength(1);
  });

  it('starts agy only while no other account can change it or a folder on its way, asked again before every start', async () => {
    const OPEN = /Other accounts can change the agy at /;
    const agy = await fakeAgy(EDIT), { request } = photo();
    expect(await agy.service.status(never())).toEqual(agyService);
    await rm(join(agy.root, 'asked-sign-in'));
    await chmod(agy.root, 0o777);
    expect((await failureOf(agy.service.status(never()))).message).toMatch(OPEN);
    const refused = await failureOf(agy.service.imageEdit({ ...request, imageService: agyService }, never()));
    expect(refused).toMatchObject({ kind: 'model-unavailable', dispatch: 'notSent' });
    expect(refused.message).toMatch(OPEN);
    expect(await agy.calls()).toEqual([]);
    await expect(access(join(agy.root, 'asked-sign-in'))).rejects.toThrow();
    // Closed again, it works with no restart.
    await chmod(agy.root, 0o700);
    await agy.service.imageEdit({ ...request, imageService: agyService }, never());
    expect(await agy.calls()).toHaveLength(1);
    const later = await fakeAgy(`fs.chmodSync(root, 0o777); ${NO_ROOM}`);
    const second = await failureOf(later.service.imageEdit({ ...request, imageService: agyService }, never()));
    expect(second).toMatchObject({ dispatch: 'sent' });
    expect(second.message).toMatch(OPEN);
    expect(await later.calls()).toHaveLength(1);
  });

  describe('once the person chooses something else on the Power screen', () => {
    const chosen = async (pictures: string) => {
      const folder = await mkdtemp(join(tmpdir(), 'gia-agy-choice-')), file = join(folder, 'engine-preferences.json');
      roots.push(folder);
      const choose = (value: string) => writeFile(file, JSON.stringify({ planner: null, keyUse: { openai: false, gemini: false }, pictures: value }));
      await choose(pictures);
      return { file, choose };
    };
    const OFF = /no longer chosen for pictures/;

    it('refuses every new picture without starting agy, and works again when it is chosen again', async () => {
      const { file, choose } = await chosen('agy'), agy = await fakeAgy(EDIT, true, true, '1.6.4', file), { request } = photo();
      expect(await agy.service.status(never())).toEqual(agyService);
      await rm(join(agy.root, 'asked-sign-in'));
      for (const off of [() => choose('none'), () => choose('gemini'), () => writeFile(file, '{'), () => rm(file)]) {
        await off();
        expect((await failureOf(agy.service.status(never()))).message).toMatch(OFF);
        const failure = await failureOf(agy.service.imageEdit({ ...request, imageService: agyService }, never()));
        expect(failure).toMatchObject({ dispatch: 'notSent' });
        expect(failure.message).toMatch(OFF);
      }
      expect(await agy.calls()).toEqual([]);
      await expect(access(join(agy.root, 'asked-sign-in'))).rejects.toThrow();
      await choose('agy');
      await agy.service.imageEdit({ ...request, imageService: agyService }, never());
      expect(await agy.calls()).toHaveLength(1);
    });

    it('lets the call that is under way finish, and starts no second try', async () => {
      const off = (file: string) => `fs.writeFileSync(${JSON.stringify(file)}, '{"pictures":"none"}');`;
      const first = await chosen('agy'), done = await fakeAgy(off(first.file) + EDIT, true, true, '1.6.4', first.file), { request } = photo();
      expect(await done.service.imageEdit({ ...request, imageService: agyService }, never())).toMatchObject({ chargedMicros: 0 });
      const second = await chosen('agy'), full = await fakeAgy(off(second.file) + NO_ROOM, true, true, '1.6.4', second.file);
      const failure = await failureOf(full.service.imageEdit({ ...request, imageService: agyService }, never()));
      expect(failure).toMatchObject({ dispatch: 'sent' });
      expect(failure.message).toMatch(OFF);
      expect(await full.calls()).toHaveLength(1);
    });
  });

  it('changes no pixel outside the edit area, at no cost, and records agy as the recipient', async () => {
    const agy = await fakeAgy(EDIT), { source, request } = photo(), signal = never();
    const imageService = await agy.service.status(signal);
    expect(imageService).toEqual({ provider: 'agy', model: 'gemini-nano-banana-3', maxCostMicrosPerCall: 1, executionRevision: AGY_IMAGE_EXECUTION_REVISION });
    const record = vi.fn(async (_body: Readonly<{ crop: Readonly<{ width: number; height: number }> }>) => true);
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment('a', 1);
    const runner = createPaidImageCallRunner(() => ledger);
    const reservationId = (await runner.reserveSingle({ assignmentId: 'a', taskId: 'agy', reservedMicros: 1 }))!;
    const outcome = await runner.dispatchReserved({ reservationId, assignmentId: 'a', reservedMicros: 1, signal,
      dispatch: adapterSignal => withImageEscalationAudit(imageService, record, () => agy.service.imageEdit({ ...request, imageService }, adapterSignal)) });
    if (outcome.kind !== 'ok') throw outcome.failure;
    const output = decodeGeneralImagePixels(outcome.rawResult.pixels)!;
    let outside = 0, inside = 0;
    for (let at = 0; at < output.length; at += 4) {
      const same = output[at] === source[at] && output[at + 1] === source[at + 1] && output[at + 2] === source[at + 2] && output[at + 3] === source[at + 3];
      if (!same) { if (inBox(at / 4 % WIDTH, Math.floor(at / 4 / WIDTH))) inside++; else outside++; }
    }
    expect({ outside, changed: inside > BOX.w * BOX.h / 2 }).toEqual({ outside: 0, changed: true });
    expect(outcome.receipt).toMatchObject({ chargedMicros: 0, costStatus: 'reported', usageStatus: 'no-charge-reported', disclosure: { scope: 'crop' } });
    expect(outcome.record).toMatchObject({ chargedMicros: 0 });
    expect(outcome.rawResult.summary).toMatch(/Made by Google with your Antigravity plan\. This app doesn’t charge for it and can’t see whether Google counts it as plan usage or AI credits\.$/);
    expect(outcome.rawResult.summary).not.toMatch(/not billed|free|no cost/i);
    // The share the person is asked about is measured from this same window.
    const { crop } = record.mock.calls[0]![0];
    expect(sentPhotoShare({ ...request, imageService }, 1)).toBeCloseTo(crop.width * crop.height / (WIDTH * HEIGHT), 5);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ recipient: IMAGE_ESCALATION_RECIPIENTS.agy, executionRevision: AGY_IMAGE_EXECUTION_REVISION, quotedMicros: 0 }), expect.anything());
  });

  it('settles a refusal, an unusable picture and Stop at zero', async () => {
    const { request } = photo();
    const edit = async (body: string, signal = never()) => {
      const agy = await fakeAgy(body), imageService = await agy.service.status(signal);
      return { agy, failure: failureOf(agy.service.imageEdit({ ...request, imageService }, signal)) };
    };
    const posted: PostedImageRequests = new Map(), used = await fakeAgy(`process.stderr.write('AGY_ERROR: {"status":"RESOURCE_EXHAUSTED","error_code":429}\\n'); reply('');`), imageService = await used.service.status(never());
    const send = (refuseRepeat: boolean) => failureOf(withPostedImageRequests(posted, refuseRepeat, () => used.service.imageEdit({ ...request, imageService }, never())));
    const quota = await send(false);
    // An automatic second try never sends agy the picture it already had.
    expect(await send(true)).toMatchObject({ dispatch: 'notSent', reason: 'repeated-request' });
    expect(await used.calls()).toHaveLength(1);
    expect(quota).toMatchObject({ kind: 'rate', dispatch: 'sent', receipt: { chargedMicros: 0 } });
    expect(quota.reason).toBe('agy-used-up');
    expect({ quota: isImageQuotaRefusal(quota), noRoom: isImageNoRoomRefusal(quota) }).toEqual({ quota: true, noRoom: false });
    const full = await (await edit(`process.stderr.write('AGY_ERROR: {"status":"UNAVAILABLE","error_code":503}\\n'); process.exitCode = 1;`)).failure;
    expect(full).toMatchObject({ kind: 'rate', dispatch: 'sent', reason: 'agy-no-room', receipt: { chargedMicros: 0 } });
    expect({ quota: isImageQuotaRefusal(full), noRoom: isImageNoRoomRefusal(full) }).toEqual({ quota: false, noRoom: true });
    // Only agy's words say why, so nothing rests and no other service is offered.
    const silent = await edit(`reply('503 No capacity available for model gemini-nano-banana-3');`), empty = await silent.failure;
    expect(empty).toMatchObject({ kind: 'invalid', dispatch: 'sent', reason: 'agy-no-picture', receipt: { chargedMicros: 0 } });
    expect({ quota: isImageQuotaRefusal(empty), noRoom: isImageNoRoomRefusal(empty), calls: (await silent.agy.calls()).length }).toEqual({ quota: false, noRoom: false, calls: 4 });
    const broken = await (await edit(`fs.writeFileSync(path.join(folder, 'edit_1.jpg'), 'not a picture'); reply('done');`)).failure;
    expect(broken).toMatchObject({ kind: 'invalid', dispatch: 'sent', receipt: { chargedMicros: 0 } });
    expect(isImageQuotaRefusal(broken)).toBe(false);
    const unseen = await fakeAgy(`fs.writeFileSync(path.join(folder, 'edit_1.jpg'), 'a picture'); reply('done');`, true, false);
    expect(await failureOf(unseen.service.imageEdit({ ...request, imageService }, never()))).toMatchObject({ kind: 'invalid', dispatch: 'sent', reason: 'unchecked-send', receipt: { chargedMicros: 0 } });
    const stop = new AbortController(), stopped = await edit(`fs.writeFileSync(path.join(root, 'sent-ready'), ''); setInterval(() => {}, 1000);`, stop.signal);
    // Wait until fakeAgy enters body (after PreInvocation + edits()), not just `calls` written at startup.
    await waitForUnderLoad(() => access(join(stopped.agy.root, 'sent-ready')));
    const calls = await stopped.agy.calls();
    stop.abort();
    expect(await stopped.failure).toMatchObject({ dispatch: 'sent', receipt: { chargedMicros: 0 } });
    await expect(access(calls[0]!)).rejects.toThrow();
  });

  /** A plain picture of this size, asked for whole or with one marked area. */
  function plain(width: number, height: number, prompt: string, box?: Readonly<{ x: number; y: number; w: number; h: number }>, more: Partial<GeneralImageServiceRequest> = {}): GeneralImageServiceRequest {
    const rgba = new Uint8Array(width * height * 4).fill(255), mask = new Uint8Array(width * height * 4);
    for (let at = 0; at < rgba.length; at += 4) rgba[at] = at / 4 % width % 200;
    if (box) for (let y = box.y; y < box.y + box.h; y++) mask.fill(255, (y * width + box.x) * 4, (y * width + box.x + box.w) * 4);
    const asset = (role: 'source' | 'mask', data: Uint8Array) => ({ ...encodeGeneralImagePixels(width, height, data)!, id: role, name: role, role }) as GeneralImageAsset;
    return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'agy', intentEpoch: 0, prompt, source: asset('source', rgba), mask: box ? asset('mask', mask) : null, maxCostMicros: AGY_IMAGE_NOMINAL_CEILING_MICROS, ...more };
  }
  it('sends new content only when it comes back at the photo’s own size or larger, and lighting at any size', async () => {
    const BACKDROP = 'Replace the background with a plain studio backdrop', LIGHT = 'Warm up the lighting', crop = { cropOnly: true as const, quality: 'low' as const, patchKind: 'remove' as const };
    for (const [name, request, sent] of [
      ['whole photo that fits', plain(1152, 864, BACKDROP), true],
      ['whole photo a little too large', plain(1200, 900, BACKDROP), false],
      ['large square photo', plain(1600, 1600, BACKDROP), false],
      ['lighting of a large photo', plain(1600, 1600, LIGHT), true],
      ['small area of a large photo', plain(1600, 1200, 'the red mark', { x: 700, y: 500, w: 120, h: 90 }, crop), true],
      ['area too large for a crop', plain(1600, 1600, 'the red mark', { x: 100, y: 100, w: 1300, h: 1300 }, crop), false],
    ] as const) {
      const agy = await fakeAgy(`reply('no');`), imageService = await agy.service.status(never()), record = vi.fn(async () => true);
      const failure = await failureOf(withImageEscalationAudit(imageService, record, () => agy.service.imageEdit({ ...request, imageService }, never())));
      expect({ name, dispatch: failure.dispatch, reason: failure.reason, calls: (await agy.calls()).length, recorded: record.mock.calls.length, rests: isImageQuotaRefusal(failure) || isImageNoRoomRefusal(failure) })
        .toEqual({ name, dispatch: sent ? 'sent' : 'notSent', reason: sent ? undefined : 'agy-too-soft', calls: sent ? 1 : 0, recorded: sent ? 1 : 0, rests: false });
    }
  });

  describe('gives the real reason at every size of a marked area around what a crop can hold', () => {
    const crop = { cropOnly: true as const, quality: 'low' as const, patchKind: 'remove' as const };
    let sharedRoot: string | null = null;
    let outcome!: (w: number, h: number, width?: number, height?: number, x?: number, y?: number) => Promise<string | undefined>;

    beforeAll(async () => {
      const agy = await fakeAgy(`reply('no');`), imageService = await agy.service.status(never());
      // Keep the shared stand-in alive across the block instead of respawning --version and login per case.
      const index = roots.indexOf(agy.root);
      if (index !== -1) roots.splice(index, 1);
      sharedRoot = agy.root;
      outcome = async (w, h, width = 1600, height = 1600, x = 100, y = 100) => {
        const failure = await failureOf(agy.service.imageEdit({ ...plain(width, height, 'the red mark', { x, y, w, h }, crop), imageService }, never()));
        return failure.dispatch === 'sent' ? 'sent' : failure.reason;
      };
    }, 30_000);

    afterAll(async () => {
      if (sharedRoot) await rm(sharedRoot, { recursive: true, force: true });
      sharedRoot = null;
    });

    it('is monotone across square marked areas and flips between 850 and 900 px', async () => {
      const squares: [number, unknown][] = [];
      for (const side of [800, 850, 870, 890, 900, 950, 1000, 1020, 1024, 1025, 1030, 1100, 1300]) squares.push([side, await outcome(side, side)]);
      const words = squares.map(([, said]) => said), from = words.indexOf('agy-too-soft');
      expect({ outcomes: squares, ok: from > 0 && words.every((said, at) => said === (at < from ? 'sent' : 'agy-too-soft')) }).toEqual({ outcomes: squares, ok: true });
      expect(new Map(squares).get(850)).toBe('sent');
      expect(new Map(squares).get(900)).toBe('agy-too-soft');
    }, 60_000); // Measured 9.9 s in taskpolicy -b; 60 s leaves headroom under heavy parallel load.

    it('is monotone across wide marked areas', async () => {
      const wide: [number, unknown][] = [];
      for (const side of [1100, 1200, 1280, 1300, 1340, 1344, 1350, 1500]) wide.push([side, await outcome(side, 300, 2000, 1500)]);
      const words = wide.map(([, said]) => said), from = words.indexOf('agy-too-soft');
      expect({ outcomes: wide, ok: from > 0 && words.every((said, at) => said === (at < from ? 'sent' : 'agy-too-soft')) }).toEqual({ outcomes: wide, ok: true });
    }, 60_000); // Measured 7.4 s in taskpolicy -b; 60 s leaves headroom under heavy parallel load.

    // Other shapes, places and photo sizes, some with the area filling most of the photo: a marked area is never told to be missing.
    it.each([
      [1000, 1000, 1100, 1100, 50, 50], [1000, 1050, 1100, 1100, 50, 25], [1000, 1000, 1200, 1200, 0, 0],
      [880, 880, 1600, 1600, 0, 0], [940, 940, 1600, 1600, 0, 0], [960, 960, 1600, 1600, 640, 640],
      [300, 1250, 1500, 2000, 600, 400], [1000, 700, 2000, 1500, 500, 400], [1080, 640, 2000, 1500, 400, 400],
      [1150, 620, 2000, 1500, 400, 400], [900, 760, 1600, 1200, 300, 200], [1180, 560, 1500, 700, 160, 70],
      [760, 900, 1200, 1600, 200, 300],
    ] as const)('never tells a marked %ix%i area in %ix%i at (%i,%i) that it is missing', async (w, h, width, height, x, y) => {
      expect({ w, h, width, height, x, y, said: ['sent', 'agy-too-soft'].includes(String(await outcome(w, h, width, height, x, y))) }).toEqual({ w, h, width, height, x, y, said: true });
    });

    it('still reports local-mask-required when no area is marked', async () => {
      expect(await outcome(0, 0)).toBe('local-mask-required');
    });
  });

  it('refuses before anything is sent when agy is missing, changed or signed out, or the request is not for it', async () => {
    const { request } = photo();
    await expect(createAgyImageService({ executablePath: '/nonexistent/agy' }).status(never())).rejects.toMatchObject({ dispatch: 'notSent', message: 'agy is not installed.' });
    const out = await fakeAgy(EDIT, false);
    await expect(out.service.status(never())).rejects.toMatchObject({ kind: 'auth', dispatch: 'notSent', message: 'agy is not signed in. Open agy, sign in, and try again.' });
    const agy = await fakeAgy(EDIT), imageService = await agy.service.status(never());
    for (const change of [{ imageService: { ...imageService, provider: 'gemini' } }, { imageService, prompt: 'Copy ../../other.png' }]) {
      expect(await failureOf(agy.service.imageEdit({ ...request, ...change } as GeneralImageServiceRequest, never()))).toMatchObject({ dispatch: 'notSent', receipt: undefined, ...('prompt' in change ? { reason: 'names-local-file' } : {}) });
    }
    await writeFile(join(agy.root, 'agy'), 'replaced');
    await expect(agy.service.status(never())).rejects.toMatchObject({ dispatch: 'notSent' });
    expect([...await out.calls(), ...await agy.calls()]).toEqual([]);
  });
});
