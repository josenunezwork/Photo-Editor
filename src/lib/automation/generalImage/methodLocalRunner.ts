import { canonicalStableJson as stableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { alphaBoundingBox, type LayoutTransform } from '@/lib/marketplace/layout';
import { frameSubjectOnBackground, parseHexBackgroundColor, wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { extractGroundedContactShadowAlpha8 } from '@/lib/selection/subjectMattePreparation';
import { measureProductToneSample, toneAdjustmentToShaderControls } from '@/lib/marketplace/toneMatch';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { STUDIO_GLASS_MAX_BACKGROUND_RESIDUAL } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutQuality';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { parseStoredGeneralImageMethodDefinition, digestGeneralImageMethodDefinition } from './methodProtocol';
import type { GeneralImageMethodNumberBinding, GeneralImageMethodRecipeCheck } from './methodRecipeTypes';
import { localMethodCatalog } from './methodLocalCatalog';
import { deriveLocalSubjectEvidence, estimateStudioSweepField, localMethodWorkingSource, STUDIO_GLASS_SUBJECT_ROUTE, type LocalSubjectEvidence } from './methodLocalSubject';
import { METHOD_CLIPPED_CONTACT, planLocalMethodLayout } from './methodLocalFraming';
import { renderLocalBackground } from './methodLocalPixels';
import { applyOperationsPreviewRgba } from './methodLocalOperations';
const canonicalStableJson = (value: unknown) => stableJson(value, { maxDepth: 24, maxNodes: 12000, maxStringCodeUnits: 150000, maxUtf8Bytes: 200000 });

export interface LocalMethodSource {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly identity: string;
  readonly revision: string;
  readonly decoder: string;
  readonly orientation: number;
  readonly profile: 'srgb';
  readonly originalProfile?: string;
  readonly originalByteDigest?: string;
  readonly originalByteLength?: number;
  evidence?: { readonly width: number; readonly height: number; readonly pixelDigest: string; readonly alpha?: Uint8Array; readonly confidence?: number; readonly refusalReason?: string;
    /** Which local route produced the supplied matte, recorded in the receipt; defaults to `admitted-matte`. */
    readonly route?: string };
  toneEvidence?: { readonly width: number; readonly height: number; readonly pixelDigest: string; readonly kind: 'same-product' | 'neutral-reference'; readonly profileDigest: string };
}
export interface LocalMethodCandidate {
  readonly source: LocalMethodSource;
  readonly width: number;
  readonly height: number;
  readonly mask: Uint8Array;
  readonly transform: LayoutTransform;
  readonly background: readonly [number, number, number] | null;
  readonly shadow: 'keep' | 'none';
  readonly shadowAlpha: Uint8Array | null;
  readonly effects: readonly AdjustmentNode[];
  /** Derived inspection pixels only; the editable candidate always retains source, mask, transform and nodes. */
  readonly preview: { readonly width: number; readonly height: number; readonly rgba: Uint8Array };
}
export interface LocalMethodCheckResult {
  readonly metric: GeneralImageMethodRecipeCheck['metric'];
  readonly required: boolean;
  readonly status: 'pass' | 'fail' | 'unavailable';
  readonly value: number | null;
  readonly reason: string | null;
}
export interface LocalMethodReceipt {
  readonly methodDigest: string | null;
  readonly invocationDigest: string | null;
  readonly catalogDigest: string | null;
  readonly pixelDigest: string | null;
  readonly source: Omit<LocalMethodSource, 'rgba' | 'evidence' | 'toneEvidence'>;
  readonly failures: readonly string[];
  readonly checks: readonly LocalMethodCheckResult[];
  readonly subject?: Omit<LocalSubjectEvidence, 'alpha'>;
  readonly derived?: { readonly transform: LayoutTransform; readonly operations: readonly CreativeAssignmentOperationValueV1[] };
  readonly outputPixelDigest?: string;
  readonly maskDigest?: string;
  readonly planDigest?: string;
  readonly measurements?: {
    readonly sourceBounds: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
    readonly backgroundRgb: readonly number[] | null;
    readonly tone: ReturnType<typeof measureProductToneSample>;
  };
}
export type LocalMethodResult = { readonly status: 'checks-passed'; readonly candidate: LocalMethodCandidate; readonly receipt: LocalMethodReceipt }
  | { readonly status: 'needs-check'; readonly draft?: LocalMethodCandidate; readonly receipt: LocalMethodReceipt };

/** This API has no provider, export, storage or document-publication ports. */
export async function runLocalMethod(raw: unknown, input: LocalMethodSource, parameters: Readonly<Record<string, number | boolean | string>> = {}): Promise<LocalMethodResult> {
  const { rgba: _pixels, evidence: _evidence, toneEvidence: _tone, ...sourceWitness } = input;
  let receipt: LocalMethodReceipt = { methodDigest: null, invocationDigest: null, catalogDigest: null, pixelDigest: null, source: sourceWitness, failures: [], checks: [] };
  let requestedChecks: readonly GeneralImageMethodRecipeCheck[] = [];
  let draft: LocalMethodCandidate | undefined;
  const refuse = (...failures: string[]): LocalMethodResult => ({ status: 'needs-check', ...(draft ? { draft } : {}), receipt: { ...receipt, failures,
    checks: receipt.checks.length ? receipt.checks : requestedChecks.map(check => ({ metric: check.metric, required: check.required, value: null, status: 'unavailable', reason: failures.join('; ') })) } });
  const start = performance.now();
  input = { ...input, ...(input.evidence ? { evidence: { ...input.evidence, alpha: input.evidence.alpha?.slice() } } : {}), ...(input.toneEvidence ? { toneEvidence: { ...input.toneEvidence } } : {}) };
  try {
    const method = parseStoredGeneralImageMethodDefinition(raw);
    if (!method || method.schema !== 'general-image-method-v6') return refuse('invalid-local-method');
    requestedChecks = method.artifact.checks;
    const artifact = method.artifact;
    const n = input.width * input.height, outN = artifact.targetProfile.width * artifact.targetProfile.height;
    if (!Number.isSafeInteger(input.width) || !Number.isSafeInteger(input.height) || input.width < 1 || input.height < 1 || input.rgba.length !== n * 4
      || input.profile !== 'srgb' || !input.decoder || !input.identity || !input.revision || !Number.isSafeInteger(input.orientation) || input.orientation < 1 || input.orientation > 8) return refuse('unsupported-source-intake');
    if (n > artifact.limits.pixels || input.rgba.byteLength > artifact.limits.bytes || (input.originalByteLength ?? 0) > artifact.limits.bytes
      || n * 112 + outN * 32 > artifact.limits.memoryBytes) return refuse('source-resource-limit');
    // Snapshot before yielding; an open document may change while capability digests resolve.
    input = { ...input, rgba: input.rgba.slice() };
    parameters = { ...parameters };
    const catalog = await localMethodCatalog();
    const resolved: Record<string, number | boolean | string> = {};
    if (Object.keys(parameters).some(name => !method.parameters.some(p => p.name === name))) return refuse('unknown-parameter');
    for (const parameter of method.parameters) {
      const value = Object.hasOwn(parameters, parameter.name) ? parameters[parameter.name]! : parameter.default;
      if (parameter.type === 'number' ? typeof value !== 'number' || !Number.isFinite(value) || value < parameter.min || value > parameter.max
        : parameter.type === 'boolean' ? typeof value !== 'boolean' : typeof value !== 'string' || value.length > parameter.maxLength) return refuse('parameter-out-of-range');
      resolved[parameter.name] = value;
    }
    const numeric = (binding: GeneralImageMethodNumberBinding): number => typeof binding === 'number' ? binding : resolved[binding.parameter] as number;
    receipt = { ...receipt, methodDigest: await digestGeneralImageMethodDefinition(method), invocationDigest: await sha256Text(canonicalStableJson(resolved)), catalogDigest: await sha256Text(canonicalStableJson(catalog)) };
    if (artifact.capabilityRevision !== catalog.revision
      || artifact.helpers.some(h => !catalog.helpers.some(c => c.op === h.op && c.revision === h.revision && c.digest === h.digest))
      || artifact.checks.some(h => !catalog.checks.some(c => c.metric === h.metric && c.revision === h.revision && c.digest === h.digest))) return refuse('local-capability-mismatch');
    // Fixed-step recipes are descriptive here. Only the installed view step is executable; export never enters a pixel port.
    if (artifact.recipe.steps.some(step => !catalog.recipeSteps.some(allowed => canonicalStableJson(step) === canonicalStableJson(allowed)))) return refuse('unsupported-fixed-step');
    const ops = artifact.helpers.map(h => h.op);
    if (new Set(ops.filter(op => op !== 'measure-source')).size !== ops.filter(op => op !== 'measure-source').length) return refuse('duplicate-helper');
    const source: LocalMethodSource = { ...sourceWitness, rgba: input.rgba };
    const pixelDigest = await sha256Bytes(source.rgba);
    receipt = { ...receipt, pixelDigest };
    if (input.evidence && (input.evidence.pixelDigest !== pixelDigest || input.evidence.width !== source.width || input.evidence.height !== source.height)) return refuse('stale-subject-evidence');
    let admitted: LocalSubjectEvidence | undefined;
    if (input.evidence) admitted = { alpha: input.evidence.alpha ?? null, confidence: input.evidence.confidence ?? 0, reason: input.evidence.refusalReason ?? null, route: input.evidence.route ?? 'admitted-matte', borderContact: 0 };
    const requiresSubject = artifact.helpers.some(h => h.op !== 'measure-source' && h.op !== 'reference-tone') || artifact.checks.some(c => c.scope === 'subject' || c.scope === 'background');
    const frame = artifact.helpers.find(h => h.op === 'frame-subject');
    const subject = requiresSubject ? deriveLocalSubjectEvidence(source, admitted, frame?.edgeClipped === 'anchor-flush') : null;
    if (subject) { const { alpha: _alpha, ...summary } = subject; receipt = { ...receipt, subject: summary }; }
    if (requiresSubject && !subject?.alpha) return refuse(subject?.reason ?? 'subject-evidence-unavailable');
    for (const helper of artifact.helpers) {
      if ((helper.op === 'subject-evidence' || helper.op === 'cutout-subject') && helper.policy === 'admitted-matte' && !input.evidence?.alpha) return refuse('admitted-matte-required');
      if (helper.op === 'cutout-subject' && (subject?.confidence ?? 0) < numeric(helper.minimumConfidence)) return refuse('matte-confidence-too-low');
    }
    const mask = subject?.alpha ?? new Uint8Array(n).fill(255);
    const margin = frame ? numeric(frame.margin) : 0;
    const box = frame ? wholeProductBounds(mask, source) : { x: 0, y: 0, width: source.width, height: source.height };
    if (!box) return refuse('empty-subject');
    const target = artifact.targetProfile;
    const anchored = frame?.edgeClipped === 'anchor-flush' && (subject?.borderContact ?? 0) > METHOD_CLIPPED_CONTACT;
    const transform = planLocalMethodLayout(box, source, target, margin, anchored ? mask : undefined);
    if (!transform) return refuse('cropped-at-source-frame');
    if (transform.scale > 1.000001) return refuse('source-enlargement-required');
    const working = localMethodWorkingSource(source);
    const sweep = estimateStudioSweepField(working);
    const tone = measureProductToneSample({ id: source.identity, width: source.width, height: source.height, rgba: source.rgba, subjectAlpha: mask, sweep });
    receipt = { ...receipt, measurements: { sourceBounds: box, backgroundRgb: (() => { const border = cutoutBorderStatistics(working); return border ? Array.from(border.mean) : null; })(), tone } };
    const operations: CreativeAssignmentOperationValueV1[] = [];
    if (target.tone.mode === 'reference') {
      const helper = artifact.helpers.find(h => h.op === 'reference-tone');
      if (!helper || input.toneEvidence?.pixelDigest !== pixelDigest || input.toneEvidence.width !== source.width || input.toneEvidence.height !== source.height || input.toneEvidence.kind !== target.tone.evidence || input.toneEvidence.profileDigest !== artifact.referenceProfileDigest
        || tone.subjectLuminance === null || tone.subjectLuminance <= 0 || target.tone.luminance <= 0
        || tone.neutralSource === 'identity') return refuse('comparable-tone-evidence-unavailable');
      const ev = Math.log2(target.tone.luminance / tone.subjectLuminance);
      const targetMean = target.tone.linearRgb.reduce((sum, v) => sum + v, 0) / 3;
      if (targetMean <= 0) return refuse('reference-white-point-unavailable');
      const gains = target.tone.linearRgb.map((v, c) => (v / targetMean) / Math.max(1e-8, tone.neutralPoint[c]!)) as [number, number, number];
      if (Math.abs(ev) > numeric(helper.maximumEv) || gains.some(g => g < 0.8 || g > 1.2)) return refuse('reference-tone-cap-exceeded');
      const controls = toneAdjustmentToShaderControls({ exposureEv: ev, wbGains: gains });
      if (controls.exposureMilliEv) operations.push({ kind: 'exposure', exposureMilliEv: controls.exposureMilliEv });
      if (controls.temperaturePermille || controls.tintPermille) operations.push({ kind: 'temperature', temperaturePermille: controls.temperaturePermille, tintPermille: controls.tintPermille });
    } else if (artifact.helpers.some(h => h.op === 'reference-tone')) return refuse('reference-profile-required');
    const effects: AdjustmentNode[] = [];
    for (const [i, op] of operations.entries()) {
      const node = mapCreativeAssignmentTreatmentV1(op, `local-method-${i}`);
      if (!node) return refuse('native-tone-node-unavailable');
      effects.push(node);
    }
    const shadowHelper = artifact.helpers.find(h => h.op === 'shadow');
    const preserveShadow = shadowHelper ? typeof shadowHelper.preserve === 'boolean' ? shadowHelper.preserve : resolved[shadowHelper.preserve.parameter] === true : target.shadow === 'keep';
    if (shadowHelper && preserveShadow !== (target.shadow === 'keep')) return refuse('shadow-policy-conflict');
    const shadow = preserveShadow ? 'keep' : 'none';
    const background = artifact.helpers.some(h => h.op === 'background-fill') ? parseHexBackgroundColor(target.background) : null;
    if (!background || !frame) return refuse('editing-plan-incomplete');
    let toneLuts: [Uint8Array, Uint8Array, Uint8Array] | null = null;
    if (operations.length) {
      const ramp = new Uint8Array(256 * 4);
      for (let i = 0; i < 256; i++) ramp.set([i, i, i, 255], i * 4);
      const mapped = applyOperationsPreviewRgba(ramp, 256, 1, operations);
      toneLuts = [0, 1, 2].map(c => Uint8Array.from({ length: 256 }, (_, i) => mapped[i * 4 + c]!)) as [Uint8Array, Uint8Array, Uint8Array];
    }
    const refractiveTrimap = subject?.route === STUDIO_GLASS_SUBJECT_ROUTE;
    const rendered = anchored
      ? frameSubjectOnBackground({ ...source, subjectAlpha: mask, refractiveTrimap, background, shadow, sweep, toneLuts, targetSize: target, transform })
      : await renderLocalBackground({ ...source, subjectAlpha: mask, refractiveTrimap, fill: { rgb: background, hex: target.background, label: 'Local method', transparent: false,
      frameSubject: true, margin, shadow }, hasFace: false, sourceBorderContact: subject?.borderContact ?? 0, matteConfidence: 'high', sweep, toneLuts,
      targetSize: { width: target.width, height: target.height } });
    const bounds = alphaBoundingBox(rendered.alpha, rendered, 0.12);
    const values = new Map<GeneralImageMethodRecipeCheck['metric'], number | null>();
    const placed = transform.placedBox;
    const expectedX = anchored ? (placed.left + placed.right) / 2 / target.width : 0.5;
    const expectedY = anchored ? (placed.top + placed.bottom) / 2 / target.height : 0.5;
    values.set('subject-position', bounds ? Math.max(Math.abs((bounds.x + bounds.width / 2) / target.width - expectedX), Math.abs((bounds.y + bounds.height / 2) / target.height - expectedY)) : null);
    values.set('subject-fill', bounds ? anchored
      ? Math.max(Math.abs(bounds.width - (placed.right - placed.left)) / target.width, Math.abs(bounds.height - (placed.bottom - placed.top)) / target.height)
      : Math.abs(Math.max(bounds.width / target.width, bounds.height / target.height) - (1 - 2 * margin)) : null);
    values.set('output-size', rendered.width === target.width && rendered.height === target.height ? 0 : 1);
    let square = 0, count = 0, localMax = 0, newlyClipped = 0, subjectChannels = 0;
    const tileSquares = new Float64Array(64), tileCounts = new Uint32Array(64);
    const footprint = 'shadowFootprint' in rendered ? rendered.shadowFootprint : null;
    for (let y = 0; y < rendered.height; y++) for (let x = 0; x < rendered.width; x++) {
      const i = y * rendered.width + x;
      if (rendered.alpha[i]! > 0.005 || footprint?.[i]) continue;
      const tile = Math.min(7, Math.floor(y * 8 / rendered.height)) * 8 + Math.min(7, Math.floor(x * 8 / rendered.width));
      for (let c = 0; c < 3; c++) { const d = rendered.rgba[i * 4 + c]! - background[c]!; square += d * d; tileSquares[tile]! += d * d; count++; tileCounts[tile]!++; }
    }
    for (let i = 0; i < 64; i++) if (tileCounts[i]! >= 12) localMax = Math.max(localMax, Math.sqrt(tileSquares[i]! / tileCounts[i]!));
    values.set('background-evenness', count ? Math.sqrt(square / count) : null);
    values.set('background-residual', count ? localMax : null);
    for (let i = 0; i < n; i++) if (mask[i]! >= 200) for (let c = 0; c < 3; c++) {
      const before = source.rgba[i * 4 + c]!, after = toneLuts?.[c][before] ?? before;
      if ((after === 255 && before < 255) || (after === 0 && before > 0)) newlyClipped++;
      subjectChannels++;
    }
    values.set('tone-clipping', subjectChannels ? newlyClipped / subjectChannels : null);
    values.set('source-preservation', transform.placedBox.left >= 0 && transform.placedBox.top >= 0 && transform.placedBox.right <= target.width && transform.placedBox.bottom <= target.height && await sha256Bytes(source.rgba) === pixelDigest ? 0 : 1);
    const checks = artifact.checks.map(check => {
      const value = values.get(check.metric) ?? null;
      const declared = 'maximum' in check ? numeric(check.maximum) : 'tolerance' in check ? numeric(check.tolerance) : 0;
      const threshold = refractiveTrimap && check.metric === 'background-residual' ? Math.min(declared, STUDIO_GLASS_MAX_BACKGROUND_RESIDUAL) : declared;
      return { metric: check.metric, required: check.required, value, status: value === null ? 'unavailable' as const : value <= threshold ? 'pass' as const : 'fail' as const,
        reason: value === null ? 'measurement-unavailable' : value > threshold ? 'outside-method-threshold' : null };
    });
    receipt = { ...receipt, checks, derived: { transform, operations }, outputPixelDigest: await sha256Bytes(rendered.rgba) };
    const candidate: LocalMethodCandidate = { source, width: target.width, height: target.height, mask, transform, background, shadow,
      shadowAlpha: preserveShadow ? extractGroundedContactShadowAlpha8(source.width, source.height, source.rgba, mask, { hasFace: false }) : null,
      effects, preview: { width: rendered.width, height: rendered.height, rgba: rendered.rgba } };
    draft = candidate;
    const maskDigest = await sha256Bytes(mask);
    receipt = { ...receipt, maskDigest, planDigest: await sha256Text(canonicalStableJson({ methodDigest: receipt.methodDigest, invocationDigest: receipt.invocationDigest, pixelDigest, maskDigest, transform, background, shadow, effects })) };
    if (performance.now() - start > artifact.limits.milliseconds) return refuse('execution-time-limit');
    const failures = checks.filter(c => c.required && c.status !== 'pass').map(c => `${c.metric}:${c.reason}`);
    if (refractiveTrimap && (!count || localMax > STUDIO_GLASS_MAX_BACKGROUND_RESIDUAL)
      && !checks.some(c => c.metric === 'background-residual' && c.required)) failures.push('background-residual:glass-sweep');
    if (failures.length) return refuse(...failures);
    return { status: 'checks-passed', candidate, receipt };
  } catch (error) { return refuse(error instanceof Error ? error.message : 'local-execution-unavailable'); }
}
