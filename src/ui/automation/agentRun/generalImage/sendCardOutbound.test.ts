// Reads the Send card's recipient sentences against the requests the engine really builds. The provider is a stand-in
// that records the request and answers with an error, so nothing is sent. A field that no sentence covers fails here.
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE } from '@/lib/automation/generalImage/approvedReferences';
import type { LayerProgramWirePart, LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { paidRemovalBrief, paidRemovalBriefFields } from '@/lib/automation/generalImage/paidRemovalBrief';
import { encodeGeneralImagePixels, renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
import { createGeminiFullFrameImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS } from '../../../../../scripts/generalImageWorker/geminiImageService';
import { prepareGeneralImageModelContract } from '../../../../../scripts/generalImageWorker/modelContract';
import { createOpenAIImageService } from '../../../../../scripts/generalImageWorker/openAIImageService';
import { describeGeneralImageSendRecipients, GENERAL_IMAGE_SEND_CARD_COPY } from './generalImageSendCardCopy';
import { GENERAL_IMAGE_SETUP_COPY } from './generalImageSetupCopy';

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
  return { id, name: id, role, ...encodeGeneralImagePixels(width, height, data)! };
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

interface Outbound { readonly images: number; readonly outline: boolean; readonly references: number; readonly text: string }
const base = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'sendline', intentEpoch: 0, source, mask: boxMask } as const;

async function sendGemini(extra: Partial<GeneralImageServiceRequest> & { readonly prompt: string }): Promise<Outbound> {
  const model = 'gemini-nano-banana-2.1', bodies: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return Response.json({ models: [{ name: `models/${model}` }] });
    bodies.push(String(init.body));
    return new Response('{}', { status: 500 });
  });
  const service = createGeminiFullFrameImageService({ model, apiKey: 'fixture', maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS, fetcher, imageSize: 'auto', focusWindow: 'auto', regionalMask: 'envelope' });
  const signal = new AbortController().signal;
  await service.imageEdit({ ...base, imageService: await service.status(signal), maxCostMicros: GEMINI_IMAGE_MIN_RESERVATION_MICROS, ...extra }, signal).catch(() => undefined);
  expect(bodies).toHaveLength(1);
  const body = JSON.parse(bodies[0]!) as { input: { type: string; text?: string }[] };
  // Everything but `input` is a setting. A new key must be read, and disclosed if it says anything about the photo.
  expect(Object.keys(body).sort()).toEqual(['generation_config', 'input', 'model', 'response_format', 'store', 'tools']);
  expect(new Set(body.input.map(entry => entry.type))).toEqual(new Set(['text', 'image']));
  const images = body.input.filter(entry => entry.type === 'image').length;
  const text = body.input.map(entry => entry.text ?? '').join('\n');
  const outline = /edit mask/u.test(text);
  return { images, outline, references: images - 1 - Number(outline), text };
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
  const pictures = form.getAll('image[]').length, outline = form.has('mask');
  return { images: pictures + Number(outline), outline, references: pictures - 1, text: String(form.get('prompt')) };
}

/** What a sentence must say for each thing the request carried. */
function expectDisclosed(sentence: string, sent: Outbound): void {
  expect(sent.images).toBeGreaterThan(0);
  expect(sentence).toMatch(/photo|crop/iu);
  expect(sent.text.trim()).not.toBe('');
  expect(sentence).toMatch(/a written instruction based on your words/u);
  if (sent.outline) expect(sentence).toMatch(/outline/u);
  if (sent.references > 0) expect(sentence).toContain(`${sent.references} reference photo`);
  const named = neighbours.filter(label => sent.text.toLowerCase().includes(label));
  if (/charging cable/iu.test(sent.text)) expect(sentence).toMatch(/To remove something, it can name that/u);
  if (named.length > 0) expect(sentence).toMatch(/up to three things near it/u);
  expect(named.length).toBeLessThanOrEqual(3);
}
const serviceSentence = (cropFirst: boolean, references: readonly string[] = []) => describeGeneralImageSendRecipients({
  plannerLabel: null, plannerPaidLimit: null, imageServiceActive: true, serviceLabel: null, cropFirst, approvedReferenceNames: references,
}).imageServiceSentence!;

describe('the image-service sentences say what the request carries', () => {
  it.each([['gemini', sendGemini], ['openai', sendOpenAI]] as const)('%s: a paid removal sends the object’s name and three neighbours’ names', async (_, send) => {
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

  it.each([['gemini', sendGemini], ['openai', sendOpenAI]] as const)('%s: a whole-photo edit sends the photo and the instruction', async (_, send) => {
    const sent = await send(wholePhoto);
    expect(sent).toMatchObject({ images: 1, outline: false, references: 0 });
    expect(sent.text).toContain(wholePhoto.prompt);
    expect(serviceSentence(false)).toMatch(/whole photo/u);
    expectDisclosed(serviceSentence(false), sent);
  });

  it('openai: a ticked reference photo goes along and is counted', async () => {
    const sent = await sendOpenAI({ ...wholePhoto, approvedReference });
    expect(sent.references).toBe(1);
    expectDisclosed(serviceSentence(false, ['logo']), sent);
  });
});

const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false, parts };
const goal = 'Remove the charging cable.';
function plannerRequest(shareEvidence: boolean): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'sendline', intentEpoch: 0, role: 'planner', goal,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Desk', ...size }],
    previews: [renderGeneralImagePreviewFromBytes(100, 80, new Uint8Array(100 * 80 * 4).fill(200), 'source', 'source', 100)],
    layerProgram: { mode: 'plan', scene, refusedRungs: [] },
  };
}

describe('the planner sentences say what the request carries', () => {
  const recipients = describeGeneralImageSendRecipients({ plannerLabel: null, plannerPaidLimit: null, imageServiceActive: false, serviceLabel: null });
  it.each([
    ['with photo', true, [recipients.plannerSentence, ASK_SET_REVIEW_COPY.enginePreviewSharing]],
    ['words only', false, [recipients.plannerWordsOnlySentence, ASK_SET_REVIEW_COPY.engineNoPreviewSharing]],
  ] as const)('%s', (_, share, sentences) => {
    const contract = prepareGeneralImageModelContract(plannerRequest(share), true);
    const metadata = JSON.parse(contract.metadata) as { goal: string; scene: LayerProgramWireScene };
    // Words, the scene, and the app's own menu. A new key must be read, and disclosed if it says anything about the photo.
    expect(Object.keys(metadata).sort()).toEqual(['directions', 'goal', 'mode', 'operations', 'refusedRungs', 'scene']);
    expect(metadata.goal).toBe(goal);
    expect(metadata.scene.native).toEqual(size);
    expect(metadata.scene.parts.map(entry => entry.label)).toEqual(parts.map(entry => entry.label));
    expect(contract.previews).toHaveLength(share ? 1 : 0);
    for (const sentence of sentences) {
      expect(sentence).toMatch(/your words/iu);
      expect(sentence).toMatch(/size/u);
      expect(sentence).toMatch(/what this device found in/u);
      if (share) expect(sentence).toMatch(/previews/u);
      else expect(sentence).toMatch(/does not see the photo|will not be sent/u);
    }
    for (const detail of [GENERAL_IMAGE_SEND_CARD_COPY.modelSharing, GENERAL_IMAGE_SETUP_COPY.sharingSummary(null)]) expect(detail).toMatch(/what this device found in/u);
  });
});
