import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET } from './methodJsonBudgets';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { hasPortableCredentialOrToken } from '@/lib/automation/core/planningGoalSafety';
import { parseAutomationRecipeJson } from '@/lib/automation/recipe/recipeValidation';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { inspectPlainPngBase64 } from '@/lib/image/plainPng';
import type { SavedCapability } from './capability/capabilityProof';
import type { GeneralImageMethodParameter } from './methodTypes';
import {
  GENERAL_IMAGE_METHOD_CAPABILITY_LIMITS as CAP_LIMIT,
  GENERAL_IMAGE_METHOD_MARK_LIMITS as MARK_LIMIT,
  GENERAL_IMAGE_METHOD_RECIPE_LIMITS as LIMIT,
  PROJECT_REFERENCE_MAX_EV,
  type GeneralImageMethodCapabilityBinding,
  type GeneralImageMethodCapabilityMeasurementPassBand,
  type GeneralImageMethodCapabilityStdRevision,
  type GeneralImageMethodRecipeArtifact,
} from './methodRecipeTypes';

const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const revision = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9._-]{1,100}$/.test(v);
const number = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const integer = (v: unknown, max: number): v is number => number(v, 1, max) && Number.isSafeInteger(v);
const integerRange = (v: unknown, min: number, max: number): v is number => number(v, min, max) && Number.isSafeInteger(v);
const oneOf = (v: unknown, values: readonly string[]): v is string => typeof v === 'string' && values.includes(v);
const LOGO_CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
const BEARER_VALUE_PATTERN = /\bBearer[\t\n\r \u00A0\u2028\u2029]+\S+/i;
const CAPABILITY_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$/;
const CAPABILITY_STD_REVISIONS = ['capability-std-v1', 'capability-std-v2'] as const;
const CAPABILITY_INPUT_KINDS = ['photo-rgba8', 'photo-and-set-summary'] as const;
const CAPABILITY_REGION_SCOPES = ['corners', 'border-band', 'exterior-only', 'full-frame'] as const;

export const METHOD_CAPABILITY_SOURCE_DIGEST_DOMAIN = 'project-capability-source-v1' as const;
export const METHOD_CAPABILITY_BINDING_DIGEST_DOMAIN = 'general-image-method-capability-binding-v1' as const;

const utf8Bytes = (value: string): number => new TextEncoder().encode(value).byteLength;
const isCredentialSafeString = (value: string): boolean => !hasPortableCredentialOrToken(value) && !BEARER_VALUE_PATTERN.test(value);
const isPlainSingleLineText = (value: unknown, maxLength: number): value is string =>
  typeof value === 'string'
  && value.length >= 1
  && value.length <= maxLength
  && value.trim() === value
  && !/[\u0000-\u001f\u007f]/.test(value)
  && isCredentialSafeString(value);

function validCapabilityStageOutput(stage: unknown, outputKind: unknown): boolean {
  return (stage === 'pre-subject' && outputKind === 'exclusion-mask')
    || (stage === 'post-subject' && outputKind === 'subject-mask')
    || (stage === 'pre-check' && (outputKind === 'measurement' || outputKind === 'verdict'));
}

function validCapabilities(value: unknown): boolean {
  const list = readDenseDataArray(value, CAP_LIMIT.maxCapabilities);
  if (!list || list.length < 1) return false;
  const seenIds = new Set<string>();
  const seenSlots = new Set<string>();
  for (const item of list) {
    const cap = readExactDataRecord(item, {
      required: [
        'capabilityId', 'name', 'sentence', 'runtime', 'stdRevision', 'runtimeDigest',
        'stage', 'inputKind', 'outputKind', 'limits', 'source', 'sourceDigest', 'proofDigest', 'contentDigest',
      ],
      optional: ['regionBound', 'measurementSpec', 'measurementPassBand', 'setReducerSource', 'enabled'],
    });
    if (!cap || typeof cap.capabilityId !== 'string' || !CAPABILITY_ID_PATTERN.test(cap.capabilityId)) return false;
    if (cap.enabled !== undefined && typeof cap.enabled !== 'boolean') return false;
    if (seenIds.has(cap.capabilityId)) return false;
    seenIds.add(cap.capabilityId);
    if (!isPlainSingleLineText(cap.name, CAP_LIMIT.maxNameLength) || !isPlainSingleLineText(cap.sentence, CAP_LIMIT.maxSentenceLength)) return false;
    if (cap.runtime !== 'capability-js-v1' || !oneOf(cap.stdRevision, CAPABILITY_STD_REVISIONS)) return false;
    if (!hash(cap.runtimeDigest) || !hash(cap.sourceDigest) || !hash(cap.proofDigest) || !hash(cap.contentDigest)) return false;
    if (!oneOf(cap.inputKind, CAPABILITY_INPUT_KINDS) || !validCapabilityStageOutput(cap.stage, cap.outputKind)) return false;
    const slotKey = `${cap.stage as string}:${cap.outputKind as string}`;
    if (seenSlots.has(slotKey)) return false;
    seenSlots.add(slotKey);

    const limits = readExactDataRecord(cap.limits, { required: ['maxCodeBytes', 'maxMemoryBytes', 'maxFuel', 'maxMilliseconds'] });
    const maxMemoryCeiling = cap.stdRevision === 'capability-std-v1' ? CAP_LIMIT.maxMemoryBytesV1 : CAP_LIMIT.maxMemoryBytes;
    if (!limits
      || !integerRange(limits.maxCodeBytes, 1, CAP_LIMIT.maxCodeBytes)
      || !integerRange(limits.maxMemoryBytes, CAP_LIMIT.minMemoryBytes, maxMemoryCeiling)
      || !integerRange(limits.maxFuel, CAP_LIMIT.minFuel, CAP_LIMIT.maxFuel)
      || !integerRange(limits.maxMilliseconds, CAP_LIMIT.minMilliseconds, CAP_LIMIT.maxMilliseconds)) return false;

    if (typeof cap.source !== 'string' || cap.source.trim().length === 0 || !isCredentialSafeString(cap.source)) return false;
    let totalCodeBytes = utf8Bytes(cap.source);
    if (cap.inputKind === 'photo-and-set-summary') {
      if (typeof cap.setReducerSource !== 'string' || cap.setReducerSource.trim().length === 0 || !isCredentialSafeString(cap.setReducerSource)) return false;
      totalCodeBytes += utf8Bytes(cap.setReducerSource);
    } else if (cap.setReducerSource !== undefined) {
      return false;
    }
    if (totalCodeBytes > limits.maxCodeBytes) return false;

    const isMask = cap.outputKind === 'exclusion-mask' || cap.outputKind === 'subject-mask';
    if (isMask) {
      if (cap.measurementSpec !== undefined || cap.measurementPassBand !== undefined) return false;
      const rb = readExactDataRecord(cap.regionBound, { required: ['scope', 'maxChangedFraction'] });
      const maxFraction = cap.outputKind === 'subject-mask' ? CAP_LIMIT.maxSubjectChangedFraction : CAP_LIMIT.maxExclusionChangedFraction;
      if (!rb || !oneOf(rb.scope, CAPABILITY_REGION_SCOPES) || !number(rb.maxChangedFraction, CAP_LIMIT.minChangedFraction, maxFraction)) return false;
    } else if (cap.outputKind === 'measurement') {
      if (cap.regionBound !== undefined) return false;
      const spec = readExactDataRecord(cap.measurementSpec, { required: ['count', 'min', 'max'] });
      if (!spec
        || !integerRange(spec.count, 1, CAP_LIMIT.maxMeasurementCount)
        || !number(spec.min, -CAP_LIMIT.maxMeasurementMagnitude, CAP_LIMIT.maxMeasurementMagnitude)
        || !number(spec.max, spec.min, CAP_LIMIT.maxMeasurementMagnitude)) return false;
      if (cap.measurementPassBand !== undefined) {
        const band = readExactDataRecord(cap.measurementPassBand, { required: ['passMin', 'passMax'] });
        const passMin = band ? readDenseDataArray(band.passMin, CAP_LIMIT.maxMeasurementCount) : null;
        const passMax = band ? readDenseDataArray(band.passMax, CAP_LIMIT.maxMeasurementCount) : null;
        if (!passMin || !passMax || passMin.length !== spec.count || passMax.length !== spec.count) return false;
        for (let i = 0; i < spec.count; i++) {
          const lo = passMin[i];
          const hi = passMax[i];
          if (!number(lo, spec.min, spec.max) || !number(hi, lo, spec.max)) return false;
        }
      }
    } else {
      if (cap.regionBound !== undefined || cap.measurementSpec !== undefined || cap.measurementPassBand !== undefined) return false;
    }
  }
  return true;
}

/** Matches `computeCapabilitySourceDigest` in `capabilityProtocol.ts` without importing the sandbox runtime. */
export async function computeMethodCapabilitySourceDigest(input: {
  readonly runtime: 'capability-js-v1';
  readonly stdRevision: GeneralImageMethodCapabilityStdRevision;
  readonly source: string;
  readonly setReducerSource?: string;
}): Promise<string> {
  const payload = canonicalStableJson(
    {
      runtime: input.runtime,
      stdRevision: input.stdRevision,
      source: input.source,
      ...(input.setReducerSource !== undefined ? { setReducerSource: input.setReducerSource } : {}),
    },
    GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET,
  );
  return sha256Text(payload, { domain: METHOD_CAPABILITY_SOURCE_DIGEST_DOMAIN });
}

export async function computeMethodCapabilityBindingDigest(
  bindingWithoutContentDigest: Omit<GeneralImageMethodCapabilityBinding, 'contentDigest'>,
): Promise<string> {
  // Omit `enabled` whenever it is absent or `true` so every existing look keeps its exact content digest.
  const { enabled, ...rest } = bindingWithoutContentDigest;
  const canonical = enabled === false ? { ...rest, enabled: false as const } : rest;
  const payload = canonicalStableJson(canonical, GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET);
  return sha256Text(payload, { domain: METHOD_CAPABILITY_BINDING_DIGEST_DOMAIN });
}

export async function buildMethodCapabilityBinding(
  input: Omit<GeneralImageMethodCapabilityBinding, 'sourceDigest' | 'contentDigest'>,
): Promise<GeneralImageMethodCapabilityBinding> {
  const sourceDigest = await computeMethodCapabilitySourceDigest({
    runtime: input.runtime,
    stdRevision: input.stdRevision,
    source: input.source,
    ...(input.setReducerSource !== undefined ? { setReducerSource: input.setReducerSource } : {}),
  });
  const withoutContentDigest: Omit<GeneralImageMethodCapabilityBinding, 'contentDigest'> = {
    capabilityId: input.capabilityId,
    name: input.name,
    sentence: input.sentence,
    runtime: input.runtime,
    stdRevision: input.stdRevision,
    runtimeDigest: input.runtimeDigest,
    stage: input.stage,
    inputKind: input.inputKind,
    outputKind: input.outputKind,
    ...(input.regionBound !== undefined ? { regionBound: { ...input.regionBound } } : {}),
    ...(input.measurementSpec !== undefined ? { measurementSpec: { ...input.measurementSpec } } : {}),
    ...(input.measurementPassBand !== undefined
      ? { measurementPassBand: { passMin: [...input.measurementPassBand.passMin], passMax: [...input.measurementPassBand.passMax] } }
      : {}),
    limits: { ...input.limits },
    source: input.source,
    ...(input.setReducerSource !== undefined ? { setReducerSource: input.setReducerSource } : {}),
    sourceDigest,
    proofDigest: input.proofDigest,
    ...(input.enabled === false ? { enabled: false as const } : {}),
  };
  const contentDigest = await computeMethodCapabilityBindingDigest(withoutContentDigest);
  const binding: GeneralImageMethodCapabilityBinding = { ...withoutContentDigest, contentDigest };
  if (!validCapabilities([binding])) {
    throw new Error(`Invalid method capability binding '${input.capabilityId}'.`);
  }
  return binding;
}

/** Returns a new binding with `enabled` toggled (`false` when disabled, omitted when enabled) and an updated `contentDigest`. */
export async function setMethodCapabilityBindingEnabled(
  binding: GeneralImageMethodCapabilityBinding,
  enabled: boolean,
): Promise<GeneralImageMethodCapabilityBinding> {
  const { contentDigest: _oldContentDigest, sourceDigest: _oldSourceDigest, enabled: _oldEnabled, ...rest } = binding;
  return buildMethodCapabilityBinding({
    ...rest,
    ...(enabled ? {} : { enabled: false as const }),
  });
}

export async function buildMethodCapabilityBindingFromSaved(
  saved: SavedCapability,
  meta: {
    readonly capabilityId: string;
    readonly name: string;
    readonly sentence: string;
    readonly measurementPassBand?: GeneralImageMethodCapabilityMeasurementPassBand;
  },
): Promise<GeneralImageMethodCapabilityBinding> {
  if (saved.proof.status !== 'proven') {
    throw new Error(`Capability '${meta.capabilityId}' is not proven.`);
  }
  const binding = await buildMethodCapabilityBinding({
    capabilityId: meta.capabilityId,
    name: meta.name,
    sentence: meta.sentence,
    runtime: saved.proof.languageVersion,
    stdRevision: saved.proof.stdRevision,
    runtimeDigest: saved.proof.runtimeDigest,
    stage: saved.proof.stage,
    inputKind: saved.proof.inputKind,
    outputKind: saved.proof.outputKind,
    ...(saved.proof.regionBound ? { regionBound: { ...saved.proof.regionBound } } : {}),
    ...(saved.proof.measurementSpec ? { measurementSpec: { ...saved.proof.measurementSpec } } : {}),
    ...(meta.measurementPassBand
      ? { measurementPassBand: { passMin: [...meta.measurementPassBand.passMin], passMax: [...meta.measurementPassBand.passMax] } }
      : {}),
    limits: { ...saved.proof.limits },
    source: saved.source,
    ...(saved.setReducerSource !== undefined ? { setReducerSource: saved.setReducerSource } : {}),
    proofDigest: saved.proof.proofDigest,
  });
  if (binding.sourceDigest !== saved.sourceDigest || saved.proof.sourceDigest !== saved.sourceDigest) {
    throw new Error(`Capability '${meta.capabilityId}' source digest mismatch.`);
  }
  return binding;
}

export async function verifyMethodCapabilityBindingDigests(
  binding: GeneralImageMethodCapabilityBinding,
): Promise<boolean> {
  if (!validCapabilities([binding])) return false;
  const expectedSourceDigest = await computeMethodCapabilitySourceDigest({
    runtime: binding.runtime,
    stdRevision: binding.stdRevision,
    source: binding.source,
    ...(binding.setReducerSource !== undefined ? { setReducerSource: binding.setReducerSource } : {}),
  });
  if (expectedSourceDigest !== binding.sourceDigest) return false;
  const { contentDigest, ...withoutContentDigest } = binding;
  const expectedContentDigest = await computeMethodCapabilityBindingDigest(withoutContentDigest);
  return expectedContentDigest === contentDigest;
}

function bytesToLatin1(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x4000) {
    out += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  }
  return out;
}

/** Runs the same plain-PNG and credential-safety checks used for stored replacement logos. */
export function inspectCredentialSafePlainPngBase64(pngBase64: string): ReturnType<typeof inspectPlainPngBase64> {
  if (hasPortableCredentialOrToken(pngBase64) || BEARER_VALUE_PATTERN.test(pngBase64)) return null;
  const plainPng = inspectPlainPngBase64(pngBase64, {
    maxBytes: MARK_LIMIT.maxPngBytes,
    maxDimension: MARK_LIMIT.maxDimension,
  });
  if (!plainPng) return null;
  const latin1 = bytesToLatin1(plainPng.bytes);
  if (hasPortableCredentialOrToken(latin1) || BEARER_VALUE_PATTERN.test(latin1)) return null;
  return plainPng;
}

function validMarginText(value: unknown): boolean {
  if (value === 'check') return true;
  const record = readExactDataRecord(value, { required: ['leaveOut', 'marks'] });
  if (!record || !hash(record.leaveOut)) return false;
  const marks = readDenseDataArray(record.marks, MARK_LIMIT.maxApprovedMarginMarks);
  if (!marks || marks.length < 1) return false;
  const seen = new Set<string>();
  let totalBytes = 0;
  let prevSha = '';
  for (const item of marks) {
    const mark = readExactDataRecord(item, { required: ['pngBase64', 'sha256', 'width', 'height'] });
    if (!mark || typeof mark.pngBase64 !== 'string' || !hash(mark.sha256)) return false;
    if (seen.has(mark.sha256) || (prevSha && mark.sha256 <= prevSha)) return false;
    const plainPng = inspectCredentialSafePlainPngBase64(mark.pngBase64);
    if (!plainPng
      || !integer(mark.width, MARK_LIMIT.maxDimension) || !integer(mark.height, MARK_LIMIT.maxDimension)
      || plainPng.width !== mark.width || plainPng.height !== mark.height) {
      return false;
    }
    totalBytes += plainPng.byteLength;
    if (totalBytes > MARK_LIMIT.maxApprovedMarginMarkTotalBytes) return false;
    seen.add(mark.sha256);
    prevSha = mark.sha256;
  }
  return true;
}

function validLogos(value: unknown): boolean {
  const logos = readExactDataRecord(value, { required: ['policy'], optional: ['mark'] });
  if (!logos || !oneOf(logos.policy, ['keep', 'remove', 'replace'])) return false;
  if (logos.policy !== 'replace') return !Object.hasOwn(logos, 'mark');
  const mark = readExactDataRecord(logos.mark, { required: ['pngBase64', 'sha256', 'width', 'height', 'corner', 'size'], optional: ['inset', 'insetX', 'insetY', 'placement'] });
  if (!mark || typeof mark.pngBase64 !== 'string') return false;
  const plainPng = inspectPlainPngBase64(mark.pngBase64, {
    maxBytes: MARK_LIMIT.maxPngBytes,
    maxDimension: MARK_LIMIT.maxDimension,
  });
  return plainPng !== null && hash(mark.sha256)
    && integer(mark.width, MARK_LIMIT.maxDimension) && integer(mark.height, MARK_LIMIT.maxDimension)
    && plainPng.width === mark.width && plainPng.height === mark.height
    && oneOf(mark.corner, LOGO_CORNERS) && number(mark.size, MARK_LIMIT.minSizeFraction, MARK_LIMIT.maxSizeFraction)
    && (mark.placement === undefined || oneOf(mark.placement, ['canvas-anchor', 'surface-quad']))
    && (mark.inset === undefined || number(mark.inset, 0, MARK_LIMIT.maxInsetFraction))
    && (mark.insetX === undefined || number(mark.insetX, 0, MARK_LIMIT.maxInsetFraction))
    && (mark.insetY === undefined || number(mark.insetY, 0, MARK_LIMIT.maxInsetFraction));
}
/** Nouns that name people or animals: those subjects are never cut out as products. */
const NON_PRODUCT_NOUN = /\b(person|people|persons|human|humans|man|men|woman|women|boy|boys|girl|girls|child|children|kid|kids|baby|babies|face|faces|portrait|model|models|selfie|dog|dogs|puppy|puppies|cat|cats|kitten|kittens|pet|pets|animal|animals|bird|birds|horse|horses)\b/i;
/** One short product noun phrase in plain letters; null and absent both mean "no prompt". */
export function isProductSubjectPrompt(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z][A-Za-z -]{0,59}$/.test(v) && v.trim() === v && !NON_PRODUCT_NOUN.test(v);
}
function numericBinding(v: unknown, parameters: readonly GeneralImageMethodParameter[], min: number, max: number): boolean {
  if (number(v, min, max)) return true;
  const binding = readExactDataRecord(v, { required: ['parameter'] });
  const p = parameters.find(p => p.name === binding?.parameter);
  return p?.type === 'number' && p.min >= min && p.max <= max;
}
function booleanBinding(v: unknown, parameters: readonly GeneralImageMethodParameter[]): boolean {
  if (typeof v === 'boolean') return true;
  const binding = readExactDataRecord(v, { required: ['parameter'] });
  return parameters.some(p => p.name === binding?.parameter && p.type === 'boolean');
}

/** The method embeds the import grammar, never the trusted history-mint grammar. */
function recipe(value: unknown, maximum: number): AutomationRecipe | null {
  const v = readExactDataRecord(value, { required: ['id', 'name', 'description', 'loop', 'tags', 'steps'], optional: ['parameters'] });
  const steps = v ? readDenseDataArray(v.steps, maximum) : null;
  const tags = v ? readDenseDataArray(v.tags, 32) : null;
  const parameters = v?.parameters === undefined ? [] : readDenseDataArray(v.parameters, 8);
  if (!v || !steps || !tags || !parameters || parameters.some(p => !readExactDataRecord(p, { required: ['id', 'label'], optional: ['defaultValue', 'description', 'required'] }))) return null;
  const fields: Record<string, readonly string[]> = {
    'apply-photo-action': ['type', 'action'], 'apply-look-preset': ['type', 'presetId'], 'apply-layer-style-preset': ['type', 'presetId'], 'apply-text-style-preset': ['type', 'presetId'],
    'add-text-layer': ['type', 'text'], 'set-foreground-color': ['type', 'color'], 'set-background-color': ['type', 'color'],
    'resize-canvas': ['type', 'width', 'height', 'anchor'], 'isolate-subject': ['type'], 'fit-to-window': ['type'], 'export': ['type', 'export'], 'operator-note': ['type', 'note'],
  };
  for (const step of steps) {
    const keys = step && typeof step === 'object' ? Object.getOwnPropertyNames(step) : [];
    const head = readExactDataRecord(step, { required: ['type'], optional: keys.filter(k => k !== 'type') });
    const allowed = typeof head?.type === 'string' && Object.hasOwn(fields, head.type) ? fields[head.type] : null;
    if (!allowed || !readExactDataRecord(step, { required: ['type'], optional: allowed.filter(k => k !== 'type') })) return null;
    if (head?.type === 'add-text-layer' && !readExactDataRecord(head.text, { required: ['content'], optional: ['align', 'bold', 'color', 'fontSize', 'italic', 'name', 'position'] })) return null;
    if (head?.type === 'export' && !readExactDataRecord(head.export, { required: ['fileSuffix', 'format'], optional: ['resize', 'preset', 'metadataPolicy', 'background', 'quality', 'scale'] })) return null;
  }
  return parseAutomationRecipeJson(JSON.stringify(value)).recipe;
}

export function parseGeneralImageMethodRecipeArtifact(value: unknown, parameters: readonly GeneralImageMethodParameter[]): GeneralImageMethodRecipeArtifact | null {
  try {
    canonicalStableJson(value, GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET);
    return parseArtifact(value, parameters);
  } catch { return null; }
}

function parseArtifact(value: unknown, parameters: readonly GeneralImageMethodParameter[]): GeneralImageMethodRecipeArtifact | null {
  const v = readExactDataRecord(value, {
    required: ['kind', 'execution', 'capabilityRevision', 'referenceProfileDigest', 'targetProfile', 'limits', 'helpers', 'recipe', 'checks', 'onCheckFailure'],
    optional: ['subjectPrompt', 'logos', 'maxEnlargement', 'whenTooSmall', 'keepSizeMinFill', 'marginText', 'capabilities'],
  });
  if (!v || (v.subjectPrompt !== undefined && v.subjectPrompt !== null && !isProductSubjectPrompt(v.subjectPrompt))
    || (v.logos !== undefined && !validLogos(v.logos))
    || (v.maxEnlargement !== undefined && !number(v.maxEnlargement, MARK_LIMIT.minEnlargement, MARK_LIMIT.maxEnlargement))
    || (v.whenTooSmall !== undefined && !oneOf(v.whenTooSmall, ['needs-check', 'keep-size']))
    || (v.keepSizeMinFill !== undefined && !number(v.keepSizeMinFill, MARK_LIMIT.minKeepSizeMinFill, MARK_LIMIT.maxKeepSizeMinFill))
    || (v.marginText !== undefined && !validMarginText(v.marginText))
    || (v.capabilities !== undefined && !validCapabilities(v.capabilities))
    || v.kind !== 'recipe' || v.execution !== 'device-local' || !revision(v.capabilityRevision) || v.onCheckFailure !== 'needs-check'
    || !(v.referenceProfileDigest === null || hash(v.referenceProfileDigest))) return null;
  const limits = readExactDataRecord(v.limits, { required: ['steps', 'pixels', 'bytes', 'memoryBytes', 'checks', 'milliseconds'] });
  if (!limits || !integer(limits.steps, LIMIT.steps) || !integer(limits.pixels, LIMIT.pixels) || !integer(limits.bytes, LIMIT.bytes) || !integer(limits.memoryBytes, LIMIT.memoryBytes) || !integer(limits.checks, LIMIT.checks) || !integer(limits.milliseconds, LIMIT.milliseconds)) return null;
  const target = readExactDataRecord(v.targetProfile, { required: ['width', 'height', 'background', 'tone', 'shadow'] });
  if (!target || !integer(target.width, 16384) || !integer(target.height, 16384) || target.width * target.height > limits.pixels || typeof target.background !== 'string' || !/^#[a-fA-F0-9]{6}$/.test(target.background) || !oneOf(target.shadow, ['keep', 'remove', 'add'])) return null;
  const preserve = readExactDataRecord(target.tone, { required: ['mode'] });
  const reference = readExactDataRecord(target.tone, { required: ['mode', 'evidence', 'linearRgb', 'luminance'], optional: ['photoId'] });
  const projectReference = reference?.evidence === 'project-photo';
  const rgb = reference ? readDenseDataArray(reference.linearRgb, 3) : null;
  const validRgb = projectReference && reference.linearRgb === null
    || rgb?.length === 3 && rgb.every(channel => number(channel, 0, 1));
  if (preserve?.mode === 'preserve' ? v.referenceProfileDigest !== null : !reference || reference.mode !== 'reference' || !oneOf(reference.evidence, ['same-product', 'neutral-reference', 'project-photo']) || !validRgb || !number(reference.luminance, 0, 1) || !hash(v.referenceProfileDigest)) return null;
  if (projectReference ? typeof reference.photoId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(reference.photoId)
    || rgb !== null && !rgb.some(channel => typeof channel === 'number' && channel > 0) || reference.luminance === 0
    : reference && Object.hasOwn(reference, 'photoId')) return null;
  const helpers = readDenseDataArray(v.helpers, LIMIT.helpers);
  const checks = readDenseDataArray(v.checks, limits.checks);
  const fixedRecipe = recipe(v.recipe, limits.steps);
  if (!helpers?.length || !checks?.length || !fixedRecipe || helpers.length + fixedRecipe.steps.length > limits.steps) return null;
  let hasProjectToneHelper = false;
  for (const helper of helpers) {
    const h = readExactDataRecord(helper, { required: ['op', 'revision', 'digest'], optional: ['measurement', 'policy', 'minimumConfidence', 'margin', 'edgeClipped', 'mode', 'preserve', 'profileDigest', 'evidence', 'maximumEv'] });
    if (!h || typeof h.op !== 'string' || !hash(h.digest) || !revision(h.revision)) return null;
    let fields: readonly string[];
    switch (h.op) {
      case 'measure-source': fields = ['measurement']; if (!oneOf(h.measurement, ['subject-bounds', 'background', 'tone'])) return null; break;
      case 'subject-evidence': fields = ['policy']; if (!oneOf(h.policy, ['plain-or-admitted-matte', 'admitted-matte'])) return null; break;
      case 'cutout-subject': fields = ['policy', 'minimumConfidence']; if (h.policy !== 'admitted-matte' || !numericBinding(h.minimumConfidence, parameters, 0, 1)) return null; break;
      case 'frame-subject': fields = ['margin']; if (!numericBinding(h.margin, parameters, 0, 0.45) || (Object.hasOwn(h, 'edgeClipped') && !oneOf(h.edgeClipped, ['needs-check', 'anchor-flush']))) return null; break;
      case 'background-fill': fields = ['mode']; if (h.mode !== 'plain-or-admitted-matte') return null; break;
      case 'shadow': fields = ['preserve']; if (!booleanBinding(h.preserve, parameters)) return null; break;
      case 'reference-tone':
        fields = ['profileDigest', 'evidence', 'maximumEv'];
        if (!hash(h.profileDigest) || h.profileDigest !== v.referenceProfileDigest || !reference || h.evidence !== reference.evidence
          || !numericBinding(h.maximumEv, parameters, 0, projectReference ? PROJECT_REFERENCE_MAX_EV : 2)
          || projectReference && (typeof h.maximumEv !== 'number' || hasProjectToneHelper)) return null;
        hasProjectToneHelper = projectReference;
        break;
      default: return null;
    }
    if (!readExactDataRecord(helper, { required: ['op', 'revision', 'digest', ...fields], optional: h.op === 'frame-subject' ? ['edgeClipped'] : [] })) return null;
  }
  if (projectReference && !hasProjectToneHelper) return null;
  const metrics = new Set<string>();
  for (const check of checks) {
    const c = readExactDataRecord(check, { required: ['metric', 'revision', 'digest', 'scope', 'unit', 'required'], optional: ['tolerance', 'maximum'] });
    if (!c || typeof c.metric !== 'string' || metrics.has(c.metric) || !hash(c.digest) || !revision(c.revision) || typeof c.required !== 'boolean') return null;
    if (projectReference && c.metric === 'tone-clipping' && (c.maximum !== 0 || !c.required)) return null;
    metrics.add(c.metric);
    let field: 'tolerance' | 'maximum' | null;
    switch (c.metric) {
      case 'subject-position': case 'subject-fill': field = 'tolerance'; if (c.scope !== 'subject' || c.unit !== 'fraction' || !numericBinding(c.tolerance, parameters, 0, 1)) return null; break;
      case 'background-evenness': case 'background-residual': field = 'maximum'; if (c.scope !== 'background' || c.unit !== 'channel-rms' || !numericBinding(c.maximum, parameters, 0, 255)) return null; break;
      case 'tone-clipping': case 'source-preservation': field = 'maximum'; if (c.scope !== (c.metric === 'tone-clipping' ? 'output' : 'subject') || c.unit !== 'fraction' || !numericBinding(c.maximum, parameters, 0, 1)) return null; break;
      case 'output-size': field = null; if (c.scope !== 'output' || c.unit !== 'pixels') return null; break;
      default: return null;
    }
    if (!readExactDataRecord(check, { required: ['metric', 'revision', 'digest', 'scope', 'unit', 'required', ...(field ? [field] : [])] })) return null;
  }
  if (projectReference && !metrics.has('tone-clipping')) return null;
  // Detach the validated JSON so later caller mutations cannot rewrite a stored contract.
  const detached = JSON.parse(canonicalStableJson(value, GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET)) as GeneralImageMethodRecipeArtifact & { subjectPrompt?: string | null };
  // A structured-output author answers null for "no prompt"; the stored method simply has none, so its digest is unchanged.
  // Similarly, canonicalize `enabled: true` on capability bindings to omitted so existing looks keep identical digests.
  const { subjectPrompt, capabilities, ...rest } = detached;
  const normalizedCapabilities = capabilities?.map(cap => {
    if (cap.enabled !== true) return cap;
    const { enabled: _enabled, ...withoutEnabled } = cap;
    return withoutEnabled;
  });
  return {
    ...rest,
    recipe: fixedRecipe,
    ...(subjectPrompt ? { subjectPrompt } : {}),
    ...(normalizedCapabilities ? { capabilities: normalizedCapabilities } : {}),
  };
}
