// $0 end-to-end dry run of the paid regional removal chain, on SYNTHETIC live-shaped photos computed here (no photograph,
// crop or receipt; nothing is written to disk). It drives the real code from the removal brief to the composed pixels:
//   paidRemovalBriefFields/paidRemovalBrief (the flow's structured brief) -> buildRemovalZone (core + halo + relight band)
//   -> generativeSourcePlugin (client paidPatchPrompt + soft zone) -> the request the program task dispatches, through the
//   protocol parser -> createGeminiFullFrameImageService (worker paidPatchPrompt, mask gate, mask-free brief, JPEG carrier,
//   serialized POST) -> a scripted fake Gemini reply rendered from the clean truth on the carrier the service planned
//   -> registration, alignment checks and composePaidCarrierResult inside the service.
// The fetcher is a local stub: the catalog GET and the one POST are answered here, and the POST JSON is captured and checked
// (prompt text, image parts, mask bytes and geometry). Live check 10 (2026-12-07) regressed on four seams no leaf test
// covered: the brief lost the target's name, the gate read one mask and sent another, a soft-zone rim/stipple/drift was
// composed into the photo. The name, mask-geometry, rim and reframe assertions were each shown to fail with their defect put
// back (see paidPipelineDryRun.test.ts). The stipple and dark-drift bounds pass on main but did NOT fire when the live-10
// grain-scope or local-offset fix was reverted on these synthetic scenes: treat them as regression bounds, not proof.
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageServiceRequest } from '@/lib/automation/generalImage/protocol';
import type { LayerProgramWirePart } from '@/lib/automation/generalImage/layerProgramContract';
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { buildRemovalZone, registerPaidRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import { paidRemovalBrief, paidRemovalBriefFields } from '@/lib/automation/generalImage/paidRemovalBrief';
import { generativeSourcePlugin } from '@/lib/automation/generalImage/sources/generativeSource';
import type { GenerativeSourceRequest } from '@/lib/automation/generalImage/sources/types';
import { SCENE_MODEL_GRID } from '@/lib/automation/generalImage/sceneModelTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import type { GeneralImageImageService } from '../generalImageWorker/mixedBackend';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { dilateSquare } from '@/lib/automation/generalImage/criticCoverageKernel';
import { geminiHardMaskMarginPx, planGeminiHardMaskWindow } from '../generalImageWorker/geminiHardMask';
import { PAID_REMOVAL_RELIGHT_PER_1024_PX } from '@/automationRuntime/generalImage/layerProgramFlow';
import { createHash } from 'node:crypto';
import jpeg from 'jpeg-js';
import { geminiRegionalMaskImageNeeded } from '../generalImageWorker/geminiEditInput';
import {
  cropGeminiFocusWindow,
  GEMINI_AVOID_BISECT_MIN_PIXELS,
  geminiPlaneComponentBoxes,
  prepareGeminiFullFrame,
  prepareGeminiFullFrameMask,
  type GeminiFocusWindow,
} from '../generalImageWorker/geminiFrameMapping';
import { createGeminiFullFrameImageService, GEMINI_HARD_MASK_AUTO_REVISION_SUFFIX, GEMINI_IMAGE_DEFAULT_MODEL, GEMINI_IMAGE_MIN_RESERVATION_MICROS, selectGeminiFullFramePlan } from '../generalImageWorker/geminiImageService';

const W = 1200, H = 900;
/** Wire part boxes are on the scene model's 0..10,000 grid. */
const G = SCENE_MODEL_GRID;
const MODEL = GEMINI_IMAGE_DEFAULT_MODEL;
const PROVIDER_HOST = /generativelanguage\.googleapis\.com/u;
/**
 * A short plug lead: a thin diagonal core (the mask gate alone would keep a mask image for it) whose relight-fattened zone
 * fills its box (so the zone that is sent travels mask-free), crossing a dark and a light part of a wood-like surface.
 */
const CABLE = { ax: 600, ay: 420, bx: 655, by: 468, radius: 6 } as const;
/** Faint contact rim just outside the cable's matte (below the soft-zone noise ramp): the live-10 sneaker/sticker ring. */
const RIM = { from: 6, to: 8.5, depth: 4 } as const;
/** Coarse grain beside the lead (fabric, a shadow edge), inside the zone past the rim fade and kept: no clean exterior for grain. */
const WEAVE = { from: 13, to: 22, amplitude: 6 } as const;

export const PAID_PIPELINE_DRY_RUN_LIMITS = Object.freeze({
  /** Mean |result - truth| on the band just outside the cable's matte (levels). */
  outlineRing: 2.5,
  /** High-pass std of the result over the written core, relative to the truth's. */
  stippleRatio: 1.6,
  /** Mean signed result - truth over the written core in the dark area (levels). */
  darkDrift: 2.5,
  /** Mean |result - truth| over the core (levels): the removal really happened. */
  coreError: 12,
  /** Share of the source's cast-shadow pixels still darker than the truth by more than 8 levels (the zone cut the shadow). */
  shadowLeft: 0.02,
});

function segmentDistance(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}
const cableDistance = (x: number, y: number) => segmentDistance(x, y, CABLE.ax, CABLE.ay, CABLE.bx, CABLE.by);
const hash = (x: number, y: number) => { const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return n - Math.floor(n); };
/** Dark left part of the frame (dark wood), light elsewhere, with a soft 12 px transition across the lead. */
const darkness = (x: number, _y: number) => Math.max(0, Math.min(1, (628 - x) / 12 + 0.5));
const surface = (x: number, y: number) => {
  const base = 150 - 100 * darkness(x, y);
  return base + 5 * Math.sin(x / 9) * Math.cos(y / 11) + 4 * (hash(x, y) - 0.5);
};
const bowl = (x: number, y: number) => Math.hypot(x - 730, y - 360) <= 30;

type Pixel = (x: number, y: number) => number;
function raster(pixel: Pixel): Uint8Array {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = Math.max(0, Math.min(255, Math.round(pixel(x, y))));
    data.set([v, Math.max(0, v - 10), Math.max(0, v - 26), 255], (y * W + x) * 4);
  }
  return data;
}

interface Scene {
  readonly truth: Uint8Array;
  readonly source: Uint8Array;
  readonly core: Uint8Array;
  readonly parts: readonly LayerProgramWirePart[];
  readonly targetNoun: string | null;
}

function cableScene(): Scene {
  const clean: Pixel = (x, y) => {
    if (bowl(x, y)) return 225;
    const d = cableDistance(x, y);
    const weave = d > WEAVE.from && d <= WEAVE.to ? WEAVE.amplitude * (hash(x + 7, y + 3) - 0.5) : 0;
    return surface(x, y) + weave;
  };
  const truth = raster(clean);
  const source = raster((x, y) => {
    const d = cableDistance(x, y);
    if (d <= CABLE.radius) return 236;
    return clean(x, y) - (d > RIM.from && d <= RIM.to ? RIM.depth : 0);
  });
  const core = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (cableDistance(x, y) <= CABLE.radius) core[y * W + x] = 255;
  const box = (x0: number, y0: number, x1: number, y1: number) => ({ left: Math.round(x0 * G / W), top: Math.round(y0 * G / H), right: Math.round(x1 * G / W), bottom: Math.round(y1 * G / H) });
  return {
    truth, source, core, targetNoun: 'cable',
    parts: [
      { id: 'cable', kind: 'object', label: 'white charging cable', box: box(594, 414, 661, 474), reliable: true },
      { id: 'bowl', kind: 'product', label: 'ceramic bowl', box: box(700, 330, 760, 390), reliable: true },
    ],
  };
}

/** Two separate marks: the zone that would be sent has two regions, so the mask image must travel (and match). */
function twoMarkScene(): Scene {
  const inMark = (x: number, y: number) => Math.hypot(x - 520, y - 450) <= 16 || Math.hypot(x - 700, y - 450) <= 16;
  const truth = raster((x, y) => surface(x, y) + 40);
  const source = raster((x, y) => inMark(x, y) ? 30 : surface(x, y) + 40);
  const core = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inMark(x, y)) core[y * W + x] = 255;
  return { truth, source, core, targetNoun: null, parts: [{ id: 'marks', kind: 'mark', label: 'marks', box: { left: 0.4 * G, top: 0.45 * G, right: 0.6 * G, bottom: 0.55 * G }, reliable: true }] };
}

/**
 * A long thin lead on lit wood under a low light from the right: its cast shadow runs LONG_SHADOW.length px to the left
 * of the lead (the last LONG_SHADOW.penumbra px fading out). Live check w6 (cable photo): the relight band ended inside
 * such a shadow, so the reply's shadow-free surface met the kept shadow in a straight step at the zone's edge.
 */
const LONG_SHADOW = { x: 640, top: 120, bottom: 780, radius: 5, length: 80, penumbra: 8, ratio: 0.6 } as const;
function longShadowScene(): Scene {
  const lit: Pixel = (x, y) => 150 + 5 * Math.sin(x / 9) * Math.cos(y / 11) + 4 * (hash(x, y) - 0.5);
  const inY = (y: number) => y >= LONG_SHADOW.top && y <= LONG_SHADOW.bottom;
  const shade = (x: number, y: number) => {
    const behind = LONG_SHADOW.x - LONG_SHADOW.radius - x;
    if (!inY(y) || behind <= 0 || behind > LONG_SHADOW.length) return 1;
    const fade = Math.max(0, Math.min(1, (behind - (LONG_SHADOW.length - LONG_SHADOW.penumbra)) / LONG_SHADOW.penumbra));
    return LONG_SHADOW.ratio + (1 - LONG_SHADOW.ratio) * fade;
  };
  const inLead = (x: number, y: number) => inY(y) && Math.abs(x - LONG_SHADOW.x) <= LONG_SHADOW.radius;
  const truth = raster(lit);
  const source = raster((x, y) => inLead(x, y) ? 236 : lit(x, y) * shade(x, y));
  const core = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inLead(x, y)) core[y * W + x] = 255;
  const box = (x0: number, y0: number, x1: number, y1: number) => ({ left: Math.round(x0 * G / W), top: Math.round(y0 * G / H), right: Math.round(x1 * G / W), bottom: Math.round(y1 * G / H) });
  return { truth, source, core, targetNoun: 'cable',
    parts: [{ id: 'cable', kind: 'object', label: 'white charging cable', box: box(634, 114, 646, 786), reliable: true }] };
}

/** How the scripted reply departs from the clean truth on the carrier the service planned. */
type ReplyShape = 'clean' | 'dark-lift' | 'reframed';

export interface DryRunScenario {
  readonly name: string;
  readonly describes: string;
  readonly scene: 'cable' | 'two-marks' | 'long-shadow';
  readonly reply: ReplyShape;
  /** The flow brief's input: 'structured' = paidRemovalBrief on the grounded noun; else the finding fallback wording. */
  readonly brief: 'structured' | 'no-trace-fallback';
  readonly expect: 'accepted' | 'refused';
  /** Whether the mask image must be on the wire. */
  readonly maskImage: boolean;
  /** 'hard-mask' leaves the service on its default mask mode and answers with a PNG at the base's size; else the envelope chain. */
  readonly transport?: 'hard-mask';
}

export const PAID_PIPELINE_DRY_RUN_SCENARIOS: readonly DryRunScenario[] = [
  { name: 'cable-clean', describes: 'short diagonal lead, fat relight zone, faint contact rim and coarse grain beside it; clean reply',
    scene: 'cable', reply: 'clean', brief: 'structured', expect: 'accepted', maskImage: false },
  { name: 'cable-dark-lift', describes: 'the reply lifts the dark part of the crop by up to 8 levels (live-10 dark-area drift)',
    scene: 'cable', reply: 'dark-lift', brief: 'structured', expect: 'accepted', maskImage: false },
  { name: 'cable-no-trace-brief', describes: 'the finding fallback "... with no trace of the white cable" must still name the cable',
    scene: 'cable', reply: 'clean', brief: 'no-trace-fallback', expect: 'accepted', maskImage: false },
  { name: 'cable-reframed', describes: 'the reply is zoomed 12% about its centre (the model reframed the crop)',
    scene: 'cable', reply: 'reframed', brief: 'structured', expect: 'refused', maskImage: false },
  { name: 'two-marks-mask', describes: 'two separate marks: the mask image is sent and is the gate\'s own geometry',
    scene: 'two-marks', reply: 'clean', brief: 'structured', expect: 'accepted', maskImage: true },
  { name: 'long-shadow-clean', describes: 'a long lead under low light: the reply also removes its long cast shadow, which the zone must take whole',
    scene: 'long-shadow', reply: 'clean', brief: 'structured', expect: 'accepted', maskImage: false },
  { name: 'cable-hard-mask', describes: 'the default removal path: an isolated lead goes as the tagged hard mask, PNG base and mask out, PNG reply in',
    scene: 'cable', reply: 'clean', brief: 'structured', expect: 'accepted', maskImage: true, transport: 'hard-mask' },
];

export interface DryRunScenarioResult {
  readonly name: string;
  readonly issues: readonly string[];
  readonly outcome: 'accepted' | 'refused';
  readonly refusal: string | null;
  readonly posts: number;
  readonly sentImages: number;
  /** Set on the scenario that ran the default tagged hard mask. */
  readonly transport?: 'hard-mask';
  readonly targetMentions: number | null;
  /** The edit instruction exactly as serialized in the POST. */
  readonly instruction: string | null;
  readonly metrics: Readonly<Record<string, number>>;
  /** SHA-256 prefixes of the serialized POST and of the scripted reply bytes: a rerun compares them to place a flake. */
  readonly wire: Readonly<{ post: string | null; reply: string | null }>;
}

/** Brief, zone, client source step and the dispatched request, as the flow and program task build them. */
async function buildRequest(scenario: DryRunScenario, scene: Scene, imageService: GeneralImageServiceRequest['imageService']) {
  const zone = buildRemovalZone({ width: W, height: H, core: scene.core, relightPer1024Px: PAID_REMOVAL_RELIGHT_PER_1024_PX });
  if (!zone) throw new Error('The synthetic removal zone is empty.');
  const where = { part: scene.parts[0]!.id };
  const fields = paidRemovalBriefFields({ where, parts: scene.parts, roi: zone.roi, working: { width: W, height: H } });
  const structured = paidRemovalBrief(scene.targetNoun ? { ...fields, target: scene.targetNoun, keep: fields.keep.filter(label => label !== scene.targetNoun) } : fields);
  const brief = scenario.brief === 'structured' ? structured : 'surrounding surface texture with no trace of the white cable';
  // layerProgramFlow.regionalRepairDetail: one flat clause for the template's detail slot.
  const detail = brief.replace(/[.!?;\s]+/gu, ' ').trim().slice(0, 320);
  const source: Source = { generative: { kind: 'remove', prompt: detail, refs: [] } } as Source;
  registerPaidRemovalZone(source, zone);
  const { roi } = zone;
  const crop = new Uint8Array(roi.width * roi.height * 4);
  for (let y = 0; y < roi.height; y++) crop.set(scene.source.subarray(((roi.y + y) * W + roi.x) * 4, ((roi.y + y) * W + roi.x + roi.width) * 4), y * roi.width * 4);
  const rgbCrop: RgbCrop = { width: roi.width, height: roi.height, data: crop, roi };
  let captured = null as GenerativeSourceRequest | null;
  await generativeSourcePlugin.execute(source, rgbCrop, zone.zone, new Uint8Array(zone.zone.length), {
    runGenerative: async req => { captured = req; return rgbCrop; },
  });
  if (!captured) throw new Error('The generative source did not dispatch.');
  const req: GenerativeSourceRequest = captured;
  // generalImageProgramTask.dispatchGenerativeSource: the stage mask is the matte; the soft zone is red = core, green = protect.
  const maskRgba = new Uint8Array(W * H * 4), softRgba = new Uint8Array(W * H * 4);
  for (let i = 3; i < softRgba.length; i += 4) softRgba[i] = 255;
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    const from = y * roi.width + x, to = ((roi.y + y) * W + roi.x + x) * 4;
    if (req.alpha[from]) maskRgba.fill(req.alpha[from]!, to, to + 4);
    if (req.softZone?.core[from]) softRgba[to] = 255;
    if (req.softZone?.protect[from]) softRgba[to + 1] = 255;
    else if (req.softZone?.paste?.[from]) softRgba[to + 2] = 255;
  }
  const wire = JSON.parse(JSON.stringify({
    version: GENERAL_IMAGE_PROTOCOL, taskId: `dry-run-${scenario.name}`, intentEpoch: 0, prompt: req.prompt,
    source: { id: 'source', role: 'source', name: 'Photo', ...encodeGeneralImagePixels(W, H, scene.source)! },
    mask: { id: 'mask', role: 'mask', name: 'Mask', ...encodeGeneralImagePixels(W, H, maskRgba)! },
    cropOnly: true, quality: 'low', patchKind: req.patchKind, maskOrigin: 'engine',
    ...(req.softZone ? { softZone: encodeGeneralImagePixels(W, H, softRgba)! } : {}),
    maxCostMicros: GEMINI_IMAGE_MIN_RESERVATION_MICROS, imageService,
  })) as unknown;
  const request = parseGeneralImageServiceRequest(wire);
  if (!request) throw new Error('The dispatched paid request does not parse on the worker side.');
  return { request, zone, maskRgba, softRgba, briefDetail: detail };
}

function zoomAboutCentre(rgba: Uint8Array, width: number, height: number, scale: number): Uint8Array {
  const out = new Uint8Array(rgba.length);
  const cx = (width - 1) / 2, cy = (height - 1) / 2;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx = Math.max(0, Math.min(width - 1, Math.round(cx + (x - cx) / scale)));
    const sy = Math.max(0, Math.min(height - 1, Math.round(cy + (y - cy) / scale)));
    out.set(rgba.subarray((sy * width + sx) * 4, (sy * width + sx) * 4 + 4), (y * width + x) * 4);
  }
  return out;
}

/** The scripted reply: the clean truth on the planned carrier, departed from as the scenario says, JPEG as Gemini returns. */
function renderReply(shape: ReplyShape, truth: Uint8Array, focus: GeminiFocusWindow): Buffer {
  const { carrierWidth: cw, carrierHeight: ch } = focus.mapping;
  let carrier = prepareGeminiFullFrame(cropGeminiFocusWindow(truth, focus), focus.mapping);
  if (shape === 'dark-lift') {
    for (let i = 0; i < carrier.length; i += 4) {
      const lift = 8 * Math.max(0, Math.min(1, (120 - carrier[i]!) / 60));
      for (let c = 0; c < 3; c++) carrier[i + c] = Math.min(255, Math.round(carrier[i + c]! + lift));
    }
  } else if (shape === 'reframed') {
    carrier = zoomAboutCentre(carrier, cw, ch, 1.12);
  }
  return Buffer.from(jpeg.encode({ width: cw, height: ch, data: carrier }, 90).data);
}

const luma = (rgba: Uint8Array, i: number) => rgba[i * 4]!;

/** Result metrics against the clean truth, on the full frame. */
function measureResult(result: Uint8Array, scene: Scene, zoneMask: Uint8Array, cable: boolean) {
  let outsideChanged = 0;
  for (let i = 0; i < W * H; i++) {
    if (zoneMask[i * 4 + 3]) continue;
    const p = i * 4;
    if (result[p] !== scene.source[p] || result[p + 1] !== scene.source[p + 1] || result[p + 2] !== scene.source[p + 2] || result[p + 3] !== scene.source[p + 3]) outsideChanged++;
  }
  let coreSum = 0, coreN = 0;
  for (let i = 0; i < W * H; i++) if (scene.core[i]) { coreSum += Math.abs(luma(result, i) - luma(scene.truth, i)); coreN++; }
  const metrics: Record<string, number> = { outsideZoneChanged: outsideChanged, coreError: round2(coreSum / Math.max(1, coreN)) };
  let shadowPixels = 0, shadowLeft = 0;
  for (let i = 0; i < W * H; i++) {
    if (scene.core[i] || luma(scene.truth, i) - luma(scene.source, i) <= 8) continue;
    shadowPixels++;
    if (luma(scene.truth, i) - luma(result, i) > 8) shadowLeft++;
  }
  if (shadowPixels) metrics.shadowLeft = round2(shadowLeft / shadowPixels);
  if (!cable) return metrics;
  let ringSum = 0, ringN = 0, darkSum = 0, darkN = 0;
  const hp = (img: Uint8Array, x: number, y: number) => {
    let s = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += luma(img, (y + dy) * W + x + dx);
    return luma(img, y * W + x) - s / 9;
  };
  let hpOut = 0, hpTruth = 0, hpN = 0;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x, d = cableDistance(x, y);
    if (d > RIM.from && d <= RIM.to) { ringSum += Math.abs(luma(result, i) - luma(scene.truth, i)); ringN++; }
    if (!scene.core[i]) continue;
    if (darkness(x, y) >= 1) { darkSum += luma(result, i) - luma(scene.truth, i); darkN++; }
    if (d <= CABLE.radius - 2) { hpOut += hp(result, x, y) ** 2; hpTruth += hp(scene.truth, x, y) ** 2; hpN++; }
  }
  metrics.outlineRing = round2(ringSum / Math.max(1, ringN));
  metrics.darkDrift = round2(darkSum / Math.max(1, darkN));
  metrics.stippleRatio = round2(Math.sqrt(hpOut / Math.max(1, hpN)) / Math.max(0.5, Math.sqrt(hpTruth / Math.max(1, hpN))));
  return metrics;
}
const round2 = (value: number) => Math.round(value * 100) / 100;

type WirePart = { type: string; text?: string; mime_type?: string; data?: string; annotations?: readonly { reference_type?: string }[] };

/** `wrapService` lets the cassette bank file the call with the real archive writer (withPaidResponseArchive). */
export async function runPaidPipelineDryRunScenario(
  scenario: DryRunScenario,
  options: Readonly<{ wrapService?: (service: GeneralImageImageService) => GeneralImageImageService }> = {},
): Promise<DryRunScenarioResult> {
  const scene = scenario.scene === 'cable' ? cableScene() : scenario.scene === 'long-shadow' ? longShadowScene() : twoMarkScene();
  const issues: string[] = [];
  const posts: string[] = [];
  const urls: string[] = [];
  let reply = null as Buffer | null;
  const hard = scenario.transport === 'hard-mask';
  const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(url));
    if (init?.method !== 'POST') return new Response(JSON.stringify({ models: [{ name: `models/${MODEL}` }] }), { status: 200 });
    posts.push(String(init.body));
    if (!reply) return new Response('{}', { status: 500 });
    return new Response(JSON.stringify({
      status: 'completed', model: MODEL,
      usage: { total_input_tokens: 1200, total_output_tokens: 1290, total_thought_tokens: 0 },
      steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: hard ? 'image/png' : 'image/jpeg', data: reply.toString('base64') }] }],
    }), { status: 200 });
  }) as typeof fetch;
  const adapter = createGeminiFullFrameImageService({ apiKey: 'local-dry-run-key', maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS, fetcher, imageSize: 'auto', focusWindow: 'auto',
    // The envelope scenarios walk the JPEG carrier, mask gate and mask-free brief; the hard-mask scenario leaves the
    // service on its default, which sends an isolated removal as the tagged hard mask.
    ...(hard ? {} : { regionalMask: 'envelope' as const }) });
  const imageService = await adapter.status(new AbortController().signal);
  const service = options.wrapService ? options.wrapService(adapter as unknown as GeneralImageImageService) : adapter as unknown as GeneralImageImageService;
  const { request, maskRgba, softRgba } = await buildRequest(scenario, scene, imageService);

  // The carrier the service will plan (same inputs); checked below against the source image it really sent.
  const avoid = geminiPlaneComponentBoxes(softRgba, W, H, 1, GEMINI_AVOID_BISECT_MIN_PIXELS);
  const plan = selectGeminiFullFramePlan(W, H, maskRgba, request.prompt, '1K', 'auto', MODEL, scene.source, true, request.patchKind, avoid);
  if (!plan?.focus) return { name: scenario.name, issues: ['the synthetic crop has no regional focus plan'], outcome: 'refused', refusal: null, posts: 0, sentImages: 0, targetMentions: null, instruction: null, metrics: {}, wire: { post: null, reply: null } };
  const focus = plan.focus;
  // The hard mask sends the planned crop grown to the model's minimum, at its own size; the reply is a PNG on that grid.
  const hardWindow = hard ? planGeminiHardMaskWindow(focus, scene.source) : null;
  if (hard && !hardWindow) issues.push('the scene has no hard-mask window');
  reply = hardWindow
    ? Buffer.from(encodeRgba8Png({ width: hardWindow.width, height: hardWindow.height, data: cropGeminiFocusWindow(scene.truth, hardWindow) }))
    : renderReply(scenario.reply, scene.truth, focus);

  let resultPixels = null as Uint8Array | null;
  let refusal = null as string | null;
  let receipt = null as { measurements?: Readonly<Record<string, number>>; costStatus?: string; chargedMicros?: number } | null;
  try {
    const result = await service.imageEdit(request, new AbortController().signal);
    receipt = result as typeof receipt;
    resultPixels = decodeGeneralImagePixels(result.pixels);
  } catch (error) {
    refusal = error instanceof Error ? error.message || error.name : String(error);
  }
  const outcome = resultPixels ? 'accepted' : 'refused';

  // Network: only the stub answered; nothing may have gone anywhere else.
  if (posts.length !== 1) issues.push(`expected exactly 1 POST to the stubbed provider, saw ${posts.length}`);
  if (!urls.every(url => PROVIDER_HOST.test(url))) issues.push('the service fetched a URL outside the provider host');

  // The serialized POST: prompt text, image parts, mask bytes and geometry.
  let sentImages = 0, targetMentions = null as number | null, sentInstruction = null as string | null;
  const body = posts[0] ? JSON.parse(posts[0]) as { input: WirePart[]; response_format?: { image_size?: string } } : null;
  let sentMask = null as Uint8Array | null;
  if (body && hardWindow) {
    // The tagged pair: the base is the grown crop itself, lossless; the mask is binary on the same grid.
    const images = body.input.filter(part => part.type === 'image');
    sentImages = images.length;
    sentInstruction = body.input.find(part => part.type === 'text')?.text ?? null;
    if (images.map(part => part.annotations?.[0]?.reference_type).join() !== 'base_image,mask') issues.push('the hard-mask POST is not a tagged base image and mask');
    if ((body as { response_format?: { mime_type?: string } }).response_format?.mime_type !== 'image/png') issues.push('the hard-mask POST does not ask for a PNG reply');
    const base = await decodeRgba8Png(Buffer.from(images[0]?.data ?? '', 'base64')).catch(() => null);
    const expected = cropGeminiFocusWindow(scene.source, hardWindow);
    if (!base || base.width !== hardWindow.width || base.height !== hardWindow.height || !base.data.every((value, i) => value === expected[i])) issues.push('the sent base is not the planned hard-mask crop, byte for byte');
    const mask = await decodeRgba8Png(Buffer.from(images[1]?.data ?? '', 'base64')).catch(() => null);
    if (!mask || mask.width !== hardWindow.width || mask.height !== hardWindow.height) issues.push('the sent mask is not on the base grid');
    else if (!mask.data.every((value, i) => i % 4 === 3 ? value === 255 : value === 0 || value === 255)) issues.push('the sent mask is not binary');
    else sentMask = mask.data;
  } else if (body) {
    const images = body.input.filter(part => part.type === 'image');
    sentImages = images.length;
    const instruction = body.input.find(part => part.type === 'text' && /Edit Image 1 in place/u.test(part.text ?? ''))?.text ?? '';
    sentInstruction = instruction || null;
    if (!instruction) issues.push('the POST carries no edit instruction');
    const { carrierWidth: cw, carrierHeight: ch } = focus.mapping;
    // The source the service sent must be the planned carrier (so the reply and the geometry checks read the same frame).
    const sentSource = images[0]?.data ? jpeg.decode(Buffer.from(images[0].data, 'base64'), { useTArray: true }) : null;
    if (!sentSource || sentSource.width !== cw || sentSource.height !== ch) issues.push('the sent source image is not the planned carrier');
    else {
      const expected = prepareGeminiFullFrame(cropGeminiFocusWindow(scene.source, focus), focus.mapping);
      let diff = 0;
      for (let i = 0; i < expected.length; i += 4) diff += Math.abs(expected[i]! - sentSource.data[i]!);
      if (diff / (cw * ch) > 3) issues.push(`the sent source image departs from the planned carrier (mean ${round2(diff / (cw * ch))} levels)`);
    }
    // The gate's mask: the zone the request carries, on the carrier grid (the nearest-neighbour guide the service builds).
    const guide = prepareGeminiFullFrameMask(cropGeminiFocusWindow(maskRgba, focus), focus.mapping);
    const gateNeedsMask = geminiRegionalMaskImageNeeded(request.patchKind, guide, cw, ch, 0);
    if (images.length > 2) issues.push(`the POST carries ${images.length} images; a regional removal sends at most source and mask`);
    if (images.length === 2) {
      const sent = await decodeRgba8Png(Buffer.from(images[1]!.data ?? '', 'base64')).catch(() => null);
      if (!sent || sent.width !== cw || sent.height !== ch) issues.push('the sent mask image is not on the carrier grid');
      else {
        let mismatched = 0;
        for (let i = 0; i < guide.length; i += 4) if ((guide[i]! > 0) !== (sent.data[i]! > 0)) mismatched++;
        if (mismatched > 0) issues.push(`the sent mask image differs from the zone geometry on ${mismatched} carrier pixels`);
        // A mask image is only sent when its own geometry needs it: a blob the brief can name travels mask-free.
        if (!geminiRegionalMaskImageNeeded(request.patchKind, sent.data, cw, ch, 0)) issues.push('a mask image was sent although its own geometry admits the mask-free brief (the gate read a different mask)');
      }
      if (!/Image 2/u.test(instruction)) issues.push('a mask image was sent but the instruction does not refer to it');
    } else {
      if (gateNeedsMask) issues.push('the mask image was dropped although the zone that would be sent needs it');
      if (/Image 2|\bmask\b|\bmarked\b/u.test(instruction)) issues.push('the mask-free instruction still refers to a mask');
    }
    if (scenario.maskImage !== (images.length === 2)) issues.push(`expected the mask image ${scenario.maskImage ? 'on' : 'off'} the wire, it was ${images.length === 2 ? 'on' : 'off'}`);
    if (scene.targetNoun) {
      targetMentions = (instruction.match(new RegExp(`\\b${scene.targetNoun}\\b`, 'giu')) ?? []).length;
      if (targetMentions !== 1) issues.push(`the instruction names the target "${scene.targetNoun}" ${targetMentions} times (expected exactly once)`);
    }
  }

  let metrics: Record<string, number> = {};
  if (outcome !== scenario.expect) issues.push(`expected the reply ${scenario.expect}, it was ${outcome}${refusal ? ` (${refusal})` : ''}`);
  if (resultPixels) {
    metrics = measureResult(resultPixels, scene, maskRgba, scenario.scene === 'cable');
    const limits = PAID_PIPELINE_DRY_RUN_LIMITS;
    if (metrics.outsideZoneChanged! > 0) issues.push(`${metrics.outsideZoneChanged} pixels outside the zone changed`);
    if (metrics.coreError! > limits.coreError) issues.push(`the target was not removed (core error ${metrics.coreError} > ${limits.coreError})`);
    if (metrics.outlineRing !== undefined && metrics.outlineRing > limits.outlineRing) issues.push(`a ring remains on the target's outline (${metrics.outlineRing} > ${limits.outlineRing} levels)`);
    if (metrics.stippleRatio !== undefined && metrics.stippleRatio > limits.stippleRatio) issues.push(`stipple over the written core (high-pass ${metrics.stippleRatio}x the truth's > ${limits.stippleRatio})`);
    if (metrics.shadowLeft !== undefined && metrics.shadowLeft > limits.shadowLeft) issues.push(`the zone cut the target's cast shadow: ${Math.round(metrics.shadowLeft * 100)}% of it is left (> ${Math.round(limits.shadowLeft * 100)}%)`);
    if (metrics.darkDrift !== undefined && Math.abs(metrics.darkDrift) > limits.darkDrift) issues.push(`the written core drifted in the dark area (${metrics.darkDrift} levels, limit ${limits.darkDrift})`);
    if (hardWindow && sentMask) {
      // The composite writes only where the sent mask, grown by its own boundary margin, allowed the model to edit.
      const margin = geminiHardMaskMarginPx(hardWindow.width, hardWindow.height);
      const editable = new Uint8Array(hardWindow.width * hardWindow.height);
      for (let i = 0; i < editable.length; i++) editable[i] = sentMask[i * 4]! ? 1 : 0;
      const allowed = dilateSquare(editable, hardWindow.width, hardWindow.height, margin);
      let outsideMask = 0, written = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const p = (y * W + x) * 4;
        if (resultPixels[p] === scene.source[p] && resultPixels[p + 1] === scene.source[p + 1] && resultPixels[p + 2] === scene.source[p + 2]) continue;
        written++;
        const wx = x - hardWindow.x, wy = y - hardWindow.y;
        if (wx < 0 || wy < 0 || wx >= hardWindow.width || wy >= hardWindow.height || !allowed[wy * hardWindow.width + wx]) outsideMask++;
      }
      metrics = { ...metrics, writtenPixels: written, outsideSentMask: outsideMask };
      if (written === 0) issues.push('the hard-mask reply wrote nothing');
      if (outsideMask > 0) issues.push(`${outsideMask} pixels changed outside the sent mask and its margin`);
    }
  }
  if (hard) {
    // The receipt: the default revision names the removal hard mask, the call is measured as one, and spend settles from usage.
    if (!imageService.executionRevision.endsWith(GEMINI_HARD_MASK_AUTO_REVISION_SUFFIX)) issues.push(`the default service revision ${imageService.executionRevision} does not name the removal hard mask`);
    if (receipt?.measurements?.regionalHardMask !== 1) issues.push('the receipt does not record a hard-mask call');
    if (receipt?.costStatus !== 'actual' || !(receipt.chargedMicros! > 0)) issues.push(`the receipt does not settle spend from usage (${String(receipt?.costStatus)}, ${String(receipt?.chargedMicros)})`);
  }
  return { name: scenario.name, issues, outcome, refusal, posts: posts.length, sentImages, ...(hard ? { transport: 'hard-mask' as const } : {}), targetMentions, instruction: sentInstruction, metrics,
    wire: { post: posts[0] === undefined ? null : sha(posts[0]), reply: reply ? sha(reply) : null } };
}
const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex').slice(0, 16);

/**
 * CI run 48358445437 refused cable-dark-lift once (alignment-outside-mask, textured residual 19.78) while the same process
 * accepted it on the next run, and no Mac run reproduces it: the chain reads no clock, random, file or env on this path.
 * An outcome that departs from the scenario's expectation is therefore run once more, for the record only: the issue stays,
 * and it says whether the rerun agreed and whether the POST and reply bytes were identical, which places the next
 * occurrence before the wire (brief, zone, encoding) or after it (decode, registration, composition).
 */
function rerunNote(first: DryRunScenarioResult, again: DryRunScenarioResult): string {
  const same = (a: string | null, b: string | null) => a === b ? 'identical' : `differs (${String(a)} vs ${String(b)})`;
  return `rerun in the same process was ${again.outcome}${again.refusal ? ` (${again.refusal})` : ''}; POST body ${same(first.wire.post, again.wire.post)}; reply ${same(first.wire.reply, again.wire.reply)}`;
}

export interface PaidPipelineDryRunReport {
  readonly scenarios: readonly DryRunScenarioResult[];
  readonly issues: readonly string[];
  /** Calls that reached the process-wide fetch for the provider host while the dry run ran (must stay 0). */
  readonly networkCalls: number;
}

/** Runs every scenario; `globalThis.fetch` is watched for the provider host so a stub bypass shows as a network call. */
export async function runPaidPipelineDryRun(scenarios: readonly DryRunScenario[] = PAID_PIPELINE_DRY_RUN_SCENARIOS): Promise<PaidPipelineDryRunReport> {
  const original = globalThis.fetch;
  let networkCalls = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (PROVIDER_HOST.test(url)) { networkCalls++; throw new Error('The paid dry run must not reach the provider.'); }
    return original(input, init);
  }) as typeof fetch;
  const results: DryRunScenarioResult[] = [];
  try {
    for (const scenario of scenarios) {
      const result = await runPaidPipelineDryRunScenario(scenario);
      if (result.outcome !== scenario.expect) {
        // Record-only: a rerun that throws must not lose the first run's issue, digests or the earlier results.
        let note: string;
        try { note = rerunNote(result, await runPaidPipelineDryRunScenario(scenario)); }
        catch (error) { note = `rerun threw: ${error instanceof Error ? error.message || error.name : String(error)}`; }
        results.push({ ...result, issues: [...result.issues, note] });
      } else results.push(result);
    }
  } finally {
    globalThis.fetch = original;
  }
  const issues = results.flatMap(result => result.issues.map(issue => `${result.name}: ${issue}`));
  if (networkCalls > 0) issues.push(`${networkCalls} call(s) reached the real provider host`);
  return { scenarios: results, issues, networkCalls };
}

