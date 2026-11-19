/**
 * Closed, versioned contract and bounded untrusted parser for `project-capability-v1`.
 *
 * Untrusted model or imported JSON enters through `parseCapabilityDefinition`, which bounds
 * structural depth, node count, string length, and UTF-8 size before inspecting fields, rejects
 * unknown keys or property getters via `readExactDataRecord`, checks hard resource ceilings, and
 * verifies both `sourceDigest` and `contentDigest` fail-closed. Output buffers returning from a
 * Worker pass through `validateCapabilityOutput` before any caller inspects their contents.
 *
 * Fail direction: any malformed field, out-of-range limit, mismatched stage/kind pair, or digest
 * mismatch returns `null` from the parser and `{ ok: false }` from output validation.
 *
 * Pointer: `src/lib/automation/generalImage/methodRecipeProtocol.ts` follows the same exact-data
 * parser discipline for saved device-local look artifacts.
 */
import { canonicalStableJson, type CanonicalJsonBudget } from '@/lib/automation/core/canonicalJson';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';

export const PROJECT_CAPABILITY_SCHEMA = 'project-capability-v1' as const;
export const CAPABILITY_RUNTIME_ID = 'capability-js-v1' as const;
export const CAPABILITY_STD_REVISION_V1 = 'capability-std-v1' as const;
export const CAPABILITY_STD_REVISION_V2 = 'capability-std-v2' as const;
export const CAPABILITY_STD_REVISION = CAPABILITY_STD_REVISION_V2;
export type CapabilityStdRevision = typeof CAPABILITY_STD_REVISION_V1 | typeof CAPABILITY_STD_REVISION_V2;
export const CAPABILITY_SOURCE_DIGEST_DOMAIN = 'project-capability-source-v1' as const;

export function isSupportedCapabilityStdRevision(value: unknown): value is CapabilityStdRevision {
  return value === CAPABILITY_STD_REVISION_V1 || value === CAPABILITY_STD_REVISION_V2;
}

export type CapabilityStage = 'pre-subject' | 'post-subject' | 'pre-check';
export type CapabilityInputKind = 'photo-rgba8' | 'photo-and-set-summary';
export type CapabilityOutputKind = 'exclusion-mask' | 'subject-mask' | 'measurement' | 'verdict';
export type CapabilityRegionScope = 'corners' | 'border-band' | 'exterior-only' | 'full-frame';

export interface CapabilityRegionBound {
  readonly scope: CapabilityRegionScope;
  readonly maxChangedFraction: number;
}

export interface CapabilityMeasurementSpec {
  readonly count: number;
  readonly min: number;
  readonly max: number;
}

export interface CapabilityLimits {
  readonly maxCodeBytes: number;
  readonly maxMemoryBytes: number;
  readonly maxFuel: number;
  readonly maxMilliseconds: number;
}

interface CapabilitySelfTestBase {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly rgba: readonly number[];
  readonly setSummary?: readonly number[];
}

export interface CapabilityMaskSelfTest extends CapabilitySelfTestBase {
  readonly expectNonZeroMin: number;
  readonly expectNonZeroMax: number;
  readonly mustStayZeroIndices?: readonly number[];
  readonly mustMaskIndices?: readonly number[];
}

export interface CapabilityMeasurementSelfTest extends CapabilitySelfTestBase {
  readonly expectMin: readonly number[];
  readonly expectMax: readonly number[];
}

export interface CapabilityVerdictSelfTest extends CapabilitySelfTestBase {
  readonly expectPass: 0 | 1;
  readonly expectReasonCode?: number;
}

export type CapabilitySelfTest =
  | CapabilityMaskSelfTest
  | CapabilityMeasurementSelfTest
  | CapabilityVerdictSelfTest;

export interface CapabilityDefinition {
  readonly schema: typeof PROJECT_CAPABILITY_SCHEMA;
  readonly capabilityId: string;
  readonly version: number;
  readonly name: string;
  readonly description: string;
  readonly runtime: typeof CAPABILITY_RUNTIME_ID;
  readonly stdRevision: CapabilityStdRevision;
  readonly stage: CapabilityStage;
  readonly inputKind: CapabilityInputKind;
  readonly outputKind: CapabilityOutputKind;
  readonly regionBound?: CapabilityRegionBound;
  readonly measurementSpec?: CapabilityMeasurementSpec;
  readonly limits: CapabilityLimits;
  readonly setReducerSource?: string;
  readonly source: string;
  readonly sourceDigest: string;
  readonly selfTests: readonly CapabilitySelfTest[];
  readonly setSummaryDigest?: string | null;
  readonly contentDigest: string;
}

export type CapabilityDefinitionInput = Omit<CapabilityDefinition, 'sourceDigest' | 'contentDigest'>;

/** Closed plain-English table for `verdict` capabilities so untrusted code never emits UI text. */
export const CAPABILITY_VERDICT_REASONS = Object.freeze([
  'Passed check.',
  'Line diagram or dimension chart.',
  'Kit with several separate parts.',
  'Sheet of labels or repeated items.',
  'Full-room or installed scene.',
  'Promotional graphic or text banner.',
  'Cropped product missing an edge.',
  'Heavy watermark over the product.',
  'Low contrast against the background.',
  'Severe glare or reflection on the product.',
  'Blurry or low-detail source photo.',
  'Colour swatch or material grid.',
  'Packaging box instead of the bare product.',
  'Multiple products shown side by side.',
  'Placeholder or blank image.',
  'Needs manual review before applying the look.',
] as const);

export const CAPABILITY_HARD_CEILINGS = Object.freeze({
  maxCodeBytes: 16_384,
  maxMemoryBytes: 96 * 1024 * 1024,
  maxMemoryBytesSmallInput: 64 * 1024 * 1024,
  largeInputMemoryThresholdPixels: 4_000_000,
  minMemoryBytes: 1_024,
  baseMemoryFloorBytes: 4 * 1024 * 1024,
  maxMemoryPerInputByte: 8,
  maxFuel: 60_000_000,
  minFuel: 1_000,
  maxMilliseconds: 1_000,
  minMilliseconds: 10,
  maxSetSummaryBytes: 262_144,
  maxSelfTests: 8,
  maxSelfTestEdge: 64,
  maxSelfTestSummaryBytes: 32_768,
  maxSelfTestIndexAssertions: 256,
  maxInputDimension: 16_384,
  maxInputPixels: 64_000_000,
  maxMeasurementCount: 16,
  maxMeasurementMagnitude: 1_000_000_000,
  minChangedFraction: 0.001,
  maxChangedFraction: 0.25,
  maxExclusionChangedFraction: 0.25,
  maxSubjectChangedFraction: 0.80,
  maxUntrustedJsonBytes: 1_048_576,
});

export function maxChangedFractionForOutputKind(
  outputKind: 'exclusion-mask' | 'subject-mask',
): number {
  return outputKind === 'subject-mask'
    ? CAPABILITY_HARD_CEILINGS.maxSubjectChangedFraction
    : CAPABILITY_HARD_CEILINGS.maxExclusionChangedFraction;
}

export const CAPABILITY_JSON_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: 10,
  maxNodes: 300_000,
  maxStringCodeUnits: 48_000,
  maxUtf8Bytes: CAPABILITY_HARD_CEILINGS.maxUntrustedJsonBytes,
});

const textEncoder = new TextEncoder();

export function utf8ByteLength(value: string): number {
  return textEncoder.encode(value).byteLength;
}

// FIPS 180-4 round constants for synchronous, zero-dependency SHA-256 in browser and Node.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256BytesSync(input: Uint8Array, domain?: string): string {
  let bytes = input;
  if (domain !== undefined) {
    if (domain.includes('\u0000')) throw new TypeError('SHA-256 digest domains cannot contain NUL.');
    const prefix = textEncoder.encode(`${domain}\u0000`);
    const combined = new Uint8Array(prefix.length + input.length);
    combined.set(prefix);
    combined.set(input, prefix.length);
    bytes = combined;
  }

  const len = bytes.length;
  const totalBlocks = (((len + 9 + 63) >> 6) << 6);
  const padded = new Uint8Array(totalBlocks);
  padded.set(bytes);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  const bitLenHi = Math.floor(len / 0x20000000);
  const bitLenLo = (len << 3) >>> 0;
  view.setUint32(totalBlocks - 8, bitLenHi, false);
  view.setUint32(totalBlocks - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < totalBlocks; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => (word >>> 0).toString(16).padStart(8, '0'))
    .join('');
}

export function sha256Utf8Sync(text: string, domain?: string): string {
  return sha256BytesSync(textEncoder.encode(text), domain);
}

/** Memory allowed for one Worker call scales with input size: 64 MiB ceiling up to 4 MP, 96 MiB above. */
export function effectiveCapabilityMemoryBytes(
  declaredMaxMemoryBytes: number,
  inputByteLength: number,
  inputPixels?: number,
): number {
  const safeInput = Number.isSafeInteger(inputByteLength) && inputByteLength >= 0 ? inputByteLength : 0;
  const safePixels = inputPixels !== undefined && Number.isSafeInteger(inputPixels) && inputPixels >= 0
    ? inputPixels
    : Math.floor(safeInput / 4);
  const hardCeiling = safePixels > CAPABILITY_HARD_CEILINGS.largeInputMemoryThresholdPixels
    ? CAPABILITY_HARD_CEILINGS.maxMemoryBytes
    : CAPABILITY_HARD_CEILINGS.maxMemoryBytesSmallInput;
  const inputProportional = CAPABILITY_HARD_CEILINGS.baseMemoryFloorBytes
    + safeInput * CAPABILITY_HARD_CEILINGS.maxMemoryPerInputByte;
  return Math.min(
    declaredMaxMemoryBytes,
    hardCeiling,
    inputProportional,
  );
}

export function computeCapabilitySourceDigest(input: {
  readonly runtime: typeof CAPABILITY_RUNTIME_ID;
  readonly stdRevision: CapabilityStdRevision;
  readonly source: string;
  readonly setReducerSource?: string;
}): string {
  const payload = canonicalStableJson(
    {
      runtime: input.runtime,
      stdRevision: input.stdRevision,
      source: input.source,
      ...(input.setReducerSource !== undefined ? { setReducerSource: input.setReducerSource } : {}),
    },
    CAPABILITY_JSON_BUDGET,
  );
  return sha256Utf8Sync(payload, CAPABILITY_SOURCE_DIGEST_DOMAIN);
}

export function computeCapabilityDigest(defWithoutContentDigest: Omit<CapabilityDefinition, 'contentDigest'>): string {
  const plain: Record<string, unknown> = {
    schema: defWithoutContentDigest.schema,
    capabilityId: defWithoutContentDigest.capabilityId,
    version: defWithoutContentDigest.version,
    name: defWithoutContentDigest.name,
    description: defWithoutContentDigest.description,
    runtime: defWithoutContentDigest.runtime,
    stdRevision: defWithoutContentDigest.stdRevision,
    stage: defWithoutContentDigest.stage,
    inputKind: defWithoutContentDigest.inputKind,
    outputKind: defWithoutContentDigest.outputKind,
    limits: { ...defWithoutContentDigest.limits },
    source: defWithoutContentDigest.source,
    sourceDigest: defWithoutContentDigest.sourceDigest,
    selfTests: defWithoutContentDigest.selfTests.map(cloneSelfTestToPlain),
    ...(defWithoutContentDigest.regionBound !== undefined
      ? { regionBound: { ...defWithoutContentDigest.regionBound } }
      : {}),
    ...(defWithoutContentDigest.measurementSpec !== undefined
      ? { measurementSpec: { ...defWithoutContentDigest.measurementSpec } }
      : {}),
    ...(defWithoutContentDigest.setReducerSource !== undefined
      ? { setReducerSource: defWithoutContentDigest.setReducerSource }
      : {}),
    ...(defWithoutContentDigest.setSummaryDigest !== undefined
      ? { setSummaryDigest: defWithoutContentDigest.setSummaryDigest }
      : {}),
  };
  const payload = canonicalStableJson(plain, CAPABILITY_JSON_BUDGET);
  return sha256Utf8Sync(payload, PROJECT_CAPABILITY_SCHEMA);
}

function cloneSelfTestToPlain(test: CapabilitySelfTest): Record<string, unknown> {
  const base: Record<string, unknown> = {
    name: test.name,
    width: test.width,
    height: test.height,
    rgba: Array.from(test.rgba),
    ...(test.setSummary !== undefined ? { setSummary: Array.from(test.setSummary) } : {}),
  };
  if ('expectNonZeroMin' in test) {
    return {
      ...base,
      expectNonZeroMin: test.expectNonZeroMin,
      expectNonZeroMax: test.expectNonZeroMax,
      ...(test.mustStayZeroIndices !== undefined ? { mustStayZeroIndices: Array.from(test.mustStayZeroIndices) } : {}),
      ...(test.mustMaskIndices !== undefined ? { mustMaskIndices: Array.from(test.mustMaskIndices) } : {}),
    };
  }
  if ('expectMin' in test) {
    return {
      ...base,
      expectMin: Array.from(test.expectMin),
      expectMax: Array.from(test.expectMax),
    };
  }
  return {
    ...base,
    expectPass: test.expectPass,
    ...(test.expectReasonCode !== undefined ? { expectReasonCode: test.expectReasonCode } : {}),
  };
}

const isSha256Hex = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const isCapabilityId = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$/.test(v);
const isPlainSingleLine = (v: unknown, maxLen: number): v is string =>
  typeof v === 'string'
  && v.length >= 1
  && v.length <= maxLen
  && v.trim() === v
  && !/[\u0000-\u001f\u007f]/.test(v);
const isSafeIntInRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const isFiniteInRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const isByte = (v: unknown): v is number => isSafeIntInRange(v, 0, 255);

function parseByteList(value: unknown, exactOrMaxLength: number, exact: boolean): readonly number[] | null {
  const arr = readDenseDataArray(value, exactOrMaxLength);
  if (!arr || (exact && arr.length !== exactOrMaxLength)) return null;
  const out: number[] = new Array<number>(arr.length);
  for (let i = 0; i < arr.length; i += 1) {
    const item = arr[i];
    if (!isByte(item)) return null;
    out[i] = item;
  }
  return Object.freeze(out);
}

function parseIndexList(value: unknown, pixelCount: number): readonly number[] | null {
  const arr = readDenseDataArray(value, CAPABILITY_HARD_CEILINGS.maxSelfTestIndexAssertions);
  if (!arr) return null;
  const out: number[] = new Array<number>(arr.length);
  for (let i = 0; i < arr.length; i += 1) {
    const idx = arr[i];
    if (!isSafeIntInRange(idx, 0, pixelCount - 1)) return null;
    out[i] = idx;
  }
  return Object.freeze(out);
}

function parseSelfTest(
  value: unknown,
  inputKind: CapabilityInputKind,
  outputKind: CapabilityOutputKind,
  measurementSpec: CapabilityMeasurementSpec | undefined,
): CapabilitySelfTest | null {
  if (outputKind === 'exclusion-mask' || outputKind === 'subject-mask') {
    const rec = readExactDataRecord(value, {
      required: ['name', 'width', 'height', 'rgba', 'expectNonZeroMin', 'expectNonZeroMax'],
      optional: ['setSummary', 'mustStayZeroIndices', 'mustMaskIndices'],
    });
    if (!rec || !isPlainSingleLine(rec.name, 80)) return null;
    if (!isSafeIntInRange(rec.width, 1, CAPABILITY_HARD_CEILINGS.maxSelfTestEdge)) return null;
    if (!isSafeIntInRange(rec.height, 1, CAPABILITY_HARD_CEILINGS.maxSelfTestEdge)) return null;
    const pixels = rec.width * rec.height;
    const rgba = parseByteList(rec.rgba, pixels * 4, true);
    if (!rgba) return null;
    if (rec.setSummary !== undefined && inputKind !== 'photo-and-set-summary') return null;
    const setSummary = rec.setSummary !== undefined
      ? parseByteList(rec.setSummary, CAPABILITY_HARD_CEILINGS.maxSelfTestSummaryBytes, false)
      : undefined;
    if (setSummary === null) return null;
    if (!isSafeIntInRange(rec.expectNonZeroMin, 0, pixels)) return null;
    if (!isSafeIntInRange(rec.expectNonZeroMax, rec.expectNonZeroMin, pixels)) return null;
    const mustStayZeroIndices = rec.mustStayZeroIndices !== undefined
      ? parseIndexList(rec.mustStayZeroIndices, pixels)
      : undefined;
    if (mustStayZeroIndices === null) return null;
    const mustMaskIndices = rec.mustMaskIndices !== undefined
      ? parseIndexList(rec.mustMaskIndices, pixels)
      : undefined;
    if (mustMaskIndices === null) return null;
    if (mustStayZeroIndices && mustMaskIndices) {
      const zeroSet = new Set(mustStayZeroIndices);
      for (let i = 0; i < mustMaskIndices.length; i += 1) {
        if (zeroSet.has(mustMaskIndices[i]!)) return null;
      }
    }
    return Object.freeze({
      name: rec.name,
      width: rec.width,
      height: rec.height,
      rgba,
      expectNonZeroMin: rec.expectNonZeroMin,
      expectNonZeroMax: rec.expectNonZeroMax,
      ...(setSummary !== undefined ? { setSummary } : {}),
      ...(mustStayZeroIndices !== undefined ? { mustStayZeroIndices } : {}),
      ...(mustMaskIndices !== undefined ? { mustMaskIndices } : {}),
    });
  }

  if (outputKind === 'measurement') {
    if (!measurementSpec) return null;
    const rec = readExactDataRecord(value, {
      required: ['name', 'width', 'height', 'rgba', 'expectMin', 'expectMax'],
      optional: ['setSummary'],
    });
    if (!rec || !isPlainSingleLine(rec.name, 80)) return null;
    if (!isSafeIntInRange(rec.width, 1, CAPABILITY_HARD_CEILINGS.maxSelfTestEdge)) return null;
    if (!isSafeIntInRange(rec.height, 1, CAPABILITY_HARD_CEILINGS.maxSelfTestEdge)) return null;
    const rgba = parseByteList(rec.rgba, rec.width * rec.height * 4, true);
    if (!rgba) return null;
    if (rec.setSummary !== undefined && inputKind !== 'photo-and-set-summary') return null;
    const setSummary = rec.setSummary !== undefined
      ? parseByteList(rec.setSummary, CAPABILITY_HARD_CEILINGS.maxSelfTestSummaryBytes, false)
      : undefined;
    if (setSummary === null) return null;
    const minArr = readDenseDataArray(rec.expectMin, measurementSpec.count);
    const maxArr = readDenseDataArray(rec.expectMax, measurementSpec.count);
    if (!minArr || !maxArr || minArr.length !== measurementSpec.count || maxArr.length !== measurementSpec.count) {
      return null;
    }
    const expectMin: number[] = [];
    const expectMax: number[] = [];
    for (let i = 0; i < measurementSpec.count; i += 1) {
      const lo = minArr[i];
      const hi = maxArr[i];
      if (!isFiniteInRange(lo, measurementSpec.min, measurementSpec.max)) return null;
      if (!isFiniteInRange(hi, lo, measurementSpec.max)) return null;
      expectMin.push(lo);
      expectMax.push(hi);
    }
    return Object.freeze({
      name: rec.name,
      width: rec.width,
      height: rec.height,
      rgba,
      expectMin: Object.freeze(expectMin),
      expectMax: Object.freeze(expectMax),
      ...(setSummary !== undefined ? { setSummary } : {}),
    });
  }

  const rec = readExactDataRecord(value, {
    required: ['name', 'width', 'height', 'rgba', 'expectPass'],
    optional: ['setSummary', 'expectReasonCode'],
  });
  if (!rec || !isPlainSingleLine(rec.name, 80)) return null;
  if (!isSafeIntInRange(rec.width, 1, CAPABILITY_HARD_CEILINGS.maxSelfTestEdge)) return null;
  if (!isSafeIntInRange(rec.height, 1, CAPABILITY_HARD_CEILINGS.maxSelfTestEdge)) return null;
  const rgba = parseByteList(rec.rgba, rec.width * rec.height * 4, true);
  if (!rgba) return null;
  if (rec.setSummary !== undefined && inputKind !== 'photo-and-set-summary') return null;
  const setSummary = rec.setSummary !== undefined
    ? parseByteList(rec.setSummary, CAPABILITY_HARD_CEILINGS.maxSelfTestSummaryBytes, false)
    : undefined;
  if (setSummary === null) return null;
  if (rec.expectPass !== 0 && rec.expectPass !== 1) return null;
  if (rec.expectReasonCode !== undefined) {
    if (!isSafeIntInRange(rec.expectReasonCode, 0, CAPABILITY_VERDICT_REASONS.length - 1)) return null;
    if (rec.expectPass === 1 && rec.expectReasonCode !== 0) return null;
  }
  return Object.freeze({
    name: rec.name,
    width: rec.width,
    height: rec.height,
    rgba,
    expectPass: rec.expectPass,
    ...(setSummary !== undefined ? { setSummary } : {}),
    ...(rec.expectReasonCode !== undefined ? { expectReasonCode: rec.expectReasonCode } : {}),
  });
}

function validStageOutputPair(stage: unknown, outputKind: unknown): stage is CapabilityStage {
  if (outputKind === 'exclusion-mask') return stage === 'pre-subject';
  if (outputKind === 'subject-mask') return stage === 'post-subject';
  if (outputKind === 'measurement' || outputKind === 'verdict') return stage === 'pre-check';
  return false;
}

const verifiedSavedEmptySelfTestDefs = new WeakSet<CapabilityDefinition>();

function parseCapabilityDefinitionCore(
  value: unknown,
  allowEmptySelfTests: boolean,
): CapabilityDefinition | null {
  try {
    canonicalStableJson(value, CAPABILITY_JSON_BUDGET);
  } catch {
    return null;
  }

  const rec = readExactDataRecord(value, {
    required: [
      'schema', 'capabilityId', 'version', 'name', 'description',
      'runtime', 'stdRevision', 'stage', 'inputKind', 'outputKind',
      'limits', 'source', 'sourceDigest', 'selfTests', 'contentDigest',
    ],
    optional: ['regionBound', 'measurementSpec', 'setReducerSource', 'setSummaryDigest'],
  });
  if (!rec) return null;
  if (rec.schema !== PROJECT_CAPABILITY_SCHEMA) return null;
  if (!isCapabilityId(rec.capabilityId)) return null;
  if (!isSafeIntInRange(rec.version, 1, 1_000_000)) return null;
  if (!isPlainSingleLine(rec.name, 60)) return null;
  if (!isPlainSingleLine(rec.description, 160)) return null;
  if (rec.runtime !== CAPABILITY_RUNTIME_ID) return null;
  if (!isSupportedCapabilityStdRevision(rec.stdRevision)) return null;
  if (rec.inputKind !== 'photo-rgba8' && rec.inputKind !== 'photo-and-set-summary') return null;
  if (
    rec.outputKind !== 'exclusion-mask'
    && rec.outputKind !== 'subject-mask'
    && rec.outputKind !== 'measurement'
    && rec.outputKind !== 'verdict'
  ) {
    return null;
  }
  if (!validStageOutputPair(rec.stage, rec.outputKind)) return null;
  if (!isSha256Hex(rec.sourceDigest) || !isSha256Hex(rec.contentDigest)) return null;

  const limitsRec = readExactDataRecord(rec.limits, {
    required: ['maxCodeBytes', 'maxMemoryBytes', 'maxFuel', 'maxMilliseconds'],
  });
  if (!limitsRec) return null;
  if (!isSafeIntInRange(limitsRec.maxCodeBytes, 1, CAPABILITY_HARD_CEILINGS.maxCodeBytes)) return null;
  if (!isSafeIntInRange(limitsRec.maxMemoryBytes, CAPABILITY_HARD_CEILINGS.minMemoryBytes, CAPABILITY_HARD_CEILINGS.maxMemoryBytes)) return null;
  if (!isSafeIntInRange(limitsRec.maxFuel, CAPABILITY_HARD_CEILINGS.minFuel, CAPABILITY_HARD_CEILINGS.maxFuel)) return null;
  if (!isSafeIntInRange(limitsRec.maxMilliseconds, CAPABILITY_HARD_CEILINGS.minMilliseconds, CAPABILITY_HARD_CEILINGS.maxMilliseconds)) return null;
  const limits: CapabilityLimits = Object.freeze({
    maxCodeBytes: limitsRec.maxCodeBytes,
    maxMemoryBytes: limitsRec.maxMemoryBytes,
    maxFuel: limitsRec.maxFuel,
    maxMilliseconds: limitsRec.maxMilliseconds,
  });

  if (typeof rec.source !== 'string' || rec.source.trim().length === 0) return null;
  let setReducerSource: string | undefined;
  let setSummaryDigest: string | null | undefined;
  if (rec.inputKind === 'photo-and-set-summary') {
    if (typeof rec.setReducerSource !== 'string' || rec.setReducerSource.trim().length === 0) return null;
    setReducerSource = rec.setReducerSource;
    if (rec.setSummaryDigest !== undefined && rec.setSummaryDigest !== null && !isSha256Hex(rec.setSummaryDigest)) {
      return null;
    }
    setSummaryDigest = rec.setSummaryDigest;
  } else {
    if (rec.setReducerSource !== undefined || rec.setSummaryDigest !== undefined) return null;
  }

  const totalCodeBytes = utf8ByteLength(rec.source) + (setReducerSource ? utf8ByteLength(setReducerSource) : 0);
  if (totalCodeBytes > limits.maxCodeBytes) return null;

  const isMask = rec.outputKind === 'exclusion-mask' || rec.outputKind === 'subject-mask';
  let regionBound: CapabilityRegionBound | undefined;
  if (isMask) {
    const rb = readExactDataRecord(rec.regionBound, { required: ['scope', 'maxChangedFraction'] });
    if (!rb) return null;
    if (
      rb.scope !== 'corners'
      && rb.scope !== 'border-band'
      && rb.scope !== 'exterior-only'
      && rb.scope !== 'full-frame'
    ) {
      return null;
    }
    const maxAllowedFraction = maxChangedFractionForOutputKind(
      rec.outputKind === 'subject-mask' ? 'subject-mask' : 'exclusion-mask',
    );
    if (
      !isFiniteInRange(
        rb.maxChangedFraction,
        CAPABILITY_HARD_CEILINGS.minChangedFraction,
        maxAllowedFraction,
      )
    ) {
      return null;
    }
    regionBound = Object.freeze({ scope: rb.scope, maxChangedFraction: rb.maxChangedFraction });
  } else if (rec.regionBound !== undefined) {
    return null;
  }

  let measurementSpec: CapabilityMeasurementSpec | undefined;
  if (rec.outputKind === 'measurement') {
    const ms = readExactDataRecord(rec.measurementSpec, { required: ['count', 'min', 'max'] });
    if (!ms) return null;
    if (!isSafeIntInRange(ms.count, 1, CAPABILITY_HARD_CEILINGS.maxMeasurementCount)) return null;
    if (
      !isFiniteInRange(
        ms.min,
        -CAPABILITY_HARD_CEILINGS.maxMeasurementMagnitude,
        CAPABILITY_HARD_CEILINGS.maxMeasurementMagnitude,
      )
    ) {
      return null;
    }
    if (!isFiniteInRange(ms.max, ms.min, CAPABILITY_HARD_CEILINGS.maxMeasurementMagnitude)) return null;
    measurementSpec = Object.freeze({ count: ms.count, min: ms.min, max: ms.max });
  } else if (rec.measurementSpec !== undefined) {
    return null;
  }

  const rawSelfTests = readDenseDataArray(rec.selfTests, CAPABILITY_HARD_CEILINGS.maxSelfTests);
  if (!rawSelfTests || (!allowEmptySelfTests && rawSelfTests.length < 1)) return null;
  const selfTests: CapabilitySelfTest[] = [];
  const names = new Set<string>();
  for (let i = 0; i < rawSelfTests.length; i += 1) {
    const parsedTest = parseSelfTest(rawSelfTests[i], rec.inputKind, rec.outputKind, measurementSpec);
    if (!parsedTest || names.has(parsedTest.name)) return null;
    names.add(parsedTest.name);
    selfTests.push(parsedTest);
  }

  const expectedSourceDigest = computeCapabilitySourceDigest({
    runtime: rec.runtime,
    stdRevision: rec.stdRevision,
    source: rec.source,
    ...(setReducerSource !== undefined ? { setReducerSource } : {}),
  });
  if (rec.sourceDigest !== expectedSourceDigest) return null;

  const withoutContentDigest: Omit<CapabilityDefinition, 'contentDigest'> = {
    schema: rec.schema,
    capabilityId: rec.capabilityId,
    version: rec.version,
    name: rec.name,
    description: rec.description,
    runtime: rec.runtime,
    stdRevision: rec.stdRevision,
    stage: rec.stage,
    inputKind: rec.inputKind,
    outputKind: rec.outputKind,
    limits,
    source: rec.source,
    sourceDigest: expectedSourceDigest,
    selfTests: Object.freeze(selfTests),
    ...(regionBound !== undefined ? { regionBound } : {}),
    ...(measurementSpec !== undefined ? { measurementSpec } : {}),
    ...(setReducerSource !== undefined ? { setReducerSource } : {}),
    ...(setSummaryDigest !== undefined ? { setSummaryDigest } : {}),
  };

  const expectedContentDigest = computeCapabilityDigest(withoutContentDigest);
  if (rec.contentDigest !== expectedContentDigest) return null;

  return Object.freeze({
    ...withoutContentDigest,
    contentDigest: expectedContentDigest,
  });
}

/**
 * Strict bounded parser for untrusted capability records. Returns a detached, frozen record or `null`.
 * Standalone definitions always require at least one self-test; empty `selfTests` are accepted only
 * for exact frozen definition objects minted by `verifyAndOpenSavedCapabilitySandbox` in the same
 * verified call path.
 */
export function parseCapabilityDefinition(value: unknown): CapabilityDefinition | null {
  const allowEmptySelfTests = typeof value === 'object'
    && value !== null
    && verifiedSavedEmptySelfTestDefs.has(value as CapabilityDefinition);
  return parseCapabilityDefinitionCore(value, allowEmptySelfTests);
}

/**
 * Internal seam used exclusively by `capabilityProof.ts` immediately after `verifyCapabilityProof`
 * succeeds in the same call path, allowing an already-verified saved capability to open a sandbox
 * without dummy placeholder self-tests. Guarded by `capabilityCompiler.policy.test.ts`.
 */
export function buildVerifiedSavedCapabilityDefinitionInternal(
  input: CapabilityDefinitionInput,
): CapabilityDefinition {
  const sourceDigest = computeCapabilitySourceDigest({
    runtime: input.runtime,
    stdRevision: input.stdRevision,
    source: input.source,
    ...(input.setReducerSource !== undefined ? { setReducerSource: input.setReducerSource } : {}),
  });
  const withoutContentDigest: Omit<CapabilityDefinition, 'contentDigest'> = {
    ...input,
    sourceDigest,
    selfTests: Object.freeze([]),
  };
  const contentDigest = computeCapabilityDigest(withoutContentDigest);
  const candidate = { ...withoutContentDigest, contentDigest };
  const validated = parseCapabilityDefinitionCore(candidate, true);
  if (!validated) {
    throw new Error(`Invalid verified capability definition '${input.capabilityId}'.`);
  }
  verifiedSavedEmptySelfTestDefs.add(validated);
  return validated;
}

/** Bounds raw JSON byte size before calling `JSON.parse`, then runs `parseCapabilityDefinition`. */
export function parseCapabilityDefinitionJson(jsonText: string): CapabilityDefinition | null {
  if (typeof jsonText !== 'string' || jsonText.length === 0) return null;
  if (utf8ByteLength(jsonText) > CAPABILITY_HARD_CEILINGS.maxUntrustedJsonBytes) return null;
  try {
    return parseCapabilityDefinition(JSON.parse(jsonText));
  } catch {
    return null;
  }
}

export function buildCapabilityDefinition(input: CapabilityDefinitionInput): CapabilityDefinition {
  const sourceDigest = computeCapabilitySourceDigest({
    runtime: input.runtime,
    stdRevision: input.stdRevision,
    source: input.source,
    ...(input.setReducerSource !== undefined ? { setReducerSource: input.setReducerSource } : {}),
  });
  const withoutContentDigest: Omit<CapabilityDefinition, 'contentDigest'> = {
    ...input,
    sourceDigest,
  };
  const contentDigest = computeCapabilityDigest(withoutContentDigest);
  const candidate = { ...withoutContentDigest, contentDigest };
  const validated = parseCapabilityDefinition(candidate);
  if (!validated) {
    throw new Error(`Invalid capability definition '${input.capabilityId}'.`);
  }
  return validated;
}

function exteriorConnectedComponentsValid(mask: Uint8Array, width: number, height: number): boolean {
  const n = width * height;
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  const bandX = Math.max(1, Math.ceil(width * 0.18));
  const bandY = Math.max(1, Math.ceil(height * 0.18));

  for (let i = 0; i < n; i += 1) {
    if (mask[i] === 0 || visited[i] !== 0) continue;
    visited[i] = 1;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    let touchesExterior = false;
    while (head < tail) {
      const cur = queue[head++]!;
      const cx = cur % width;
      const cy = (cur - cx) / width;
      if (cx < bandX || cx >= width - bandX || cy < bandY || cy >= height - bandY) {
        touchesExterior = true;
      }
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = cy + dy;
        if (ny < 0 || ny >= height) continue;
        const nrow = ny * width;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= width) continue;
          const ni = nrow + nx;
          if (mask[ni]! > 0 && visited[ni] === 0) {
            visited[ni] = 1;
            queue[tail++] = ni;
          }
        }
      }
    }
    if (!touchesExterior) return false;
  }
  return true;
}

export type MaskValidationResult =
  | { readonly ok: true; readonly nonZeroPixels: number; readonly changedFraction: number }
  | { readonly ok: false; readonly reason: string };

export function validateMaskOutput(
  mask: unknown,
  width: number,
  height: number,
  regionBound: CapabilityRegionBound,
  binaryOnly = true,
): MaskValidationResult {
  if (!(mask instanceof Uint8Array)) return { ok: false, reason: 'invalid-output-type' };
  if (!isSafeIntInRange(width, 1, CAPABILITY_HARD_CEILINGS.maxInputDimension)) {
    return { ok: false, reason: 'invalid-input-dimensions' };
  }
  if (!isSafeIntInRange(height, 1, CAPABILITY_HARD_CEILINGS.maxInputDimension)) {
    return { ok: false, reason: 'invalid-input-dimensions' };
  }
  const n = width * height;
  if (n > CAPABILITY_HARD_CEILINGS.maxInputPixels) return { ok: false, reason: 'invalid-input-dimensions' };
  if (mask.length !== n) return { ok: false, reason: 'invalid-output-shape' };

  let nonZero = 0;
  const cornerXLo = Math.ceil(width * 0.36);
  const cornerXHi = Math.floor(width * 0.64);
  const cornerYLo = Math.ceil(height * 0.18);
  const cornerYHi = Math.floor(height * 0.82);
  const borderXLo = Math.ceil(width * 0.20);
  const borderXHi = Math.floor(width * 0.80);
  const borderYLo = Math.ceil(height * 0.20);
  const borderYHi = Math.floor(height * 0.80);

  for (let y = 0; y < height; y += 1) {
    const inCornerY = y < cornerYLo || y >= cornerYHi;
    const inBorderY = y < borderYLo || y >= borderYHi;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const v = mask[row + x]!;
      if (binaryOnly && v !== 0 && v !== 255) {
        return { ok: false, reason: `invalid-mask-value: ${v} at (${x},${y})` };
      }
      if (v > 0) {
        nonZero += 1;
        if (regionBound.scope === 'corners') {
          const inCornerX = x < cornerXLo || x >= cornerXHi;
          if (!(inCornerX && inCornerY)) {
            return { ok: false, reason: `outside-declared-region: (${x},${y}) outside corners` };
          }
        } else if (regionBound.scope === 'border-band') {
          const inBorderX = x < borderXLo || x >= borderXHi;
          if (!(inBorderX || inBorderY)) {
            return { ok: false, reason: `outside-declared-region: (${x},${y}) outside border-band` };
          }
        }
      }
    }
  }

  const hardFractionCeiling = binaryOnly
    ? CAPABILITY_HARD_CEILINGS.maxExclusionChangedFraction
    : CAPABILITY_HARD_CEILINGS.maxSubjectChangedFraction;
  if (
    !isFiniteInRange(
      regionBound.maxChangedFraction,
      CAPABILITY_HARD_CEILINGS.minChangedFraction,
      hardFractionCeiling,
    )
  ) {
    return {
      ok: false,
      reason: `exceeded-max-changed-fraction: declared ${regionBound.maxChangedFraction} > ${hardFractionCeiling}`,
    };
  }
  const changedFraction = n > 0 ? nonZero / n : 0;
  if (changedFraction > regionBound.maxChangedFraction) {
    return {
      ok: false,
      reason: `exceeded-max-changed-fraction: ${changedFraction.toFixed(4)} > ${regionBound.maxChangedFraction}`,
    };
  }
  if (nonZero > 0 && regionBound.scope === 'exterior-only' && !exteriorConnectedComponentsValid(mask, width, height)) {
    return { ok: false, reason: 'outside-declared-region: interior-island outside exterior-only' };
  }
  return { ok: true, nonZeroPixels: nonZero, changedFraction };
}

export type CapabilityValidatedResult =
  | {
      readonly kind: 'exclusion-mask' | 'subject-mask';
      readonly mask: Uint8Array;
      readonly nonZeroPixels: number;
      readonly changedFraction: number;
    }
  | {
      readonly kind: 'measurement';
      readonly values: Float64Array;
    }
  | {
      readonly kind: 'verdict';
      readonly pass: boolean;
      readonly reasonCode: number;
      readonly reasonText: string;
    };

export type CapabilityOutputValidation =
  | { readonly ok: true; readonly value: CapabilityValidatedResult }
  | { readonly ok: false; readonly reason: string };

export function validateCapabilityOutput(
  def: CapabilityDefinition,
  rawBuffer: unknown,
  width: number,
  height: number,
): CapabilityOutputValidation {
  if (!isArrayBuffer(rawBuffer)) {
    return { ok: false, reason: 'invalid-output-buffer' };
  }
  if (def.outputKind === 'exclusion-mask' || def.outputKind === 'subject-mask') {
    if (!def.regionBound) return { ok: false, reason: 'missing-region-bound' };
    const mask = new Uint8Array(rawBuffer);
    const checked = validateMaskOutput(
      mask,
      width,
      height,
      def.regionBound,
      def.outputKind === 'exclusion-mask',
    );
    if (!checked.ok) return checked;
    return {
      ok: true,
      value: {
        kind: def.outputKind,
        mask,
        nonZeroPixels: checked.nonZeroPixels,
        changedFraction: checked.changedFraction,
      },
    };
  }

  if (def.outputKind === 'measurement') {
    if (!def.measurementSpec) return { ok: false, reason: 'missing-measurement-spec' };
    if (rawBuffer.byteLength !== def.measurementSpec.count * 8) {
      return { ok: false, reason: 'invalid-output-shape' };
    }
    const values = new Float64Array(rawBuffer);
    for (let i = 0; i < values.length; i += 1) {
      const v = values[i]!;
      if (!Number.isFinite(v)) {
        return { ok: false, reason: `non-finite-measurement: index ${i}` };
      }
      if (v < def.measurementSpec.min || v > def.measurementSpec.max) {
        return {
          ok: false,
          reason: `measurement-out-of-range: index ${i} (${v} outside [${def.measurementSpec.min}, ${def.measurementSpec.max}])`,
        };
      }
    }
    return { ok: true, value: { kind: 'measurement', values } };
  }

  if (rawBuffer.byteLength !== 2) {
    return { ok: false, reason: 'invalid-output-shape' };
  }
  const bytes = new Uint8Array(rawBuffer);
  const passByte = bytes[0]!;
  const reasonCode = bytes[1]!;
  if (passByte !== 0 && passByte !== 1) {
    return { ok: false, reason: `invalid-verdict-pass: ${passByte}` };
  }
  if (reasonCode >= CAPABILITY_VERDICT_REASONS.length) {
    return { ok: false, reason: `invalid-verdict-reason: ${reasonCode}` };
  }
  if (passByte === 1 && reasonCode !== 0) {
    return { ok: false, reason: `invalid-verdict-pass-reason: ${reasonCode}` };
  }
  return {
    ok: true,
    value: {
      kind: 'verdict',
      pass: passByte === 1,
      reasonCode,
      reasonText: CAPABILITY_VERDICT_REASONS[reasonCode]!,
    },
  };
}

export function isArrayBuffer(value: unknown): value is ArrayBuffer {
  return value instanceof ArrayBuffer
    || (typeof value === 'object'
      && value !== null
      && Object.prototype.toString.call(value) === '[object ArrayBuffer]'
      && typeof (value as ArrayBuffer).byteLength === 'number');
}

export type WorkerReplyValidation =
  | {
      readonly valid: true;
      readonly ok: true;
      readonly buffer: ArrayBuffer;
      readonly usedBytes: number;
      readonly fuelRemaining: number;
    }
  | {
      readonly valid: true;
      readonly ok: false;
      readonly error: string;
    }
  | {
      readonly valid: false;
      readonly error: string;
    };

/** Rejects any Worker `postMessage` frame that is not the exact declared reply for the active call. */
export function validateWorkerReplyEnvelope(
  reply: unknown,
  expectedId: number,
  expectedKind: CapabilityOutputKind | 'set-summary',
  maxAllowedMemoryBytes: number,
): WorkerReplyValidation {
  const success = readExactDataRecord(reply, {
    required: ['id', 'ok', 'kind', 'buffer', 'usedBytes', 'fuelRemaining'],
  });
  if (success) {
    if (
      success.id !== expectedId
      || success.ok !== true
      || success.kind !== expectedKind
      || !isArrayBuffer(success.buffer)
      || !isSafeIntInRange(success.usedBytes, 0, maxAllowedMemoryBytes)
      || typeof success.fuelRemaining !== 'number'
      || !Number.isFinite(success.fuelRemaining)
      || success.fuelRemaining < 0
    ) {
      return { valid: false, error: 'capability-invalid-worker-message' };
    }
    return {
      valid: true,
      ok: true,
      buffer: success.buffer,
      usedBytes: success.usedBytes,
      fuelRemaining: success.fuelRemaining,
    };
  }

  const failure = readExactDataRecord(reply, {
    required: ['id', 'ok', 'error'],
  });
  if (failure) {
    if (
      failure.id !== expectedId
      || failure.ok !== false
      || typeof failure.error !== 'string'
      || failure.error.length === 0
      || failure.error.length > 512
    ) {
      return { valid: false, error: 'capability-invalid-worker-message' };
    }
    return { valid: true, ok: false, error: failure.error };
  }

  return { valid: false, error: 'capability-invalid-worker-message' };
}

/**
 * Closed set of fixed sandbox error codes and fixed plain-English sentences safe to return to an
 * authoring model. Child stderr, V8 error messages, host paths, and stack traces never appear here;
 * they stay only on `CapabilitySandboxError.localDebugDetail`.
 */
export const CAPABILITY_SANDBOX_ERROR_MESSAGES = Object.freeze({
  'capability-fuel-exhausted': 'The capability exceeded its step budget.',
  'capability-memory-limit': 'The capability exceeded its memory limit.',
  'capability-deadline-exceeded': 'The capability exceeded its time limit.',
  'capability-sandbox-blocked': 'The capability attempted an operation blocked by the sandbox.',
  'capability-stack-overflow': 'The capability exceeded the call stack limit.',
  'capability-out-of-memory': 'The capability ran out of memory.',
  'capability-vm-compile-failed': 'The capability failed to compile in the sandbox.',
  'capability-invalid-input-buffer': 'The capability received an invalid input buffer.',
  'capability-invalid-output-type': 'The capability returned an unsupported output type.',
  'capability-invalid-output-shape': 'The capability returned an output with the wrong size.',
  'capability-invalid-output-value': 'The capability returned an out-of-range or invalid output value.',
  'capability-outside-declared-region': 'The capability masked pixels outside its declared region.',
  'capability-exceeded-changed-fraction': 'The capability masked more of the image than its limit allows.',
  'capability-invalid-set-summary': 'The capability produced an invalid set summary.',
  'capability-missing-entry': 'The capability is missing its required entry function.',
  'capability-no-set-reducer': 'The capability does not declare a set reducer.',
  'capability-async-not-allowed': 'Capabilities must run synchronously and cannot return a promise.',
  'capability-invalid-worker-message': 'The sandbox received a malformed worker reply.',
  'capability-reply-too-large': 'The sandbox rejected an oversized worker reply.',
  'capability-stray-output': 'The sandbox terminated the worker after unexpected output.',
  'capability-worker-crashed': 'The capability worker exited unexpectedly.',
  'capability-frame-unavailable': 'The browser sandbox frame failed to start.',
  'capability-session-closed': 'The capability sandbox session is already closed.',
  'capability-invalid-definition': 'The capability definition is invalid.',
  'capability-execution-error': 'The capability failed during execution.',
} as const);

export type CapabilitySandboxErrorCode = keyof typeof CAPABILITY_SANDBOX_ERROR_MESSAGES;

export interface CapabilityModelError {
  readonly code: CapabilitySandboxErrorCode;
  readonly message: string;
}

export function isCapabilitySandboxErrorCode(value: string): value is CapabilitySandboxErrorCode {
  return Object.prototype.hasOwnProperty.call(CAPABILITY_SANDBOX_ERROR_MESSAGES, value);
}

export class CapabilitySandboxError extends Error {
  readonly code: CapabilitySandboxErrorCode;
  /** Local host diagnostic detail (stderr tail, raw V8 message, exit code). Never sent to a model. */
  readonly localDebugDetail: string | null;

  constructor(code: CapabilitySandboxErrorCode, localDebugDetail?: string | null) {
    const sentence = CAPABILITY_SANDBOX_ERROR_MESSAGES[code];
    super(`${code}: ${sentence}`);
    this.name = 'CapabilitySandboxError';
    this.code = code;
    this.localDebugDetail = localDebugDetail && localDebugDetail.length > 0
      ? localDebugDetail.slice(0, 1024)
      : null;
  }

  /** Returns only the fixed code and fixed plain sentence safe to send to an authoring model. */
  toModelError(): CapabilityModelError {
    return Object.freeze({
      code: this.code,
      message: CAPABILITY_SANDBOX_ERROR_MESSAGES[this.code],
    });
  }
}

export function classifyCapabilityRuntimeError(
  rawReason: string | null | undefined,
  options?: {
    readonly phase?: 'init' | 'run';
    readonly exitCode?: number | null;
    readonly signal?: string | null;
  },
): CapabilitySandboxErrorCode {
  const raw = typeof rawReason === 'string' ? rawReason.trim() : '';
  if (raw.length > 0 && isCapabilitySandboxErrorCode(raw)) {
    return raw;
  }

  if (raw.startsWith('capability-sandbox-blocked')) return 'capability-sandbox-blocked';
  if (raw === 'capability-stray-stdout' || raw === 'capability-stray-stderr') return 'capability-stray-output';
  if (raw === 'capability-reply-buffer-exceeded') return 'capability-reply-too-large';
  if (raw === 'capability-worker-message-error') return 'capability-invalid-worker-message';
  if (
    raw === 'capability-sandbox-frame-timeout'
    || raw === 'capability-sandbox-frame-detached'
    || raw === 'capability-sandbox-frame-error'
    || raw === 'capability-no-document-host'
  ) {
    return 'capability-frame-unavailable';
  }
  if (raw === 'capability-vm-init-failed' || raw === 'capability-worker-init-failed') {
    return 'capability-vm-compile-failed';
  }
  if (raw === 'invalid-output-type') return 'capability-invalid-output-type';
  if (raw === 'invalid-output-shape' || raw === 'invalid-output-buffer') return 'capability-invalid-output-shape';
  if (raw.startsWith('outside-declared-region')) return 'capability-outside-declared-region';
  if (raw.startsWith('exceeded-max-changed-fraction')) return 'capability-exceeded-changed-fraction';
  if (
    raw.startsWith('invalid-mask-value')
    || raw.startsWith('non-finite-measurement')
    || raw.startsWith('measurement-out-of-range')
    || raw.startsWith('invalid-verdict-')
  ) {
    return 'capability-invalid-output-value';
  }
  if (raw === 'invalid-set-summary' || raw === 'capability-invalid-set-summary') {
    return 'capability-invalid-set-summary';
  }
  if (raw === 'no-set-reducer') return 'capability-no-set-reducer';
  if (raw === 'missing-entry-run') return 'capability-missing-entry';
  if (
    raw === 'invalid-input-buffer'
    || raw === 'invalid-input-dimensions'
    || raw.startsWith('capability-invalid-photo-')
    || raw.startsWith('capability-invalid-set-')
  ) {
    return 'capability-invalid-input-buffer';
  }

  if (
    /JavaScript heap out of memory|Reached heap limit|Allocation failed|Ineffective mark-compacts|Array buffer allocation failed|Invalid string length|ZoneAllocation|out of memory/i.test(raw)
  ) {
    return 'capability-out-of-memory';
  }
  if (/Maximum call stack size exceeded/i.test(raw)) {
    return 'capability-stack-overflow';
  }
  if (options?.phase === 'init') {
    if (options.exitCode !== undefined && options.exitCode !== null) {
      return 'capability-worker-crashed';
    }
    return 'capability-vm-compile-failed';
  }
  if (
    /Code generation from strings disallowed|unsafe-eval|read only property|not extensible|ERR_ACCESS_DENIED|ERR_DLOPEN_DISABLED/i.test(raw)
  ) {
    return 'capability-sandbox-blocked';
  }
  if (
    (options?.exitCode !== undefined && options.exitCode !== null)
    || (options?.signal !== undefined && options.signal !== null)
    || raw.startsWith('capability-worker-exited')
  ) {
    return 'capability-worker-crashed';
  }
  return 'capability-execution-error';
}

export const CAPABILITY_BINARY_FRAME_HEADER_MAX_BYTES = 4_096;
const CAPABILITY_READY_MAGIC_BYTES = [0x43, 0x41, 0x50, 0x52] as const; // "CAPR"
const textDecoderStrict = new TextDecoder('utf-8', { fatal: true });

/** Checks whether a frame-ready MessagePort payload is the exact 4-byte `"CAPR"` ArrayBuffer. */
export function isCapabilityReadyBinaryFrame(data: unknown): boolean {
  if (!isArrayBuffer(data) || data.byteLength !== CAPABILITY_READY_MAGIC_BYTES.length) {
    return false;
  }
  const bytes = new Uint8Array(data);
  for (let i = 0; i < CAPABILITY_READY_MAGIC_BYTES.length; i += 1) {
    if (bytes[i] !== CAPABILITY_READY_MAGIC_BYTES[i]) return false;
  }
  return true;
}

/** Packs a reply header and optional binary payload into one transferable ArrayBuffer. */
export function encodeCapabilityBinaryReplyFrame(
  headerObj: Record<string, unknown>,
  payload?: ArrayBuffer | null,
): ArrayBuffer {
  const headerBytes = textEncoder.encode(JSON.stringify(headerObj));
  if (headerBytes.byteLength === 0 || headerBytes.byteLength > CAPABILITY_BINARY_FRAME_HEADER_MAX_BYTES) {
    throw new CapabilitySandboxError('capability-invalid-worker-message', 'header-bytes-out-of-range');
  }
  const payloadLen = payload && isArrayBuffer(payload) ? payload.byteLength : 0;
  const out = new ArrayBuffer(8 + headerBytes.byteLength + payloadLen);
  const view = new DataView(out);
  view.setUint32(0, headerBytes.byteLength >>> 0, false);
  view.setUint32(4, payloadLen >>> 0, false);
  new Uint8Array(out, 8, headerBytes.byteLength).set(headerBytes);
  if (payloadLen > 0 && payload) {
    new Uint8Array(out, 8 + headerBytes.byteLength, payloadLen).set(new Uint8Array(payload));
  }
  return out;
}

export type CapabilityBinaryReplyDecodeResult =
  | { readonly ok: true; readonly header: unknown; readonly payload: ArrayBuffer }
  | { readonly ok: false; readonly code: CapabilitySandboxErrorCode; readonly detail: string };

/**
 * Validates that a MessagePort reply from the sandbox iframe is a single ArrayBuffer whose total
 * byte length fits inside the active cap BEFORE decoding UTF-8, parsing JSON, or slicing payload.
 */
export function decodeCapabilityBinaryReplyFrame(
  data: unknown,
  maxPayloadBytes: number,
): CapabilityBinaryReplyDecodeResult {
  if (!isArrayBuffer(data)) {
    return {
      ok: false,
      code: 'capability-invalid-worker-message',
      detail: 'non-arraybuffer-frame',
    };
  }
  const cappedPayload = Math.min(
    CAPABILITY_HARD_CEILINGS.maxMemoryBytes,
    Math.max(0, Math.floor(maxPayloadBytes)),
  );
  const maxFrameBytes = 8 + CAPABILITY_BINARY_FRAME_HEADER_MAX_BYTES + cappedPayload;
  if (data.byteLength > maxFrameBytes) {
    return {
      ok: false,
      code: 'capability-reply-too-large',
      detail: `frame-byte-length-exceeded:${data.byteLength}>${maxFrameBytes}`,
    };
  }
  if (data.byteLength < 8) {
    return {
      ok: false,
      code: 'capability-invalid-worker-message',
      detail: `frame-too-short:${data.byteLength}`,
    };
  }

  const view = new DataView(data);
  const headerLen = view.getUint32(0, false);
  const payloadLen = view.getUint32(4, false);
  if (payloadLen > cappedPayload) {
    return {
      ok: false,
      code: 'capability-reply-too-large',
      detail: `payload-length-exceeded:${payloadLen}>${cappedPayload}`,
    };
  }
  if (
    headerLen === 0
    || headerLen > CAPABILITY_BINARY_FRAME_HEADER_MAX_BYTES
    || 8 + headerLen + payloadLen !== data.byteLength
  ) {
    return {
      ok: false,
      code: 'capability-invalid-worker-message',
      detail: `invalid-frame-lengths:h=${headerLen},p=${payloadLen},total=${data.byteLength}`,
    };
  }

  let header: unknown;
  try {
    const headerText = textDecoderStrict.decode(new Uint8Array(data, 8, headerLen));
    header = JSON.parse(headerText);
  } catch {
    return {
      ok: false,
      code: 'capability-invalid-worker-message',
      detail: 'invalid-header-json',
    };
  }

  const payload = payloadLen > 0
    ? data.slice(8 + headerLen, 8 + headerLen + payloadLen)
    : new ArrayBuffer(0);
  return { ok: true, header, payload };
}
