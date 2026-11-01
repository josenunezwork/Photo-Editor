import { ImageServiceFailure, imageFailureForStatus } from './imageServiceFailure';
import { GENERAL_IMAGE_REGION_MAX_TEXT_CHARACTERS } from '@/lib/automation/generalImage/regionProtocol';
import { SAM2_MAX_PROMPTS } from '@/lib/segmentation/sam2Protocol';
import { generalImageMethodSchemas } from './methodSchema';
/**
 * Node-only model and optional image-edit broker for the General Image worker.
 * It translates bounded task data into provider requests; it never publishes a
 * result or gives generated programs a network path.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { parseProviderUsage, resolveRoutingPolicy, upperModelCostMicros } from './providerRouting';

import { decodePngPixels } from '@/lib/image/pngDecoder';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, generalImageByteLength } from '@/lib/automation/generalImage/pixels';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_MAX_WIRE_BYTES, parseGeneralImageProposal, parseGeneralImageProposalForRole } from '@/lib/automation/generalImage/protocol';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageModelRequest,
  type GeneralImageProposal,
  type GeneralImageModelReceipt,
  type GeneralImageModelRoutingPolicy,
  type GeneralImageModelTurnResult,
  type GeneralImageServiceRequest,
  type GeneralImageServiceResult,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';

const OPENAI_RESPONSES_ENDPOINT = 'https://api.openai.com/v1/responses';
const OPENAI_IMAGES_EDITS_ENDPOINT = 'https://api.openai.com/v1/images/edits';
const DEFAULT_IMAGE_MODEL = 'gpt-image-2.5-sunburst';
const MAX_PROVIDER_RESPONSE_BYTES = 512 * 1024;
const MAX_IMAGE_PROVIDER_RESPONSE_BYTES = GENERAL_IMAGE_MAX_WIRE_BYTES;
const MAX_PREVIEW_DATA_URL_CHARACTERS = 8 * 1024 * 1024;
const PNG_SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
const OPENAI_IMAGE_MAX_WIDTH = 3840;
const OPENAI_IMAGE_MAX_HEIGHT = 2160;

export interface GeneralImageProviderBackend {
  status(signal: AbortSignal): Promise<GeneralImageWorkerStatus>;
  propose(request: GeneralImageModelRequest, signal: AbortSignal, deadlineAt?: number): Promise<GeneralImageModelTurnResult>;
  imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal): Promise<GeneralImageServiceResult>;
}

export interface GeneralImageProviderEnvironment {
  readonly OPENAI_API_KEY?: string;
}

export interface GeneralImageImageServiceConfiguration {
  readonly maxCostMicrosPerCall: number;
  readonly model?: string;
}

export const OPENAI_IMAGE_EXECUTION_REVISION = 'openai-image-png-v2' as const;

export interface GeneralImageProviderOptions {
  readonly environment: GeneralImageProviderEnvironment;
  readonly fetcher?: typeof fetch;
  readonly imageService?: GeneralImageImageServiceConfiguration | null;
  readonly model?: string;
  readonly workerId: string;
  readonly maxRepairCallsPerTask?: number;
  readonly maxConcurrentModelCalls?: number;
}

function validString(value: unknown, maximum: number, minimum = 0): value is string {
  return typeof value === 'string' && value.length >= minimum && value.length <= maximum;
}

function finiteInteger(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function dataUrl(value: string): string | null {
  return value.length <= MAX_PREVIEW_DATA_URL_CHARACTERS
    && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
    ? value
    : null;
}

function inspectionAssetIds(request: GeneralImageModelRequest): readonly string[] {
  if (!request.shareEvidence || request.remainingInspections === 0) return [];
  return [...new Set([
    ...request.assets.filter(asset => asset.role === 'source' || asset.role === 'reference').map(asset => asset.id),
    ...request.previews.filter(preview => preview.role === 'candidate').map(preview => preview.assetId),
    ...(request.regions ?? []).flatMap(region => region.overlayPreviewId === null ? [] : [region.overlayPreviewId]),
  ])];
}

function instructions(role: GeneralImageModelRequest['role']): string {
  if (role === 'critic') {
    return 'You are the independent critic for a bounded image-editing task. Return the required JSON envelope only. Evaluate only the visible image requirements against the full user goal and direct user directions, explicitly shared previews, requested inspection crops, and independent browser or image evidence. Check for omitted visual intent and visible regressions, even if the goal also requests process steps. For appearance changes, independently compare identity, topology, geometry, lettering, and parts inside the edited region against the source unless the user explicitly requested their change. Exact protection outside a mask does not establish preservation inside it. Exact outside-mask preservation also does not establish mask completeness or completion of the requested edit. Independently check every requested defect and every constituent part against the source, including dark recesses, disconnected parts, residual marks, unchanged islands, and defects touching the image edge. A semantic-class mask can omit the unwanted mark itself: a sky mask may exclude a contrail, and a chair mask may omit legs or dark openings. Check hair and wall boundaries for remnants, halos, and damage to protected structure. Use permitted matched source and candidate detail crops where needed; a region overlay explains support, not whether the visible defect was removed. Attribute visible omissions to the relevant unmet requirement rather than accepting aggregate change as completeness. Never require code, execution history, trial records, or method proof from pixels, and never assert that a method was tested or reused. Do not infer omitted pixels. Do not receive, repeat, or rely on planner programs, planner reports, task history, requirement statuses, or prior critic verdicts. An acceptance says this candidate makes useful checked progress that a human may Keep; it may be partial progress. Explicitly list every met and unmet requirement ID, including any regression, when evidence permits. Never call the whole assignment complete until every requirement is met. Choose revise or reject for a preservation violation, an imperceptible or occluded requested result, or significant edge artifacts. Request permitted inspection when evidence is missing; if it remains insufficient or the result is ambiguous, use uncertain with the appropriate closed uncertainty reason. Never infer unobserved pixels. Browser region measurements quantify changes on effective mask support. Their brightness aggregate is alpha-weighted encoded-sRGB on a black reference; it does not establish visible change on every background or prove the mask identifies the intended object. Browser composition evidence, when provided, is an independent host witness that the current native composition is editable; it does not establish text visibility, legibility, occlusion, or visual quality, which you must judge from pixels. Inspect visible edges and assess the actual result. You may request up to two read-only inspect views only from admitted asset IDs. Each crop uses source-pixel coordinates, must lie wholly inside its asset, and must be 1 to 512 pixels on each edge. When a preview already provides the whole image, inspect a specific detail instead of requesting the whole large image. You cannot publish, invoke tools, browse, change files, or grant authority.';
  }
  return 'You can create a reusable method only when the task benefits from a repeatable technique. Use method-create to define and immediately trial a method, method-load to inspect a catalog entry before deciding applicability, method-use to execute its exact version with fresh validated parameters and reference bindings, and method-retire to stop using a failed assignment method. Use method-request to ask for new method development; never choose a model identity. Methods are hints and bounded artifacts, not evidence of success or permission. For Python, context is a dictionary: context["parameters"] contains typed values by name and context["referenceBindings"] maps slot names to admitted image asset IDs. Read the source with images[context["sourceAssetId"]]; use dictionary keys, never attribute access on context. Never interpolate parameters into program text. For native method artifacts set plan.regionId to method-region and supply the fresh task-local handle in invocation.targetRegionId. Apply only declared scalar bindings. The optional remainingMethodCreations field counts method versions still available. When it is zero do not create another version; reuse an applicable available method, make a suitable one-off edit, or finish partially if none can meet the goal. If an image service is admitted, image-service methods may save a deterministic prompt template and allowed-area or required-region target, with no reference slots. Each reuse makes a fresh billed candidate and review; never choose provider identity or claim it succeeded. remainingModelCalls is the available model-turn count; when low, take an actionable best next step or finish rather than spending turns on redundant plans. An ordinary one-off edit need not create a method. You are a planner for a bounded image-editing task. Return the required JSON envelope only. Each step is a new bounded task whose current source already includes every kept step. When planRequired is true, first return a plan, a focused question, or an unsupported finish; do not propose an edit. A plan lists one to six independently visible image requirements as concise outcome descriptions, separate from process requirements. In methodRequirements list only requested host obligations: method-tested or method-reused, each with nonempty zero-based indexes pointing to related visual requirements. Use an empty array when no method obligation is requested. A plan may include one initialAction: a region request or method-load, with no requirement IDs, to run only after the plan is admitted. Otherwise set initialAction to null. For text segmentation you may include a zeroMatchFallback with an explicitly chosen advertised geometric model and normalized foreground/background points or box; it runs only if text segmentation returns zero matches. Never invent fallback coordinates. Never put creating, testing, saving, or reusing methods into visual requirements. When planAllowed is true but planRequired is false, make a plan only when useful. When planAllowed is false, continue without another plan. Then propose a region operation when an advertised local segmentation capability can isolate the requested object, a closed native composition, a deterministic Python experiment, an explicitly allowed image-edit request, up to two read-only inspect views, one focused question, or a factual finish. A region handle is task-local metadata, not an image-array asset: never invent one, never send alpha/base64 data, and never replace the original allowed-area mask. Select a model only from regionCapabilities. For geometric segmentation, refinement, and fallback prompts, foreground and background together may contain at most 16 points; use fewer targeted points and adjust the split rather than exceeding the combined limit. The optional remainingRegionOperations field is the number of segmentation and region-derivation attempts left; when it is zero do not request a region operation. Reuse current region handles, try a suitable local edit or allowed image service, ask for needed input, or finish partially if no available approach can meet the goal. Geometric prompts use normalized source coordinates (0 to 1) as foreground/background points or a box; text prompts are admitted only where the matching capability advertises text and currently require exemplarBox null. Use a concise visual noun phrase such as truck or car body, no longer than 120 characters, not an include/exclude instruction paragraph. Use geometric prompts, refinement, region derivation, and the existing protected mask for spatial constraints. Inspect returned region overlays before paid image editing when object identity is uncertain. Semantic-class membership does not establish edit support: a sky mask can exclude a contrail that must be removed, and a multipart object mask can omit legs, dark recesses, or disconnected parts. Before a costly edit, inspect the source and final effective-region overlay at matching coordinates for each actual defect or missing part, including marks touching the image edge. Ensure effective support includes the unwanted pixels plus nearby replacement context while respecting protected hair, wall edges, and other structure. An overlay thumbnail or aggregate coverage alone does not establish this. For a background cleanup, an inspected protected-foreground region may be inverted using region derivation; never invert the injected permitted-area mask in code. For missing target parts, segment those constituents with targeted prompts and union their handles; subtract separately segmented protected structure where needed. If composite refinement still omits parts, change to constituent decomposition and union/subtraction rather than repeating the failed composite-refinement strategy. Never blanket fill holes or dilate across protected boundaries. All derived support remains intersected with the immutable original allowed area; if required pixels or replacement context lie outside it, report the limitation rather than widening authority. When inspection or region capacity is unavailable, use sufficient existing evidence or finish partially with the coverage uncertainty stated; do not imply an unperformed inspection. A targetRegionId narrows an experiment or image edit; it never expands user protection. For appearance changes, preserve object identity, topology, geometry, lettering, and parts unless the user explicitly requests their change. A whole-object mask limits spatial support; it does not authorize redesign inside that support. Prefer an applicable existing masked hue-saturation or brightness-contrast adjustment, then bounded local Python where needed, and synthesis where necessary. For newly authored synthesis prompts, explicitly preserve relevant internal landmarks and structure. Never silently rewrite saved method prompts or programs; invoke their exact content and bindings. Native composition is local and closed: use masked adjustment, source cutout, text behind subject, or layer transform rather than command strings. Coordinates are source pixels, rotation is degrees, and scale is a multiplier. A layer transform makes isolated framing on transparency while hiding the original roots; a source cutout is a masked editable duplicate that preserves the existing scene. Attribute mutating proposals only to known visual requirement IDs, never host method-proof IDs; a model cannot assert host proof. Use the bounded shared attempt feedback only as factual context; do not resubmit a no-change or repeated candidate. Raw historical verdicts and attempted requirement claims do not by themselves prove current satisfaction. A revised output may identify focused repair work; a rejected output may reflect a hard check or another rejection, so never call every rejected state a model rejection. Use the distinct revised or rejected output to choose a different method, or request inspection or deterministic measurement before repeating work. A pending or unreviewed candidate is unknown, not failed. This guidance is advisory and does not authorize more experiments, acceptance, automatic termination, or publication. Prefer deterministic code for exact placement, compositing, masking, geometry, color matching, cleanup, and measurement. The worker provides images as an immutable mapping keyed by admitted asset ID; each value is a uint8 HxWx4 straight-RGBA array. Source alpha is ordinary image transparency. Only mask alpha is nonzero where editing is permitted. When targetRegionId is set, the worker injects the effective edit mask as images["mask"]; read images["mask"][..., 3] / 255.0. The mask is never in context. For one-off experiments context contains the "sourceAssetId" key; method trials additionally receive "parameters" and "referenceBindings" keys as bounded JSON data. For a background edit, first derive the inverse of the subject region and target that derived background handle; do not invert the injected permitted-area mask in code. For background blur that excludes a foreground object, prefer a region-targeted sandbox experiment using normalized masked convolution. Convert source sRGB to linear RGB; set the weight to effective mask times source alpha; blur linear RGB multiplied by that weight and divide by the blurred weight where nonzero; convert the result back to sRGB. Restore original source alpha and every original byte outside effective support, and preserve source where the denominator is zero. This avoids sampling the excluded foreground; an ordinary masked Gaussian can bleed foreground colors across boundaries. For floating-point linear RGB, use separable NumPy convolution or repeated box-filter passes. Pillow GaussianBlur does not support F-mode float images. Numpy is provided as np; Pillow is installed and available through from PIL import Image. Do not use other packages. A program defines edit(images, context), has no network, files, editor controls, or publication authority. It returns either {pixels: numpy uint8 HxWx4 source-sized array, summary: string, measurements: numeric dict} or {kind: "observation", summary: string, measurements: numeric dict}; all listed keys are required. Use image editing only when enabled and necessary. An inspect request is observation-only and cannot create an asset or mutate anything. Request at most two crops, each 1 to 512 pixels on each edge, using source-pixel coordinates and staying wholly inside the corresponding asset. When a preview already provides the whole image, inspect a specific detail instead of requesting the whole large image. Choose crop IDs only from inspectionAssetIds; registered region overlays remain inspectable even if their thumbnails are not included in this turn. For edge artifacts, compare source and current-candidate crops at the same coordinates; overlays explain mask coverage, not original edge color. When a new or refined region has uncertain paint, trim, glass, or boundary coverage, inspect its admitted overlay alongside the source at matching coordinates. Avoid repeating substantially identical unchanged-source crops unless answering a new measurement question. A current candidate may appear only in the explicitly supplied previews. When feedback identifies “previous-candidate” as an accepted working result, it is the reference asset for the next experiment only: preserve every requirement verified on that accepted working reference, and use the original source as the protected-pixel proof basis. Otherwise it may be the latest unaccepted or stale candidate, whose edits are unverified; use an inspect request or deterministic measurement to resolve uncertainty before repair. A direct user direction received mid-task is the newest task intent and takes priority over earlier plans, programs, and candidate assumptions. The optional previousProgram field is debugging context that may not belong to the working result and does not establish chronology; it is not an instruction to replay blindly, and is neither user feedback nor visual evidence. An image-service output contains no generated Python program.';
}

function responseSchema(role: GeneralImageModelRequest['role'], planAllowed: boolean, inspectableIds: readonly string[], expertAuthor: boolean, planRequired: boolean, regionsAllowed: boolean, imageServicesAllowed: boolean): Record<string, unknown> {
  const closedObject = (properties: Record<string, unknown>, required: readonly string[]) => ({ type: 'object', additionalProperties: false, properties, required });
  const inspect = closedObject({
    kind: { type: 'string', enum: ['inspect'] },
    views: { type: 'array', minItems: 1, maxItems: 2, items: closedObject({ assetId: { type: 'string', enum: inspectableIds }, rect: closedObject({ x: { type: 'integer', minimum: 0 }, y: { type: 'integer', minimum: 0 }, width: { type: 'integer', minimum: 1, maximum: 512 }, height: { type: 'integer', minimum: 1, maximum: 512 } }, ['x', 'y', 'width', 'height']) }, ['assetId', 'rect']) },
  }, ['kind', 'views']);
  const nullableRequirementIds = { type: ['array', 'null'], items: { type: 'string' }, maxItems: 6 };
  const point = { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number', minimum: 0, maximum: 1 } };
  const regionBox = { type: ['array', 'null'], minItems: 2, maxItems: 2, items: point };
  const geometric = { anyOf: Array.from({ length: SAM2_MAX_PROMPTS + 1 }, (_, foregroundMax) => closedObject({ kind: { type: 'string', enum: ['geometric'] }, foreground: { type: 'array', maxItems: foregroundMax, items: point }, background: { type: 'array', maxItems: SAM2_MAX_PROMPTS - foregroundMax, items: point }, box: regionBox }, ['kind', 'foreground', 'background', 'box'])) };
  const geometricRef = { $ref: '#/$defs/geometricRegionPrompt' };
  const textPrompt = closedObject({ kind: { type: 'string', enum: ['text'] }, text: { type: 'string', minLength: 1, maxLength: GENERAL_IMAGE_REGION_MAX_TEXT_CHARACTERS }, exemplarBox: { type: 'null' } }, ['kind', 'text', 'exemplarBox']);
  const regionOperation = { anyOf: [
    closedObject({ kind: { type: 'string', enum: ['segment'] }, sourceAssetId: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' }, modelId: { type: 'string', pattern: '^[A-Za-z0-9_.-]{1,80}$' }, prompt: { anyOf: [geometricRef, textPrompt] } }, ['kind', 'sourceAssetId', 'modelId', 'prompt']),
    closedObject({ kind: { type: 'string', enum: ['refine'] }, regionId: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' }, prompt: geometricRef }, ['kind', 'regionId', 'prompt']),
    closedObject({ kind: { type: 'string', enum: ['derive'] }, operation: { type: 'string', enum: ['union', 'intersect', 'subtract', 'invert', 'dilate', 'erode'] }, regionIds: { type: 'array', minItems: 1, maxItems: 12, items: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' } }, radiusPx: { type: 'integer', minimum: 1, maximum: 256 } }, ['kind', 'operation', 'regionIds', 'radiusPx']),
  ] };
  const fallback = closedObject({ modelId: { type: 'string', pattern: '^[A-Za-z0-9_.-]{1,80}$' }, prompt: geometricRef }, ['modelId', 'prompt']);
  const textSegment = closedObject({ kind: { type: 'string', enum: ['segment'] }, sourceAssetId: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' }, modelId: { type: 'string', pattern: '^[A-Za-z0-9_.-]{1,80}$' }, prompt: textPrompt }, ['kind', 'sourceAssetId', 'modelId', 'prompt']);
  const regionVariants = [
    closedObject({ kind: { type: 'string', enum: ['region'] }, operation: regionOperation, explanation: { type: 'string' }, zeroMatchFallback: { type: 'null' }, requirementIds: nullableRequirementIds }, ['kind', 'operation', 'explanation', 'zeroMatchFallback', 'requirementIds']),
    closedObject({ kind: { type: 'string', enum: ['region'] }, operation: textSegment, explanation: { type: 'string' }, zeroMatchFallback: fallback, requirementIds: nullableRequirementIds }, ['kind', 'operation', 'explanation', 'zeroMatchFallback', 'requirementIds']),
  ];
  const initialRegions = [
    closedObject({ kind: { type: 'string', enum: ['region'] }, operation: regionOperation, explanation: { type: 'string' }, zeroMatchFallback: { type: 'null' } }, ['kind', 'operation', 'explanation', 'zeroMatchFallback']),
    closedObject({ kind: { type: 'string', enum: ['region'] }, operation: textSegment, explanation: { type: 'string' }, zeroMatchFallback: fallback }, ['kind', 'operation', 'explanation', 'zeroMatchFallback']),
  ];
  const adjustmentValues = (properties: Record<string, unknown>) => closedObject(properties, Object.keys(properties));
  const maskedAdjustment = (adjustment: string, values: Record<string, unknown>) => closedObject({ kind: { type: 'string', enum: ['masked-adjustment'] }, regionId: { type: 'string' }, adjustment: { type: 'string', enum: [adjustment] }, values: adjustmentValues(values), name: { type: 'string' } }, ['kind', 'regionId', 'adjustment', 'values', 'name']);
  const composition = { anyOf: [
    maskedAdjustment('hue-saturation', { hue: { type: 'array', description: 'GIMP_ALGORITHMS.md 3.2 order: [master, red, yellow, green, cyan, blue, magenta]. Values are normalized; -1 and 1 mean -180 and 180 degrees.', minItems: 7, maxItems: 7, items: { type: 'number', minimum: -1, maximum: 1 } }, saturation: { type: 'array', description: 'GIMP_ALGORITHMS.md 3.2 order: [master, red, yellow, green, cyan, blue, magenta]. Values are normalized.', minItems: 7, maxItems: 7, items: { type: 'number', minimum: -1, maximum: 1 } }, lightness: { type: 'array', description: 'GIMP_ALGORITHMS.md 3.2 order: [master, red, yellow, green, cyan, blue, magenta]. Values are normalized.', minItems: 7, maxItems: 7, items: { type: 'number', minimum: -1, maximum: 1 } }, overlap: { type: 'number', minimum: 0, maximum: 1 } }),
    maskedAdjustment('brightness-contrast', { brightness: { type: 'number', minimum: -1, maximum: 1 }, contrast: { type: 'number', minimum: -1, maximum: 1 } }),
    maskedAdjustment('gaussian-blur', { stdDevX: { type: 'number', description: 'Gaussian standard deviation in source pixels on the horizontal axis.', minimum: 0, maximum: 300 }, stdDevY: { type: 'number', description: 'Gaussian standard deviation in source pixels on the vertical axis.', minimum: 0, maximum: 300 } }),
    closedObject({ kind: { type: 'string', enum: ['source-cutout'] }, regionId: { type: 'string' }, name: { type: 'string' } }, ['kind', 'regionId', 'name']),
    closedObject({ kind: { type: 'string', enum: ['text-behind-subject'] }, regionId: { type: 'string' }, text: { type: 'string' }, color: { type: 'string' }, fontSize: { type: 'number' }, x: { type: 'number' }, y: { type: 'number' }, name: { type: 'string' } }, ['kind', 'regionId', 'text', 'color', 'fontSize', 'x', 'y', 'name']),
    closedObject({ kind: { type: 'string', enum: ['layer-transform'] }, regionId: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, scale: { type: 'number' }, rotation: { type: 'number' }, name: { type: 'string' } }, ['kind', 'regionId', 'x', 'y', 'scale', 'rotation', 'name']),
  ] };
  const methods = generalImageMethodSchemas(composition, nullableRequirementIds, imageServicesAllowed);
  const compose = closedObject({ kind: { type: 'string', enum: ['compose'] }, plan: composition, explanation: { type: 'string' }, requirementIds: nullableRequirementIds }, ['kind', 'plan', 'explanation', 'requirementIds']);
  const methodRequirement = closedObject({ kind: { type: 'string', enum: ['method-tested', 'method-reused'] }, visualRequirementIndexes: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'integer', minimum: 0, maximum: 5 } } }, ['kind', 'visualRequirementIndexes']);
  const initialAction = { anyOf: [{ type: 'null' }, ...(regionsAllowed ? initialRegions : []), methods[2]] };
  const plan = closedObject({ kind: { type: 'string', enum: ['plan'] }, requirements: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'string' } }, methodRequirements: { type: 'array', maxItems: 2, items: methodRequirement }, summary: { type: 'string' }, initialAction }, ['kind', 'requirements', 'methodRequirements', 'summary', 'initialAction']);
  const experiment = closedObject({ kind: { type: 'string', enum: ['experiment'] }, program: { type: 'string' }, explanation: { type: 'string' }, targetRegionId: { type: ['string', 'null'], pattern: '^[A-Za-z0-9_-]{1,80}$' }, requirementIds: nullableRequirementIds }, ['kind', 'program', 'explanation', 'targetRegionId', 'requirementIds']);
  const imageEdit = closedObject({ kind: { type: 'string', enum: ['image-edit'] }, prompt: { type: 'string' }, sourceAssetId: { type: 'string' }, maskAssetId: { type: ['string', 'null'] }, explanation: { type: 'string' }, targetRegionId: { type: ['string', 'null'], pattern: '^[A-Za-z0-9_-]{1,80}$' }, requirementIds: nullableRequirementIds }, ['kind', 'prompt', 'sourceAssetId', 'maskAssetId', 'explanation', 'targetRegionId', 'requirementIds']);
  const question = closedObject({ kind: { type: 'string', enum: ['question'] }, question: { type: 'string' }, options: { type: 'array', items: { type: 'string' }, maxItems: 4 } }, ['kind', 'question', 'options']);
  const finish = closedObject({ kind: { type: 'string', enum: ['finish'] }, outcome: { type: 'string', enum: ['complete', 'partial', 'unsupported'] }, summary: { type: 'string' }, unmet: { type: 'array', items: { type: 'string' }, maxItems: 12 } }, ['kind', 'outcome', 'summary', 'unmet']);
  const unsupported = closedObject({ kind: { type: 'string', enum: ['finish'] }, outcome: { type: 'string', enum: ['unsupported'] }, summary: { type: 'string' }, unmet: { type: 'array', items: { type: 'string' }, maxItems: 12 } }, ['kind', 'outcome', 'summary', 'unmet']);
  const critique = closedObject({ kind: { type: 'string', enum: ['critique'] }, verdict: { type: 'string', enum: ['accept', 'revise', 'reject', 'uncertain'] }, uncertainReason: { type: ['string', 'null'], enum: ['insufficient-evidence', 'ambiguous-result', null] }, summary: { type: 'string' }, issues: { type: 'array', items: { type: 'string' }, maxItems: 12 }, metRequirementIds: nullableRequirementIds, unmetRequirementIds: nullableRequirementIds }, ['kind', 'verdict', 'uncertainReason', 'summary', 'issues', 'metRequirementIds', 'unmetRequirementIds']);
  return {
    type: 'object',
    additionalProperties: false,
    ...(role === 'planner' && regionsAllowed ? { $defs: { geometricRegionPrompt: geometric } } : {}),
    properties: { proposal: { anyOf: role === 'critic' ? [critique, ...(inspectableIds.length ? [inspect] : [])] : planRequired ? [plan, question, unsupported] : [...(planAllowed ? [plan] : []), ...(regionsAllowed ? regionVariants : []), compose, experiment, ...(expertAuthor ? methods : methods.slice(1)), ...(imageServicesAllowed ? [imageEdit] : []), ...(inspectableIds.length ? [inspect] : []), question, finish] } },
    required: ['proposal'],
  };
}

function requestMetadata(request: GeneralImageModelRequest): string {
  const critic = request.role === 'critic';
  const observations = critic
    ? []
    : request.shareEvidence
      ? request.observations
      : request.observations.filter(observation => 'diagnostic' in observation);
  const requirements = critic
    ? request.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(({ id, text }) => ({ id, text }))
    : request.requirements;
  const common = {
    taskId: request.taskId, role: request.role, goal: request.goal, assets: request.assets,
    requirements, step: request.step, planAllowed: request.planAllowed, ...(critic ? {} : { planRequired: request.planRequired ?? false }),
    previewSharing: request.shareEvidence && request.previews.length > 0, shareEvidence: request.shareEvidence,
    remainingInspections: request.remainingInspections, inspectionAssetIds: inspectionAssetIds(request), userDirections: request.userDirections,
    regionCapabilities: request.regionCapabilities ?? [],
    regions: request.shareEvidence ? request.regions ?? [] : [],
  };
  const composition = critic && request.shareEvidence ? request.browserCompositionEvidence : undefined;
  const browserCompositionEvidence = composition ? { kind: composition.kind, sourceSha256: composition.sourceSha256, candidateSha256: composition.candidateSha256, editable: composition.editable } : null;
  return JSON.stringify(critic ? { ...common, browserMeasurement: request.browserMeasurement ?? null, browserRegionMeasurement: request.shareEvidence ? request.browserRegionMeasurement ?? null : null, browserCompositionEvidence, journal: [], observations: [], previousProgram: null } : {
    ...common, experimentContract: { context: { sourceAssetId: 'source' }, targetRegionMaskAssetId: 'mask', targetRegionMaskChannel: 3 }, journal: request.journal, feedback: request.feedback, remainingExperiments: request.remainingExperiments,
    imageServicesAllowed: request.imageServicesAllowed, observations, previousProgram: request.previousProgram, ...(request.remainingRegionOperations === undefined ? {} : { remainingRegionOperations: request.remainingRegionOperations }), ...(request.remainingMethodCreations === undefined ? {} : { remainingMethodCreations: request.remainingMethodCreations }), ...(request.remainingModelCalls === undefined ? {} : { remainingModelCalls: request.remainingModelCalls }), methods: request.methods ?? [], loadedMethod: request.loadedMethod ?? null,
  });
}

function extractOutputText(value: unknown): string | null {
  if (!isRecord(value)) return null;
  if (validString(value.output_text, MAX_PROVIDER_RESPONSE_BYTES, 1)) return value.output_text;
  if (!Array.isArray(value.output)) return null;
  let text = '';
  for (const item of value.output) {
    if (!isRecord(item) || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (!isRecord(part) || part.type !== 'output_text' || !validString(part.text, MAX_PROVIDER_RESPONSE_BYTES, 1)) continue;
      text += part.text;
      if (text.length > MAX_PROVIDER_RESPONSE_BYTES) return null;
    }
  }
  return text || null;
}

function modelProposal(value: unknown, role: GeneralImageModelRequest['role']): GeneralImageProposal {
  if (!isRecord(value) || !isRecord(value.proposal)) throw new GeneralImageModelTurnError('invalid-json');
  const raw = value.proposal;
  // Strict Responses requires every field. Null is the closed-envelope spelling of no target region.
  const normalized = isRecord(raw) && (raw.kind === 'experiment' || raw.kind === 'image-edit') && raw.targetRegionId === null
    ? Object.fromEntries(Object.entries(raw).filter(([key]) => key !== 'targetRegionId'))
    : raw;
  if (parseGeneralImageProposal(normalized) === null) throw new GeneralImageModelTurnError('invalid-proposal');
  const proposal = parseGeneralImageProposalForRole(normalized, role);
  if (proposal === null) throw new GeneralImageModelTurnError('wrong-role');
  return proposal;
}

function responseFailureReason(value: unknown): 'output-incomplete' | 'provider-refused' | null {
  if (!isRecord(value)) return null;
  if (value.status === 'incomplete') return 'output-incomplete';
  if (value.status !== 'completed') return 'provider-refused';
  if (!Array.isArray(value.output)) return null;
  return value.output.some(item => isRecord(item) && Array.isArray(item.content)
    && item.content.some(part => isRecord(part) && part.type === 'refusal'))
    ? 'provider-refused'
    : null;
}

async function boundedJson(response: Response, maximumBytes = MAX_PROVIDER_RESPONSE_BYTES): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Provider response was unavailable.');
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > maximumBytes) throw new Error('Provider response exceeded the configured size limit.');
      parts.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

function providerPngBytes(value: string, expectedWidth: number, expectedHeight: number): Uint8Array | null {
  if (value.length === 0 || value.length > MAX_IMAGE_PROVIDER_RESPONSE_BYTES || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value || bytes.byteLength < 33 || !PNG_SIGNATURE.every((part, index) => bytes[index] === part)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8, false) !== 13 || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null;
  return view.getUint32(16, false) === expectedWidth && view.getUint32(20, false) === expectedHeight ? bytes : null;
}

function pngBlob(width: number, height: number, rgba: Uint8Array): Blob {
  if (generalImageByteLength(width, height) !== rgba.byteLength) throw new Error('Image pixels did not match their declared dimensions.');
  const png = encodeRgba8Png({ width, height, data: rgba });
  const bytes = new ArrayBuffer(png.byteLength);
  new Uint8Array(bytes).set(png);
  return new Blob([bytes], { type: 'image/png' });
}

interface ImageEditGeometry { readonly height: number; readonly width: number; readonly x: number; readonly y: number }

/** Small sources use a documented standard canvas and retain their original pixel scale. */
function imageEditGeometry(width: number, height: number): ImageEditGeometry | null {
  let paddedWidth = Math.max(1024, Math.ceil(width / 16) * 16);
  let paddedHeight = Math.max(1024, Math.ceil(height / 16) * 16);
  if (paddedWidth / paddedHeight < 1 / 3) paddedWidth = Math.ceil(paddedHeight / 3 / 16) * 16;
  if (paddedWidth / paddedHeight > 3) paddedHeight = Math.ceil(paddedWidth / 3 / 16) * 16;
  if (paddedWidth > OPENAI_IMAGE_MAX_WIDTH || paddedHeight > OPENAI_IMAGE_MAX_HEIGHT || generalImageByteLength(paddedWidth, paddedHeight) === null) return null;
  return { width: paddedWidth, height: paddedHeight, x: Math.floor((paddedWidth - width) / 2), y: Math.floor((paddedHeight - height) / 2) };
}

function paddedPixels(pixels: Uint8Array, sourceWidth: number, sourceHeight: number, geometry: ImageEditGeometry): Uint8Array {
  const padded = new Uint8Array(geometry.width * geometry.height * 4);
  for (let row = 0; row < sourceHeight; row += 1) {
    padded.set(pixels.subarray(row * sourceWidth * 4, (row + 1) * sourceWidth * 4), ((row + geometry.y) * geometry.width + geometry.x) * 4);
  }
  return padded;
}

/** Local masks use nonzero alpha as editable support; GPT Image uses alpha zero as editable support. */
function externalMask(localMask: Uint8Array, sourceWidth: number, sourceHeight: number, geometry: ImageEditGeometry): Uint8Array {
  const external = new Uint8Array(geometry.width * geometry.height * 4);
  external.fill(255);
  for (let row = 0; row < sourceHeight; row += 1) for (let column = 0; column < sourceWidth; column += 1) {
    const offset = (row * sourceWidth + column) * 4;
    external[((row + geometry.y) * geometry.width + column + geometry.x) * 4 + 3] = localMask[offset + 3] === 0 ? 255 : 0;
  }
  return external;
}

function cropAndRestore(candidate: Uint8Array, source: Uint8Array, localMask: Uint8Array | null, sourceWidth: number, sourceHeight: number, geometry: ImageEditGeometry): Uint8Array {
  const result = new Uint8Array(source.byteLength);
  for (let row = 0; row < sourceHeight; row += 1) {
    for (let column = 0; column < sourceWidth; column += 1) {
      const sourceOffset = (row * sourceWidth + column) * 4;
      const candidateOffset = ((row + geometry.y) * geometry.width + column + geometry.x) * 4;
      const editable = localMask === null || localMask[sourceOffset + 3] !== 0;
      result.set(editable ? candidate.subarray(candidateOffset, candidateOffset + 3) : source.subarray(sourceOffset, sourceOffset + 3), sourceOffset);
      result[sourceOffset + 3] = source[sourceOffset + 3]!;
    }
  }
  return result;
}

function serviceConfiguration(value: GeneralImageImageServiceConfiguration | null | undefined): GeneralImageImageServiceConfiguration | null {
  if (!value || !finiteInteger(value.maxCostMicrosPerCall, 1, Number.MAX_SAFE_INTEGER)) return null;
  if (value.model !== undefined && !validString(value.model, 128, 1)) return null;
  return value;
}

function apiKey(environment: GeneralImageProviderEnvironment): string {
  return environment.OPENAI_API_KEY?.trim() ?? '';
}

export function createGeneralImageProviderBackend(options: GeneralImageProviderOptions): GeneralImageProviderBackend {
  const key = apiKey(options.environment);
  const imageService = serviceConfiguration(options.imageService);
  const fetcher = options.fetcher ?? fetch;
  const configuration = { model: options.model, maxRepairCallsPerTask: options.maxRepairCallsPerTask, maxConcurrentModelCalls: options.maxConcurrentModelCalls };
  const unavailableCore = { routine: { model: 'unavailable', maxCostMicrosPerCall: 210_000 }, repair: { model: 'unavailable', maxCostMicrosPerCall: 410_000 }, critic: { model: 'unavailable', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'unavailable', maxCostMicrosPerCall: 410_000 }, maxRepairCallsPerTask: options.maxRepairCallsPerTask ?? 8, maxConcurrentModelCalls: options.maxConcurrentModelCalls ?? 4, maxInputTokens: 64_000, maxOutputTokens: 8192 };
  const unavailablePolicy: GeneralImageModelRoutingPolicy = Object.freeze({ policyId: createHash('sha256').update(JSON.stringify(unavailableCore)).digest('hex'), ...unavailableCore, routine: Object.freeze(unavailableCore.routine), repair: Object.freeze(unavailableCore.repair), critic: Object.freeze(unavailableCore.critic), 'expert-critic': Object.freeze(unavailableCore['expert-critic']) });
  let resolution: { controller: AbortController; promise: Promise<GeneralImageModelRoutingPolicy>; waiters: number; settled: boolean } | null = null;
  const routing = async (signal: AbortSignal): Promise<GeneralImageModelRoutingPolicy> => {
    if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    if (!resolution) {
      const controller = new AbortController();
      const state = { controller, promise: Promise.resolve(unavailablePolicy), waiters: 0, settled: false };
      state.promise = resolveRoutingPolicy(fetcher, key, AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]), configuration).then(
        value => { state.settled = true; return value; },
        error => { state.settled = true; if (resolution === state) resolution = null; throw error; },
      );
      resolution = state;
    }
    const current = resolution;
    return await new Promise<GeneralImageModelRoutingPolicy>((resolve, reject) => {
      let settled = false;
      current.waiters += 1;
      const finish = () => {
        if (settled) return false;
        settled = true; signal.removeEventListener('abort', abort); current.waiters -= 1;
        if (!current.settled && current.waiters === 0) { current.controller.abort(); if (resolution === current) resolution = null; }
        return true;
      };
      const abort = () => { if (finish()) reject(new DOMException('The operation was aborted.', 'AbortError')); };
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      void current.promise.then(value => { if (finish()) resolve(value); }, error => { if (finish()) reject(error); });
    });
  };

  return {
    async status(signal) {
      if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      let modelRouting = unavailablePolicy; let providerReady = false;
      if (key) {
        try { modelRouting = await routing(signal); providerReady = true; }
        catch (error) { if (signal.aborted) throw error; }
      }
      return {
        version: GENERAL_IMAGE_PROTOCOL, workerId: options.workerId, runtime: 'ready', provider: 'openai', model: modelRouting.routine.model, modelRouting,
        providerReady,
        imageService: providerReady && imageService !== null
          ? { provider: 'openai', model: imageService.model?.trim() || DEFAULT_IMAGE_MODEL, executionRevision: OPENAI_IMAGE_EXECUTION_REVISION, maxCostMicrosPerCall: imageService.maxCostMicrosPerCall }
          : null,
      };
    },
    async propose(request, signal, deadlineAt) {
      const active = () => { if (signal.aborted || (deadlineAt !== undefined && Date.now() >= deadlineAt)) throw new DOMException('The operation was aborted.', 'AbortError'); };
      active();
      if (!key) throw new Error('The configured model provider is unavailable.');
      if (request.role !== 'planner' && request.role !== 'critic') throw new GeneralImageModelTurnError('wrong-role');
      const content: Array<Record<string, string>> = [{ type: 'input_text', text: requestMetadata(request) }];
      for (const preview of request.shareEvidence ? request.previews : []) {
        const imageUrl = dataUrl(preview.dataUrl);
        if (imageUrl === null) throw new Error('A shared preview was invalid.');
        content.push({ type: 'input_text', text: JSON.stringify({ assetId: preview.assetId, role: preview.role, width: preview.width, height: preview.height, crop: preview.crop ?? null }) });
        content.push({ type: 'input_image', image_url: imageUrl, detail: 'high' });
      }
      let modelRouting: GeneralImageModelRoutingPolicy;
      try { modelRouting = await routing(signal); }
      catch (error) { if (signal.aborted) throw error; throw new GeneralImageModelTurnError('provider-refused'); }
      active();
      if (request.routingPolicyId !== modelRouting.policyId || (request.role === 'critic' ? !['critic', 'expert-critic'].includes(request.routing.route) : !['routine', 'repair'].includes(request.routing.route))) throw new GeneralImageModelTurnError('provider-refused');
      const selected = modelRouting[request.routing.route];
      const body = { model: selected.model, instructions: instructions(request.role), input: [{ role: 'user', content }], text: { format: { type: 'json_schema', name: 'general_image_proposal', strict: true, schema: responseSchema(request.role, request.planAllowed, inspectionAssetIds(request), request.routing.route === 'repair' && request.remainingMethodCreations !== 0, request.planRequired === true, request.remainingRegionOperations !== 0, request.imageServicesAllowed) } }, max_output_tokens: modelRouting.maxOutputTokens, service_tier: 'default', store: false };
      const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
      const countResponse = await fetcher(`${OPENAI_RESPONSES_ENDPOINT}/input_tokens`, {
        method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]), redirect: 'error', headers,
        body: JSON.stringify({ model: body.model, instructions: body.instructions, input: body.input, text: body.text }),
      });
      if (!countResponse.ok) { await countResponse.body?.cancel(); throw new GeneralImageModelTurnError('provider-refused'); }
      let countValue: unknown;
      try { countValue = await boundedJson(countResponse, 65_536); }
      catch (error) { if (signal.aborted) throw error; throw new GeneralImageModelTurnError('provider-refused'); }
      if (!isRecord(countValue) || !finiteInteger(countValue.input_tokens, 0, modelRouting.maxInputTokens)) throw new GeneralImageModelTurnError('provider-refused');
      const reservedMicros = upperModelCostMicros(selected.model, countValue.input_tokens, modelRouting.maxOutputTokens);
      if (reservedMicros > selected.maxCostMicrosPerCall || reservedMicros > request.maxModelCostMicros) throw new GeneralImageModelTurnError('provider-refused');
      active();
      const response = await fetcher(OPENAI_RESPONSES_ENDPOINT, {
        method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]), redirect: 'error', headers, body: JSON.stringify(body),
      });
      if (!response.ok) {
        if (response.status === 400 || response.status === 404) {
          try {
            const failure = await boundedJson(response, 65_536);
            if (isRecord(failure) && isRecord(failure.error) && failure.error.code === 'model_not_found') resolution = null;
          } catch { /* An uncertain error never triggers another generation. */ }
        } else await response.body?.cancel();
        throw new GeneralImageModelTurnError('provider-refused');
      }
      let payload: unknown;
      try { payload = await boundedJson(response); }
      catch (error) {
        if (signal.aborted || error instanceof DOMException) throw error;
        if (error instanceof SyntaxError) throw new GeneralImageModelTurnError('invalid-json');
        throw new GeneralImageModelTurnError('provider-refused');
      }
      if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      if (!isRecord(payload) || payload.model !== selected.model || (payload.status !== 'completed' && payload.status !== 'incomplete') || (payload.service_tier !== undefined && payload.service_tier !== 'default')) throw new GeneralImageModelTurnError('provider-refused');
      const usage = parseProviderUsage(payload.usage, selected.model, countValue.input_tokens, modelRouting.maxOutputTokens);
      if (payload.usage !== undefined && usage === null) throw new GeneralImageModelTurnError('provider-refused');
      const receipt: GeneralImageModelReceipt = { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: modelRouting.policyId, route: request.routing.route, model: selected.model, reservedMicros: usage && payload.service_tier === 'default' ? reservedMicros : selected.maxCostMicrosPerCall, usage: payload.service_tier === 'default' ? usage : null };
      const failureReason = responseFailureReason(payload);
      if (failureReason !== null) throw new GeneralImageModelTurnError(failureReason, receipt);
      const outputText = extractOutputText(payload);
      if (outputText === null) throw new GeneralImageModelTurnError('output-incomplete', receipt);
      let parsed: unknown;
      try { parsed = JSON.parse(outputText) as unknown; } catch { throw new GeneralImageModelTurnError('invalid-json', receipt); }
      let proposal: GeneralImageProposal;
      try { proposal = modelProposal(parsed, request.role); }
      catch (error) { if (error instanceof GeneralImageModelTurnError) throw new GeneralImageModelTurnError(error.reason, receipt); throw error; }
      if (proposal.kind === 'inspect' && proposal.views.some(view => !inspectionAssetIds(request).includes(view.assetId))) throw new GeneralImageModelTurnError('invalid-proposal', receipt);
      if (request.remainingMethodCreations === 0 && proposal.kind === 'method-create') throw new GeneralImageModelTurnError('invalid-proposal', receipt);
      const regionProposal = proposal.kind === 'region' ? proposal : proposal.kind === 'plan' && proposal.initialAction?.kind === 'region' ? proposal.initialAction : null;
      if (request.remainingRegionOperations === 0 && regionProposal) throw new GeneralImageModelTurnError('invalid-proposal', receipt);
      if (regionProposal?.zeroMatchFallback && !request.regionCapabilities?.some(capability => capability.modelId === regionProposal.zeroMatchFallback!.modelId && capability.scoreModes.some(mode => mode.promptKind === 'geometric'))) throw new GeneralImageModelTurnError('invalid-proposal', receipt);
      if (request.planRequired && proposal.kind !== 'plan' && proposal.kind !== 'question' && !(proposal.kind === 'finish' && proposal.outcome === 'unsupported')) throw new GeneralImageModelTurnError('invalid-proposal', receipt);
      if (proposal.kind === 'method-create' && proposal.definition.artifact.kind === 'image-service' && !request.imageServicesAllowed) throw new GeneralImageModelTurnError('invalid-proposal', receipt);
      if (proposal.kind === 'method-create' && request.routing.route !== 'repair') throw new GeneralImageModelTurnError('invalid-proposal', receipt);
      if (proposal.kind === 'plan' && !request.planAllowed) throw new GeneralImageModelTurnError('invalid-proposal', receipt);
      return { proposal, receipt };
    },
    async imageEdit(request, signal) {
      if (!key || imageService === null) throw new ImageServiceFailure('auth', 'notSent', 'The optional image service is unavailable.');
      const configuredCap = imageService.maxCostMicrosPerCall;
      if (!finiteInteger(request.maxCostMicros, configuredCap, Number.MAX_SAFE_INTEGER)) throw new ImageServiceFailure('input', 'notSent', 'The image service request cannot reserve its disclosed cost ceiling.');
      const geometry = imageEditGeometry(request.source.width, request.source.height);
      const sourcePixels = decodeGeneralImagePixels(request.source);
      const localMask = request.mask === null ? null : decodeGeneralImagePixels(request.mask);
      if (geometry === null || sourcePixels === null || (request.mask !== null && localMask === null)) throw new ImageServiceFailure('input', 'notSent', 'The image service cannot admit these source dimensions.');
      const paddedSource = paddedPixels(sourcePixels, request.source.width, request.source.height, geometry);
      const form = new FormData();
      form.set('model', imageService.model?.trim() || DEFAULT_IMAGE_MODEL);
      form.set('prompt', `The photo is centered in a transparent padded canvas. Keep the photo at its original size and position; do not zoom, crop, rotate, or reframe it. Apply this edit to the original photo: ${request.prompt}`);
      form.set('n', '1');
      form.set('output_format', 'png');
      form.set('size', geometry.width + 'x' + geometry.height);
      form.append('image[]', pngBlob(geometry.width, geometry.height, paddedSource), 'source.png');
      if (localMask !== null) form.set('mask', pngBlob(geometry.width, geometry.height, externalMask(localMask, request.source.width, request.source.height, geometry)), 'mask.png');
      if (signal.aborted) throw new ImageServiceFailure('unknown', 'notSent');
      let response: Response;
      try { response = await fetcher(OPENAI_IMAGES_EDITS_ENDPOINT, { method: 'POST', redirect: 'error', signal, headers: { Authorization: 'Bearer ' + key }, body: form }); }
      catch { throw new ImageServiceFailure('unknown', 'unknown'); }
      if (!response.ok) { await response.body?.cancel().catch(() => undefined); throw imageFailureForStatus(response.status); }
      const payload = await boundedJson(response, MAX_IMAGE_PROVIDER_RESPONSE_BYTES);
      const data = isRecord(payload) && Array.isArray(payload.data) ? payload.data[0] : null;
      const imageBytes = isRecord(data) && validString(data.b64_json, MAX_IMAGE_PROVIDER_RESPONSE_BYTES, 1)
        ? providerPngBytes(data.b64_json, geometry.width, geometry.height)
        : null;
      if (imageBytes === null) throw new ImageServiceFailure('invalid', 'sent', 'The image service did not return a same-dimension PNG result.');
      const decoded = await decodePngPixels(imageBytes);
      const pixels = encodeGeneralImagePixels(request.source.width, request.source.height, cropAndRestore(decoded.data, sourcePixels, localMask, request.source.width, request.source.height, geometry));
      if (pixels === null) throw new ImageServiceFailure('invalid', 'sent', 'The image service returned invalid pixel data.');
      return {
        pixels,
        summary: 'External image-edit candidate received.', measurements: {}, chargedMicros: configuredCap, costStatus: 'upper-bound',
      };
    },
  };
}
