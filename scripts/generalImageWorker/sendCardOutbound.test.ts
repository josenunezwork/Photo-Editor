// Reads the Send card's recipient sentences against the requests the engine really builds. The provider is a stand-in
// that records the request and answers with an error, so nothing is sent. A field that no sentence covers fails here:
// key lists are closed at every level, and the names of the photo, the mask, the reference and a saved Look are marked
// so that one of them turning up anywhere in a request fails too. `requestKinds` below lists every request the card's
// run can make; the whole body of each, built from fixed inputs, is compared with a reviewed copy in
// __fixtures__/send-card-outbound, so any added word or field fails. When one fails, read the change as a person would:
// if it says anything new about the photo, the project or the person, the card must say it before the copy is updated (-u).
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { extractSamePhotoCropRgba, GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE } from '@/lib/automation/generalImage/approvedReferences';
import { DIRECT_PICTURE_SERVICE, directPictureHoldMicros, type DirectPictureShare } from '@/lib/automation/generalImage/directPicture';
import { DIRECT_PICTURE_VERSION } from '@/lib/automation/generalImage/directPictureProtocol';
import type { GeneralImageLayerProgramContext, GeneralImageLayerProgramMode, LayerProgramWirePart, LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { paidRemovalBrief, paidRemovalBriefFields } from '@/lib/automation/generalImage/paidRemovalBrief';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { buildTurnBrief, type TurnBriefSubject } from '@/lib/automation/generalImage/turnBrief';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
import { ONE_PICTURE_COPY } from '@/ui/automation/agentRun/generalImage/onePictureCopy';
import { createGeminiFullFrameImageService, createGeminiInteractions, GEMINI_IMAGE_MIN_RESERVATION_MICROS, GEMINI_IMAGE_NANO_BANANA_2_1_MODEL, type GeminiImageModel, type GeminiImageServiceOptions } from './geminiImageService';
import { createGeminiDirectPicture } from './geminiDirectPicture';
import { createAnsweredModelGuard } from './answeredModel';
import { projectAgyRequest } from './agyCliProtocol';
import { projectClaudeRequest } from './claudeCliProtocol';
import { projectCodexRequest } from './codexCliProtocol';
import { createGeminiGeneralImageProviderBackend } from './geminiProvider';
import { createGeminiRoutingPolicy } from './geminiProviderRouting';
import { generalImageModelInputParts, prepareGeneralImageModelContract } from './modelContract';
import { createOpenAIImageService } from './openAIImageService';
import { createGeneralImageProviderBackend } from './provider';
import { createRoutingPolicy } from './providerRouting';
import { describeGeneralImageSendRecipients, GENERAL_IMAGE_SEND_CARD_COPY } from '@/ui/automation/agentRun/generalImage/generalImageSendCardCopy';
import { GENERAL_IMAGE_SETUP_COPY } from '@/ui/automation/agentRun/generalImage/generalImageSetupCopy';

/** Every file name in these requests carries this mark; no request may repeat one. */
const NAME_MARK = 'zqfilename';
/** The saved Look's name and description carry this one; only the planner may get it, and only when the card says so. */
const LOOK_MARK = 'zqlook';
/** Every key must be one already read here. A new key must be read, and disclosed if it says anything about the photo. */
const expectOnlyKeys = (value: object, known: readonly string[]) => expect(Object.keys(value).filter(key => !known.includes(key))).toEqual([]);

const size = { width: 1400, height: 1000 };
const part = (pick: number, id: string, label: string, left: number, right: number): LayerProgramWirePart =>
  ({ pick, id, kind: 'object', label, box: { left, top: 4200, right, bottom: 5800 }, reliable: true, luma: 90, rgb: [90, 80, 70] });
const parts = [
  part(1, 'cable', 'Charging cable', 4300, 5000), part(2, 'n1', 'Red mug', 3600, 4250), part(3, 'n2', 'Brass key', 5050, 5700),
  part(4, 'n3', 'Desk lamp', 3700, 4200), part(5, 'n4', 'Blue notebook', 5100, 5500),
];
const neighbours = ['red mug', 'brass key', 'desk lamp', 'blue notebook'];

function asset(id: string, role: GeneralImageAsset['role'], width: number, height: number, paint: (x: number, y: number) => readonly number[]): GeneralImageAsset {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4);
  return { id, name: `${NAME_MARK} ${id}.webp`, role, ...encodeGeneralImagePixels(width, height, data)! };
}
const source = asset('source', 'source', size.width, size.height, (x, y) => [110 + x % 40, 90 + y % 30, 70, 255]);
const boxMask = asset('mask', 'mask', size.width, size.height, (x, y) => [0, 0, 0, x > 600 && x < 700 && y > 420 && y < 580 ? 255 : 0]);
// Two separate areas: the engine then sends their outline too.
const twoAreaMask = asset('mask', 'mask', size.width, size.height, (x, y) => [0, 0, 0, y > 440 && y < 560 && (x > 600 && x < 640 || x > 700 && x < 740) ? 255 : 0]);
const approvedReference = { asset: asset('logo', 'reference', 64, 64, () => [20, 40, 160, 255]), purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, disclosed: true as const };

const removalPrompt = paidPatchPrompt(paidRemovalBrief(paidRemovalBriefFields({
  where: { part: 'cable' }, parts, roi: { x: 600, y: 420, width: 100, height: 160 }, working: size,
})), { kind: 'remove', width: 1024, height: 1024 });
const removal = { cropOnly: true, quality: 'low', patchKind: 'remove', prompt: removalPrompt } as const;
const wholePhoto = { mask: null, prompt: 'Make the whole room look like evening.' } as const;

interface Outbound { readonly body: unknown; readonly images: number; readonly outline: boolean; readonly references: number; readonly text: string }
const base = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'sendline', intentEpoch: 0, source, mask: boxMask } as const;

type Send = (extra: Partial<GeneralImageServiceRequest> & { readonly prompt: string }) => Promise<Outbound>;
const sendGeminiAs = (model: GeminiImageModel, regionalMask?: GeminiImageServiceOptions['regionalMask']): Send => async extra => {
  const bodies: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return Response.json({ models: [{ name: `models/${model}` }] });
    bodies.push(String(init.body));
    return new Response('{}', { status: 500 });
  });
  const service = createGeminiFullFrameImageService({ model, apiKey: 'fixture', maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS, fetcher, imageSize: 'auto', focusWindow: 'auto', allowApprovedReference: true, ...(regionalMask ? { regionalMask } : {}) });
  const signal = new AbortController().signal;
  await service.imageEdit({ ...base, imageService: await service.status(signal), maxCostMicros: GEMINI_IMAGE_MIN_RESERVATION_MICROS, ...extra }, signal).catch(() => undefined);
  return readGeminiBody(bodies);
};
function readGeminiBody(bodies: readonly string[]): Outbound {
  expect(bodies).toHaveLength(1);
  const body = JSON.parse(bodies[0]!) as { input: { type: string; text?: string; data?: string }[]; generation_config: object; response_format: object };
  expect(Object.keys(body).sort()).toEqual(['generation_config', 'input', 'model', 'response_format', 'store', 'tools']);
  expectOnlyKeys(body.generation_config, ['max_output_tokens', 'thinking_level', 'tool_choice']);
  expectOnlyKeys(body.response_format, ['type', 'mime_type', 'aspect_ratio', 'image_size', 'background']);
  expect(new Set(body.input.map(entry => entry.type))).toEqual(new Set(['text', 'image']));
  for (const entry of body.input) expectOnlyKeys(entry, ['type', 'text', 'mime_type', 'data', 'annotations']);
  const said = JSON.stringify({ ...body, input: body.input.map(entry => ({ ...entry, data: undefined })) });
  expect(said).not.toMatch(new RegExp(`${NAME_MARK}|${LOOK_MARK}`, 'iu'));
  const images = body.input.filter(entry => entry.type === 'image').length;
  const text = body.input.map(entry => entry.text ?? '').join('\n');
  // The tagged route marks its outline with an annotation, the envelope route with a sentence.
  const outline = /edit mask/u.test(text) || said.includes('"reference_type":"mask"');
  return { body, images, outline, references: images - 1 - Number(outline), text };
}
/** The envelope route, and the default model with its default tagged outline. */
const sendGemini = sendGeminiAs(GEMINI_IMAGE_NANO_BANANA_2_1_MODEL, 'envelope');
const sendGeminiTagged = sendGeminiAs('gemini-nano-banana-3');

/** The card for one picture: the person's own sentence, with the photo as it is or only the part around their mark. */
const onePictureWords = 'take the charging cable off the desk';
async function sendOnePicture(share: DirectPictureShare, marked = share === 'marked-part'): Promise<Outbound> {
  const bodies: string[] = [];
  const google = createGeminiInteractions('fixture', async (_url, init) => { bodies.push(String(init!.body)); return Response.json({}, { status: 500 }); });
  const maxCostMicros = directPictureHoldMicros(onePictureWords);
  await createGeminiDirectPicture({ google, answered: createAnsweredModelGuard() })({
    version: DIRECT_PICTURE_VERSION, taskId: 'sendline', assignmentId: 'sendline', assignmentAllowanceMicros: maxCostMicros, maxCostMicros, words: onePictureWords, share,
    source, mark: marked ? boxMask : null, markPoints: marked, imageService: { ...DIRECT_PICTURE_SERVICE, maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS, executionRevision: 'fixture' },
  }, new AbortController().signal).catch(() => undefined);
  return readGeminiBody(bodies);
}

async function sendOpenAI(extra: Partial<GeneralImageServiceRequest> & { readonly prompt: string }): Promise<Outbound> {
  const forms: FormData[] = [];
  const service = createOpenAIImageService({ apiKey: 'fixture', allowApprovedReferences: true, maxCostMicrosPerCall: 500_000, fetcher: async (_url, init) => {
    forms.push(init!.body as FormData);
    return Response.json({}, { status: 500 });
  } });
  await service.imageEdit({ ...base, maxCostMicros: 500_000, ...extra }, new AbortController().signal).catch(() => undefined);
  expect(forms).toHaveLength(1);
  const form = forms[0]!, settings = ['model', 'n', 'output_format', 'background', 'size', 'quality'];
  expect([...new Set(form.keys())].filter(key => !settings.includes(key) && !['prompt', 'image[]', 'mask'].includes(key))).toEqual([]);
  // The uploads carry fixed file names, never the photo's own.
  for (const entry of [...form.getAll('image[]'), ...form.getAll('mask')]) expect(entry instanceof File ? entry.name : entry).toMatch(/^(?:source|mask|reference-\d+)\.png$/u);
  for (const [, value] of form) if (typeof value === 'string') expect(value).not.toMatch(new RegExp(`${NAME_MARK}|${LOOK_MARK}`, 'iu'));
  const fileBytes = new Map<unknown, string>();
  for (const [, value] of form) if (typeof value !== 'string') fileBytes.set(value, Buffer.from(await value.arrayBuffer()).toString('base64'));
  const pictures = form.getAll('image[]').length, outline = form.has('mask');
  const body = [...form.entries()].map(([name, value]) => [name, typeof value === 'string' ? value : { file: value.name, type: value.type, bytes: fileBytes.get(value) }]);
  return { body, images: pictures + Number(outline), outline, references: pictures - 1, text: String(form.get('prompt')) };
}

/** What a sentence must say for each thing the request carried. */
function expectDisclosed(sentence: string, sent: Outbound): void {
  expect(sent.images).toBeGreaterThan(0);
  expect(sentence).toMatch(/photo|crop/iu);
  expect(sent.text.trim()).not.toBe('');
  expect(sentence).toMatch(/an instruction based on your words/u);
  if (sent.outline) expect(sentence).toMatch(/outline/u);
  if (sent.references > 0) expect(sentence).toContain(`${sent.references} reference photo`);
  const named = neighbours.filter(label => sent.text.toLowerCase().includes(label));
  if (/charging cable/iu.test(sent.text)) expect(sentence).toMatch(/For a removal, it can name the object/u);
  if (named.length > 0) expect(sentence).toMatch(/up to three things near it/u);
  expect(named.length).toBeLessThanOrEqual(3);
}
const serviceSentence = (cropFirst: boolean, references: readonly string[] = []) => describeGeneralImageSendRecipients({
  plannerLabel: null, plannerPaidLimit: null, imageServiceActive: true, serviceLabel: null, cropFirst, wholePhoto: 'asks-first', approvedReferenceNames: references,
}).imageServiceSentence!;

const services = [['gemini', sendGemini], ['gemini, default model', sendGeminiTagged], ['openai', sendOpenAI]] as const;

describe('the image-service sentences say what the request carries', () => {
  it.each(services)('%s: a paid removal sends the object’s name and three neighbours’ names', async (_, send) => {
    const sent = await send(removal);
    expect(sent.text).toContain('charging cable');
    expect(neighbours.filter(label => sent.text.includes(label))).toHaveLength(3);
    expect(sent.references).toBe(0);
    for (const cropFirst of [true, false]) expectDisclosed(serviceSentence(cropFirst), sent);
    expectDisclosed(GENERAL_IMAGE_SETUP_COPY.imageServiceConsentMeaning('Gemini'), sent);
    expectDisclosed(ASK_SET_REVIEW_COPY.engineImageSharing, sent);
  });

  it('gemini: the outline goes along for some areas and not for others, so the sentence says sometimes', async () => {
    expect((await sendGemini(removal)).outline).toBe(false);
    const two = await sendGemini({ ...removal, mask: twoAreaMask });
    expect(two.outline).toBe(true);
    expectDisclosed(serviceSentence(true), two);
    for (const sentence of [serviceSentence(true), serviceSentence(false), GENERAL_IMAGE_SETUP_COPY.imageServiceConsentMeaning('Gemini'), ASK_SET_REVIEW_COPY.engineImageSharing]) {
      expect(sentence).toMatch(/sometimes with an outline of where to edit/u);
      // A second try is its own crop, and may show more around the area than the first.
      expect(sentence).toMatch(/crops/iu);
    }
  });

  it('gemini, default model: a removal goes with its tagged outline', async () => {
    const sent = await sendGeminiTagged(removal);
    expect(sent).toMatchObject({ images: 2, outline: true, references: 0 });
    for (const cropFirst of [true, false]) expectDisclosed(serviceSentence(cropFirst), sent);
  });

  it.each(services)('%s: a whole-photo edit sends the photo and the instruction', async (_, send) => {
    const sent = await send(wholePhoto);
    expect(sent).toMatchObject({ images: 1, outline: false, references: 0 });
    expect(sent.text).toContain(wholePhoto.prompt);
    expect(serviceSentence(false)).toMatch(/whole photo/u);
    expectDisclosed(serviceSentence(false), sent);
  });

  it('one picture: the photo and the person’s own sentence go to Google, and nothing beside them but where a mark lies', async () => {
    const whole = await sendOnePicture('whole-photo');
    expect(whole).toMatchObject({ images: 1, outline: false, references: 0, text: `${onePictureWords}\n` });
    expect(ONE_PICTURE_COPY.goes('whole-photo', false)).toBe('Your whole photo goes to Google, with your words.');
    const placed = await sendOnePicture('whole-photo', true);
    expect(placed).toMatchObject({ images: 1, outline: false, references: 0 });
    expect(placed.text.split('\n').filter(Boolean)).toEqual([onePictureWords, expect.stringMatching(/^\(This is about the point \[\d+, \d+\], .*\)$/u)]);
    expect(ONE_PICTURE_COPY.goes('whole-photo', true)).toBe('Your whole photo goes to Google, with your words and the place you marked.');
    const some = await sendOnePicture('marked-part');
    expect(some).toMatchObject({ images: 1, outline: false, references: 0 });
    expect(some.text.split('\n').filter(Boolean)).toEqual([onePictureWords,
      '(This is a part of a larger photo. It is about the point [500, 465], given as [y, x] normalized to 0-1000, in the centre of it.)']);
    expect(ONE_PICTURE_COPY.goes('marked-part', true)).toBe('Only the part around your mark goes to Google, with your words and the place you marked.');
  });

  it('openai: a ticked reference photo goes along and is counted', async () => {
    const sent = await sendOpenAI({ ...wholePhoto, approvedReference });
    expect(sent.references).toBe(1);
    expectDisclosed(serviceSentence(false, ['logo']), sent);
  });
});

const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false, parts };
const goal = 'Remove the charging cable.';
const looks = [{ methodId: 'look-1', name: `${LOOK_MARK} spring shelf`, summary: `${LOOK_MARK} for the harbour shop: warm shelf photos` }];
const program: LayerProgram = {
  programId: 'lp-sendline', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [{ id: 'i1', say: goal, layerId: 'fix' }], queries: [],
  pre: [{ id: 'fix', kind: 'patch', where: { part: 'cable' }, source: { inpaint: 'lama' }, detail: 'none' }], reframe: null, post: [], attempts: [],
};
const doubt = { layerId: 'fix', primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Halo.' } as const;
const turns = {
  plan: { mode: 'plan', scene, refusedRungs: [] },
  repair: { mode: 'repair', scene, refusedRungs: [], currentProgram: program, repair: { triedRungs: [], frozenLayerIds: [], replayLayerIds: [], targetLayerId: 'fix', doubt } },
  review: { mode: 'review', scene, refusedRungs: [], review: { instructions: 'Review the patch.', allowedLayerIds: ['fix'] } },
} satisfies Record<string, GeneralImageLayerProgramContext>;
function plannerRequest(shareEvidence: boolean, layerProgram: GeneralImageLayerProgramContext): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'sendline', intentEpoch: 0, role: layerProgram.mode === 'review' ? 'critic' : 'planner', goal,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: source.name, ...size }, { id: 'logo', role: 'reference', name: approvedReference.asset.name, width: 64, height: 64 }],
    previews: [
      renderGeneralImagePreviewFromBytes(100, 80, new Uint8Array(100 * 80 * 4).fill(200), 'source', 'source', 100),
      { ...renderGeneralImagePreviewFromBytes(40, 40, new Uint8Array(40 * 40 * 4).fill(90), 'source', 'source', 40), crop: { x: 0, y: 0, width: 40, height: 40, sourceWidth: size.width, sourceHeight: size.height } },
    ],
    layerProgram,
  };
}
const METADATA_KEYS = {
  plan: ['mode', 'goal', 'directions', 'scene', 'operations', 'adjustParams', 'refusedRungs'],
  repair: ['mode', 'goal', 'directions', 'scene', 'operations', 'adjustParams', 'refusedRungs', 'currentProgram', 'repair'],
  review: ['mode', 'goal', 'allowedLayerIds'],
} as const;
const SCENE_KEYS = ['native', 'working', 'backdrop', 'subject', 'tilt', 'corners', 'logoReference', 'upscale', 'parts'];
const PART_KEYS = ['pick', 'id', 'kind', 'label', 'box', 'reliable', 'surfaceKind', 'luma', 'rgb', 'periodic', 'reflective'];

describe('the planner sentences say what the request carries', () => {
  const recipients = (savedLooks: boolean) => describeGeneralImageSendRecipients({ plannerLabel: null, plannerPaidLimit: null, imageServiceActive: false, serviceLabel: null, extraData: { withPreview: savedLooks ? ['looks'] : [], wordsOnly: savedLooks ? ['looks'] : [] } });
  const cases = (['plan', 'repair', 'review'] as const).flatMap(mode => [true, false].flatMap(share => [true, false].flatMap(withLooks => [true, false].map(compact => ({ mode, share, withLooks, compact })))));
  it.each(cases)('$mode turn, previews $share, saved Looks $withLooks, compact $compact', ({ mode, share, withLooks, compact }) => {
    const turn = turns[mode];
    const contract = prepareGeneralImageModelContract(plannerRequest(share, withLooks ? { ...turn, scene: { ...scene, qualifiedMethods: looks } } : turn), compact);
    const metadata = JSON.parse(contract.metadata) as { goal: string; scene?: LayerProgramWireScene };
    expectOnlyKeys(contract, ['instructions', 'metadata', 'previews', 'turnMetadata', 'turnGuidance', 'schema', 'declarations']);
    expectOnlyKeys(metadata, METADATA_KEYS[mode]);
    expect(metadata.goal).toBe(goal);
    // These turns put nothing here; anything added must be read first.
    expect([contract.turnMetadata, contract.turnGuidance]).toEqual(['', '']);
    expect(contract.previews).toHaveLength(share ? 2 : 0);
    for (const preview of contract.previews) {
      expectOnlyKeys(preview, ['metadata', 'dataUrl', 'detail']);
      expectOnlyKeys(JSON.parse(preview.metadata) as object, ['assetId', 'role', 'width', 'height', 'crop']);
    }
    if (metadata.scene) {
      expectOnlyKeys(metadata.scene, withLooks ? [...SCENE_KEYS, 'qualifiedMethods'] : SCENE_KEYS);
      for (const entry of metadata.scene.parts) expectOnlyKeys(entry, PART_KEYS);
    }
    if (mode === 'plan') {
      expect(metadata.scene!.native).toEqual(size);
      expect(metadata.scene!.parts.map(entry => entry.label)).toEqual(parts.map(entry => entry.label));
    }
    const said = JSON.stringify({ ...contract, previews: contract.previews.map(preview => preview.metadata) });
    expect(said).not.toMatch(new RegExp(NAME_MARK, 'iu'));
    const sentLooks = said.includes(LOOK_MARK);
    if (mode === 'plan') expect(sentLooks).toBe(withLooks);
    const row = recipients(withLooks), sentence = share ? row.plannerSentence : row.plannerWordsOnlySentence;
    if (sentLooks) expect(sentence).toMatch(/names and descriptions of your saved Looks/u);
    if (!withLooks) expect(sentence).not.toMatch(/Look/u);
    // Sets and groups never send Looks, so their sentences do not name them.
    for (const text of [sentence, share ? ASK_SET_REVIEW_COPY.enginePreviewSharing : ASK_SET_REVIEW_COPY.engineNoPreviewSharing]) {
      expect(text).toMatch(/your words/iu);
      expect(text).toMatch(/size/u);
      expect(text).toMatch(/names, places and colours of things in/u);
      if (share) expect(text).toMatch(/previews(?:,| and) close-ups/u);
      else expect(text).toMatch(/does not see the photo|will not be sent/u);
    }
    for (const detail of [GENERAL_IMAGE_SEND_CARD_COPY.modelSharing, GENERAL_IMAGE_SETUP_COPY.modelSharing, GENERAL_IMAGE_SETUP_COPY.sharingSummary(null)]) expect(detail).toMatch(/names, places and colours of things in/u);
  });
});

/** Fields the planner contract is given and must not send on: each has its own mark, so one that turns up is easy to name. */
const KEPT_BACK = { taskId: 'zqtask', requirement: 'zqrequirement', journal: 'zqjournal', previous: 'zqprevious', unticked: 'zqunticked' };
const startingProgram: LayerProgram = { ...program, programId: 'lp-kept', intent: [{ id: 'i1', say: 'Reuse edit step 1 where it serves the current request.', layerId: 'tone' }],
  pre: [{ id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.3 }, opacity: 1 } }] };
const remembered = { templateId: 'remembered-edit', name: 'Remembered edit', summary: 'These steps are grounded on the current photo.', matchScore: 0.8, matchedRoles: ['subject'] } as const;
const plannerTurns = {
  plan: { ...turns.plan, scene: { ...scene, qualifiedMethods: looks }, startingProgram, startingProgramInfo: remembered },
  repair: turns.repair,
  review: turns.review,
  diff: { mode: 'diff', scene, refusedRungs: [], currentProgram: program, steer: { direction: 'Back off a little.', steerEpoch: 1 } },
  point: { mode: 'point', scene, refusedRungs: [], point: {
    queryId: 'q1', query: { kind: 'find', noun: 'charging cable', count: 'one' },
    candidatePicks: [{ pick: 1, label: 'Charging cable', box: { left: 4300, top: 4200, right: 5000, bottom: 5800 } }, { pick: 2, label: 'Red mug', box: { left: 3600, top: 4200, right: 4250, bottom: 5800 } }],
  } },
} satisfies Record<GeneralImageLayerProgramMode, GeneralImageLayerProgramContext>;
function markedRequest(layerProgram: GeneralImageLayerProgramContext | null): GeneralImageModelRequest {
  const plain = plannerRequest(true, layerProgram ?? turns.plan);
  const marked: GeneralImageModelRequest = { ...plain, taskId: KEPT_BACK.taskId, userDirections: ['Keep the mug.'],
    requirements: [{ id: 'req-1', text: KEPT_BACK.requirement, status: 'open' }], journal: [{ sequence: 1, stage: 'plan', summary: KEPT_BACK.journal }], previousProgram: KEPT_BACK.previous };
  if (layerProgram) return marked;
  const { layerProgram: _program, ...rest } = marked;
  return { ...rest, operationScene: { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false } };
}
/** The contract's text, previews and answer format as every planner transport receives them. */
function plannerBody(request: GeneralImageModelRequest, compact = false) {
  const { schema, declarations, ...rest } = prepareGeneralImageModelContract(request, compact);
  // The answer format is long and fixed. It is not copied out, but nothing about this photo or request may be in it.
  const other = prepareGeneralImageModelContract({ ...request, taskId: 'other', goal: 'Remove the lamp.', assets: request.assets.map(entry => ({ ...entry, name: 'other' })), requirements: [], userDirections: [] }, compact);
  expect(JSON.stringify([schema, declarations])).toBe(JSON.stringify([other.schema, other.declarations]));
  for (const label of [...parts.map(entry => entry.label), goal, NAME_MARK, LOOK_MARK, ...Object.values(KEPT_BACK)]) expect(JSON.stringify([schema, declarations]).toLowerCase()).not.toContain(label.toLowerCase());
  return rest;
}

/**
 * What the planner sentence must say for each thing the builder lists. `null` means the sentence does not name it today:
 * a yes or no, or the engine's own step names and settings. A new subject has to be given its words, or its `null`, here.
 */
const PLANNER_SENTENCE_NAMES: Readonly<Record<TurnBriefSubject, RegExp | null>> = {
  'your-words': /your words/iu,
  'photo-size': /photo size/u,
  'photo-contents': /names, places and colours of things in/u,
  photo: /previews, close-ups/u,
  draft: /previews, close-ups/u,
  reference: /plus 1 reference photo/u,
  'saved-looks': /names and descriptions of your saved Looks/u,
  'earlier-edits': /steps from earlier edits/u,
  'edit-steps': null, 'marked-area': null, 'reference-attached': null,
};
describe('the builder’s own list of what a turn sends', () => {
  const pictures = ([['logo', 'reference'], ['candidate-draft', 'candidate']] as const).map(([id, role]) =>
    renderGeneralImagePreviewFromBytes(64, 64, new Uint8Array(64 * 64 * 4).fill(20), id, role, 64));
  const cases = Object.keys(plannerTurns).flatMap(mode => [true, false].map(share => ({ mode: mode as GeneralImageLayerProgramMode, share })));
  it.each(cases)('$mode turn, previews $share: names every field and picture sent, and the card covers it', ({ mode, share }) => {
    const marked = markedRequest(plannerTurns[mode]);
    const request = { ...marked, shareEvidence: share, previews: [...marked.previews, ...pictures] };
    const { contract, sends } = buildTurnBrief(request, plannerTurns[mode]);
    expect(contract).toEqual(prepareGeneralImageModelContract(request));
    const listed = (place: string) => sends.filter(item => item.place === place).map(item => item.name);
    const { scene: sentScene, ...fields } = JSON.parse(contract.metadata) as { scene?: object };
    expect(listed('metadata').sort()).toEqual([...Object.keys(fields), ...Object.keys(sentScene ?? {}).map(key => `scene.${key}`)].sort());
    expect(listed('previews')).toEqual(contract.previews.map(preview => (JSON.parse(preview.metadata) as { assetId: string }).assetId));
    // The card says only what this turn has, so a subject given to the wrong field or picture is not named.
    const extra = mode === 'plan' ? ['looks', 'earlier-edits'] as const : [];
    const row = describeGeneralImageSendRecipients({ plannerLabel: null, plannerPaidLimit: null, imageServiceActive: true, serviceLabel: null, approvedReferenceNames: ['logo'], extraData: { withPreview: extra, wordsOnly: extra } });
    for (const subject of new Set(sends.flatMap(item => item.tells))) {
      const named = PLANNER_SENTENCE_NAMES[subject];
      if (named) expect(share ? row.plannerSentence : row.plannerWordsOnlySentence, subject).toMatch(named);
    }
  });
});

const signal = new AbortController().signal;
/** What a transport adds around the contract: its own text stands, the contract's text is named by its place. */
function aroundContract(body: unknown, request: GeneralImageModelRequest, compact = false): unknown {
  const contract = prepareGeneralImageModelContract(request, compact);
  const known: [string, string][] = [[JSON.stringify(contract.schema), '<answer format>'], [contract.declarations ?? '', '<declarations>'], [contract.instructions, '<instructions>'], ...generalImageModelInputParts(contract).flatMap((entry, index): [string, string][] => 'text' in entry ? [[entry.text, `<input part ${index + 1}>`]] : [])];
  const walk = (value: unknown): unknown => typeof value === 'string' ? known.reduce((text, [from, to]) => from ? text.split(from).join(to) : text, value)
    : Array.isArray(value) ? value.map(walk)
      : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, /schema/iu.test(key) && typeof entry === 'object' ? '<answer format>' : walk(entry)])) : value;
  return walk(body);
}
async function plannerPost(kind: 'openai' | 'gemini'): Promise<unknown> {
  const bodies: string[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    const address = String(url);
    if (address.includes('?pageSize=')) return Response.json({ models: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-carbon'].map(id => ({ name: `models/${id}`, inputTokenLimit: 1_048_576, outputTokenLimit: 32_768, supportedGenerationMethods: ['generateContent', 'countTokens'] })) });
    if (address.endsWith('/v1/models')) return Response.json({ data: [{ id: 'gpt-6-luna' }, { id: 'gpt-6.1-terra' }, { id: 'gpt-6.1-sol' }] });
    if (address.endsWith(':countTokens')) return Response.json({ totalTokens: 100 });
    if (address.endsWith('/input_tokens')) return Response.json({ input_tokens: 100 });
    bodies.push(String(init?.body));
    return Response.json({}, { status: 500 });
  };
  const policy = kind === 'openai' ? createRoutingPolicy('gpt-6-luna', 'gpt-6.1-sol') : createGeminiRoutingPolicy();
  const request = { ...markedRequest(plannerTurns.plan), routingPolicyId: policy.policyId, maxModelCostMicros: 5_000_000 };
  const backend = kind === 'openai'
    ? createGeneralImageProviderBackend({ environment: { OPENAI_API_KEY: 'fixture' }, workerId: 'worker', model: 'gpt-6-luna', imageService: null, fetcher })
    : createGeminiGeneralImageProviderBackend({ environment: { GEMINI_API_KEY: 'fixture' }, workerId: 'worker', fetcher });
  await backend.propose(request, signal).catch(() => undefined);
  expect(bodies).toHaveLength(1);
  return aroundContract(JSON.parse(bodies[0]!), request);
}

const printPrompt = 'Print the attached graphic in the marked place.';
const inkZone = asset('zone', 'mask', size.width, size.height, (x, y) => [x > 620 && x < 680 && y > 440 && y < 560 ? 255 : 0, 0, 0, 255]);
function samePhotoReference() {
  const rect = { x: 16, y: 16, width: 128, height: 128 }, sourceBytes = decodeGeneralImagePixels(source)!;
  const crop = extractSamePhotoCropRgba(sourceBytes, size.width, size.height, rect)!;
  const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  return { rect, sourcePixelSha256: sha(sourceBytes), pixelSha256: sha(crop.data),
    asset: { id: 'donor', name: `${NAME_MARK} donor.png`, role: 'reference' as const, ...encodeGeneralImagePixels(crop.width, crop.height, crop.data)! } };
}
const bodyOf = async (sent: Promise<Outbound>) => (await sent).body;
const plan = markedRequest(plannerTurns.plan);
/** Every kind of request a run started by the Send card can make. */
const requestKinds: Readonly<Record<string, () => unknown>> = {
  ...Object.fromEntries(Object.entries(plannerTurns).map(([mode, turn]) => [`planner-${mode}`, () => plannerBody(markedRequest(turn))])),
  'planner-plan-sent-back': () => plannerBody({ ...plan, feedback: 'The plan left out part of the request.' }),
  'planner-plan-compact': () => plannerBody(plan, true),
  'planner-operation': () => plannerBody(markedRequest(null)),
  'planner-by-openai': () => plannerPost('openai'),
  'planner-by-gemini': () => plannerPost('gemini'),
  'planner-by-codex-cli': () => { const { baseInstructions, prompt, images } = projectCodexRequest(plan); return aroundContract({ baseInstructions, prompt, images: images.map(image => ({ name: image.name, bytes: Buffer.from(image.bytes).toString('base64') })) }, plan); },
  'planner-by-claude-cli': () => { const { system, input } = projectClaudeRequest(plan); return aroundContract({ system, input: JSON.parse(input) as unknown }, plan); },
  'planner-by-agy-cli': () => { const { systemAppend, schemaLead, promptBlocks } = projectAgyRequest(plan); return aroundContract({ systemAppend, schemaLead, promptBlocks }, plan, true); },
  'image-gemini-crop': () => bodyOf(sendGemini(removal)),
  'image-gemini-crop-outline': () => bodyOf(sendGemini({ ...removal, mask: twoAreaMask })),
  'image-gemini-crop-same-photo': () => bodyOf(sendGemini({ ...removal, samePhotoReference: samePhotoReference() })),
  'image-gemini-tagged-crop': () => bodyOf(sendGeminiTagged(removal)),
  'image-gemini-whole': () => bodyOf(sendGemini(wholePhoto)),
  'image-gemini-whole-reference': () => bodyOf(sendGemini({ ...wholePhoto, approvedReference })),
  'image-gemini-graphic-print': () => bodyOf(sendGeminiTagged({ cropOnly: true, quality: 'low', patchKind: 'add-integrate', prompt: printPrompt, softZone: inkZone, approvedReference })),
  'image-gemini-one-picture': () => bodyOf(sendOnePicture('whole-photo')),
  'image-gemini-one-picture-mark': () => bodyOf(sendOnePicture('whole-photo', true)),
  'image-gemini-one-picture-part': () => bodyOf(sendOnePicture('marked-part')),
  'image-openai-crop': () => bodyOf(sendOpenAI(removal)),
  'image-openai-whole': () => bodyOf(sendOpenAI(wholePhoto)),
  'image-openai-whole-reference': () => bodyOf(sendOpenAI({ ...wholePhoto, approvedReference })),
};

/** An image as its kind and size, so a different crop or one more picture shows; its bytes say nothing a reader could check. */
function imageLabel(base64: string): string | null {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > 24 && bytes.subarray(1, 4).toString('latin1') === 'PNG') return `<png ${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}>`;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  for (let at = 2; at + 9 < bytes.length; at += 2 + bytes.readUInt16BE(at + 2)) {
    const marker = bytes[at + 1]!;
    if (marker >= 0xc0 && marker <= 0xc3) return `<jpeg ${bytes.readUInt16BE(at + 7)}x${bytes.readUInt16BE(at + 5)}>`;
  }
  return null;
}
/** The same body laid out to be read: pictures by size, JSON inside text opened up, long text one sentence to a line. */
function readable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(readable);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, readable(entry)]));
  if (typeof value !== 'string') return value;
  const image = /^(?:data:image\/[a-z]+;base64,)?([A-Za-z0-9+/]{40,}={0,2})$/u.exec(value);
  const label = image ? imageLabel(image[1]!) : null;
  if (label) return label;
  if (/^[{[]/u.test(value)) try { return { json: readable(JSON.parse(value)) }; } catch { /* Plain text that starts with a bracket. */ }
  return value.length <= 100 ? value : value.split(/(?<=[.;:?!]\s)|(?<=\n)/u);
}

/**
 * Every place in the worker that builds or sends a request to a provider, counted by file. A new one changes a count: if
 * the Send card's run can reach it, add its request to `requestKinds`; if not, say here which feature it belongs to.
 */
const BUILDERS = ['fetcher(', 'store: false', 'new FormData(', 'prepareGeneralImageModelContract('] as const;
const builderPlaces: Readonly<Record<string, readonly [number, number, number, number, string]>> = {
  'provider.ts': [3, 3, 0, 1, 'planner-by-openai; the other two belong to a batch of photos'],
  'geminiProvider.ts': [6, 3, 0, 1, 'planner-by-gemini, counted and then sent with the same body; the other two pairs belong to a batch of photos'],
  'codexCliProtocol.ts': [0, 0, 0, 1, 'planner-by-codex-cli'],
  'claudeCliProtocol.ts': [0, 0, 0, 1, 'planner-by-claude-cli'],
  'agyCliProtocol.ts': [0, 0, 0, 1, 'planner-by-agy-cli'],
  'geminiImageService.ts': [2, 2, 0, 0, 'lists models with no body; every image-gemini kind but the tagged crop'],
  'geminiHardMask.ts': [0, 1, 0, 0, 'image-gemini-tagged-crop'],
  'geminiDirectPicture.ts': [0, 1, 0, 0, 'every image-gemini-one-picture kind'],
  'openAIImageService.ts': [1, 0, 1, 0, 'every image-openai kind'],
  'modelContract.ts': [0, 0, 0, 1, 'the contract itself'],
  'workingInputRegistry.ts': [0, 0, 0, 1, 'measures a request; sends nothing'],
  'geminiProviderRouting.ts': [1, 0, 0, 0, 'lists models; no body'],
  'providerPreflight.ts': [1, 0, 0, 0, 'checks a key; nothing about the task'],
  'geminiOutlineRequest.ts': [0, 2, 0, 0, 'paid outlines; not called by the run'],
  'capabilityAuthoringProvider.ts': [1, 1, 0, 0, 'project tools'],
  'methodAuthoringProvider.ts': [1, 1, 0, 0, 'project methods'],
  'imageVariantSelectorProvider.ts': [1, 1, 0, 0, 'choosing between image variants'],
  'cachePrefixBench.ts': [0, 0, 0, 2, 'a bench'],
};

describe('the whole body of every request the card can lead to matches its reviewed copy', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-01T18:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });
  const folder = join(import.meta.dirname, '__fixtures__', 'send-card-outbound');
  it.each(Object.keys(requestKinds))('%s', async kind => {
    const text = `${JSON.stringify(readable(await requestKinds[kind]!()), null, 1)}\n`;
    expect(text).not.toMatch(new RegExp([NAME_MARK, ...Object.values(KEPT_BACK)].join('|'), 'iu'));
    await expect(text).toMatchFileSnapshot(join(folder, `${kind}.json`));
  });

  it('has one reviewed copy for each kind, and no other', () => {
    expect(readdirSync(folder).sort()).toEqual(Object.keys(requestKinds).map(kind => `${kind}.json`).sort());
  });

  it('knows every place that builds a request', () => {
    const found = Object.fromEntries(readdirSync(import.meta.dirname).filter(name => name.endsWith('.ts') && !name.endsWith('.test.ts')).flatMap(name => {
      const text = readFileSync(join(import.meta.dirname, name), 'utf8');
      const counts = BUILDERS.map(sign => text.split(sign).length - 1);
      return counts.some(count => count > 0) ? [[name, counts]] : [];
    }));
    expect(found).toEqual(Object.fromEntries(Object.entries(builderPlaces).map(([name, place]) => [name, place.slice(0, 4)])));
  });
});
