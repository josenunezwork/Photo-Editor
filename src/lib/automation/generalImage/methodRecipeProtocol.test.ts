import Ajv from 'ajv';
import { GENERAL_IMAGE_METHOD_RECIPE_ARTIFACT_SCHEMA, METHOD_AUTHORING_RECIPE_ARTIFACT_SCHEMA } from './methodRecipeSchema';
import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { bytesToBase64 } from './pixels';
import {
  buildMethodCapabilityBinding,
  computeMethodCapabilityBindingDigest,
  computeMethodCapabilitySourceDigest,
  parseGeneralImageMethodRecipeArtifact,
  setMethodCapabilityBindingEnabled,
  verifyMethodCapabilityBindingDigests,
} from './methodRecipeProtocol';
import { isMethodCapabilityBindingEnabled } from './methodRecipeTypes';
import { digestGeneralImageMethodDefinition } from './methodProtocol';
import { computeCapabilitySourceDigest } from './capability/capabilityProtocol';
import { CAPABILITY_RUNTIME_DIGEST } from './capability/capabilityProof';
import {
  CORNER_LOGO_CAPABILITY,
  RED_OVERLAY_CAPABILITY,
  SAMPLE_MEASUREMENT_CAPABILITY,
  SAMPLE_VERDICT_CAPABILITY,
} from './capability/capabilityTestFixtures';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET } from './methodJsonBudgets';
import { sampleTestVersion } from './methodSampleTestFixtures';
import type {
  GeneralImageMethodCapabilityBinding,
  GeneralImageMethodRecipeArtifact,
  GeneralImageMethodRecipeCheck,
  GeneralImageMethodRecipeHelper,
} from './methodRecipeTypes';
import type { GeneralImageMethodParameter } from './methodTypes';

const hash = 'a'.repeat(64);
const parameters: readonly GeneralImageMethodParameter[] = [{ name: 'preserve', type: 'boolean', default: true }, { name: 'tolerance', type: 'number', min: 0, max: 0.1, default: 0.025 }];
function artifact(): GeneralImageMethodRecipeArtifact {
  return { kind: 'recipe', execution: 'device-local', capabilityRevision: 'project-method-local-v1', referenceProfileDigest: hash,
    targetProfile: { width: 1200, height: 1200, background: '#ffffff', shadow: 'keep', tone: { mode: 'reference', evidence: 'neutral-reference', linearRgb: [0.5, 0.5, 0.5], luminance: 0.5 } },
    limits: { steps: 64, pixels: 100000000, bytes: 400000000, memoryBytes: 4000000000, checks: 32, milliseconds: 120000 },
    helpers: [{ op: 'measure-source', revision: 'measure-source-v1', digest: hash, measurement: 'subject-bounds' }],
    recipe: { id: 'portable', name: 'Portable', description: 'Complete fixed recipe', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
    checks: [{ metric: 'output-size', revision: 'output-size-v1', digest: hash, scope: 'output', unit: 'pixels', required: true }], onCheckFailure: 'needs-check' };
}
const helpers: readonly GeneralImageMethodRecipeHelper[] = [
  { op: 'measure-source', revision: 'measure-source-v1', digest: hash, measurement: 'tone' },
  { op: 'subject-evidence', revision: 'subject-evidence-v1', digest: hash, policy: 'admitted-matte' },
  { op: 'cutout-subject', revision: 'cutout-subject-v1', digest: hash, policy: 'admitted-matte', minimumConfidence: 0.9 },
  { op: 'frame-subject', revision: 'frame-subject-v1', digest: hash, margin: { parameter: 'tolerance' } },
  { op: 'background-fill', revision: 'background-fill-v1', digest: hash, mode: 'plain-or-admitted-matte' },
  { op: 'shadow', revision: 'shadow-v1', digest: hash, preserve: { parameter: 'preserve' } },
  { op: 'reference-tone', revision: 'reference-tone-v1', digest: hash, profileDigest: hash, evidence: 'neutral-reference', maximumEv: 1 },
];
const checks: readonly GeneralImageMethodRecipeCheck[] = [
  { metric: 'subject-position', revision: 'subject-position-v1', digest: hash, scope: 'subject', unit: 'fraction', tolerance: { parameter: 'tolerance' }, required: true },
  { metric: 'subject-fill', revision: 'subject-fill-v1', digest: hash, scope: 'subject', unit: 'fraction', tolerance: 0.04, required: true },
  { metric: 'background-evenness', revision: 'background-evenness-v1', digest: hash, scope: 'background', unit: 'channel-rms', maximum: 4, required: true },
  { metric: 'background-residual', revision: 'background-residual-v1', digest: hash, scope: 'background', unit: 'channel-rms', maximum: 4, required: true },
  { metric: 'tone-clipping', revision: 'tone-clipping-v1', digest: hash, scope: 'output', unit: 'fraction', maximum: 0.01, required: true },
  { metric: 'source-preservation', revision: 'source-preservation-v1', digest: hash, scope: 'subject', unit: 'fraction', maximum: 0.02, required: false },
  { metric: 'output-size', revision: 'output-size-v1', digest: hash, scope: 'output', unit: 'pixels', required: true },
];
describe('closed local method operations', () => {
  it('shares a valid closed wire schema for the complete artifact', () => {
    const validate = new Ajv().compile(GENERAL_IMAGE_METHOD_RECIPE_ARTIFACT_SCHEMA);
    const value = { ...artifact(), helpers, checks };
    expect(validate(value), JSON.stringify(validate.errors)).toBe(true);
    expect(parseGeneralImageMethodRecipeArtifact(value, parameters)).toEqual(value);
    expect(validate({ ...value, program: 'run()' })).toBe(false);
    expect(validate({ ...value, helpers: [{ ...helpers[0], op: 'eval' }] })).toBe(false);
  });
  it.each(helpers)('roundtrips $op with its exact revision', helper => {
    const value = { ...artifact(), helpers: [helper] };
    expect(parseGeneralImageMethodRecipeArtifact(value, parameters)).toEqual(value);
  });
  it.each(checks)('roundtrips $metric with its measurement unit and scope', check => {
    const value = { ...artifact(), checks: [check] };
    expect(parseGeneralImageMethodRecipeArtifact(value, parameters)).toEqual(value);
  });
  it('requires explicit reference evidence and rejects mismatched reference identity', () => {
    const value = artifact();
    expect(parseGeneralImageMethodRecipeArtifact({ ...value, referenceProfileDigest: null }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...value, helpers: [{ ...helpers[6], profileDigest: 'b'.repeat(64) }] }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...value, targetProfile: { ...value.targetProfile, tone: { mode: 'reference', evidence: 'product-colour', linearRgb: [0.5, 0.5, 0.5], luminance: 0.5 } } }, parameters)).toBeNull();
  });
  it('keeps project-photo matching and synthesized shadows in the stored grammar with a required zero-clipping check', () => {
    const base = artifact();
    const projectTone = {
      ...base, subjectPrompt: 'locker',
      targetProfile: { ...base.targetProfile, shadow: 'add',
        tone: { mode: 'reference', evidence: 'project-photo', photoId: 'ref-photo', linearRgb: [1, 0.95, 0.92], luminance: 0.4 } },
      helpers: [{ ...helpers[5], preserve: false }, { ...helpers[6], evidence: 'project-photo' }],
      checks: [{ ...checks[4], maximum: 0 }],
    };
    expect(new Ajv().compile(GENERAL_IMAGE_METHOD_RECIPE_ARTIFACT_SCHEMA)(projectTone)).toBe(true);
    expect(new Ajv().compile(METHOD_AUTHORING_RECIPE_ARTIFACT_SCHEMA)(projectTone)).toBe(false);
    expect(parseGeneralImageMethodRecipeArtifact(projectTone, parameters)).toEqual(projectTone);
    const exposureOnly = { ...projectTone, targetProfile: { ...projectTone.targetProfile, tone: { ...projectTone.targetProfile.tone, linearRgb: null } } };
    expect(parseGeneralImageMethodRecipeArtifact(exposureOnly, parameters)).toEqual(exposureOnly);
    expect(parseGeneralImageMethodRecipeArtifact({ ...projectTone, checks: [checks[0]] }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...projectTone, checks: [{ ...checks[4], maximum: 0, required: false }] }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...projectTone, helpers: [{ ...projectTone.helpers[1], maximumEv: 2 }] }, parameters)).toBeNull();
  });
  it('rejects expressions, a numeric boolean binding, duplicate checks and unknown measured fields', () => {
    const value = artifact();
    for (const helper of [{ ...helpers[3], margin: { expression: 'margin * 2' } }, { ...helpers[5], preserve: { parameter: 'tolerance' } }]) {
      expect(parseGeneralImageMethodRecipeArtifact({ ...value, helpers: [helper] }, parameters)).toBeNull();
    }
    expect(parseGeneralImageMethodRecipeArtifact({ ...value, checks: [checks[0], checks[0]] }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...value, checks: [{ ...checks[0], metric: 'semantic-quality' }] }, parameters)).toBeNull();
  });
  it('rejects getter-backed and sparse input without evaluating getters', () => {
    const getter = vi.fn(() => 'recipe');
    const value = artifact(); Object.defineProperty(value, 'kind', { enumerable: true, get: getter });
    expect(parseGeneralImageMethodRecipeArtifact(value, parameters)).toBeNull();
    expect(getter).not.toHaveBeenCalled();
    const sparse = artifact();
    expect(parseGeneralImageMethodRecipeArtifact({ ...sparse, helpers: new Array(2) }, parameters)).toBeNull();
  });
  it('roundtrips additive logos, maxEnlargement and whenTooSmall fields and enforces both sides of each threshold', () => {
    const validate = new Ajv().compile(GENERAL_IMAGE_METHOD_RECIPE_ARTIFACT_SCHEMA);
    const base = artifact();
    const realPng = encodeRgba8Png({ width: 120, height: 40, data: new Uint8Array(120 * 40 * 4).fill(255) });
    const mark = {
      pngBase64: bytesToBase64(realPng),
      sha256: hash,
      width: 120,
      height: 40,
      corner: 'bottom-right' as const,
      size: 0.22,
      inset: 0.02,
    };
    const markWithAxes = {
      pngBase64: bytesToBase64(realPng),
      sha256: hash,
      width: 120,
      height: 40,
      corner: 'bottom-right' as const,
      size: 0.23,
      insetX: 0.015,
      insetY: 0.021,
    };
    for (const logos of [
      { policy: 'keep' as const },
      { policy: 'remove' as const },
      { policy: 'replace' as const, mark },
      { policy: 'replace' as const, mark: markWithAxes },
    ]) {
      const candidate = { ...base, logos, maxEnlargement: 1.25, whenTooSmall: 'keep-size' as const };
      expect(validate(candidate), JSON.stringify(validate.errors)).toBe(true);
      expect(parseGeneralImageMethodRecipeArtifact(candidate, parameters)).toEqual(candidate);
    }
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, maxEnlargement: 1 }, parameters)?.maxEnlargement).toBe(1);
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, maxEnlargement: 1.5 }, parameters)?.maxEnlargement).toBe(1.5);
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, maxEnlargement: 0.99 }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, maxEnlargement: 1.51 }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, whenTooSmall: 'stretch' }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, whenTooSmall: 'keep-size', keepSizeMinFill: 0.5 }, parameters)?.keepSizeMinFill).toBe(0.5);
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, whenTooSmall: 'keep-size', keepSizeMinFill: 0.1 }, parameters)?.keepSizeMinFill).toBe(0.1);
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, whenTooSmall: 'keep-size', keepSizeMinFill: 1 }, parameters)?.keepSizeMinFill).toBe(1);
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, whenTooSmall: 'keep-size', keepSizeMinFill: 0.09 }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, whenTooSmall: 'keep-size', keepSizeMinFill: 1.01 }, parameters)).toBeNull();
    expect(validate({ ...base, whenTooSmall: 'keep-size', keepSizeMinFill: 0.5 })).toBe(true);
    expect(validate({ ...base, whenTooSmall: 'keep-size', keepSizeMinFill: 0.05 })).toBe(false);
    expect(validate({ ...base, whenTooSmall: 'keep-size', keepSizeMinFill: 1.05 })).toBe(false);
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, logos: { policy: 'keep', mark } }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, logos: { policy: 'replace' } }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, logos: { policy: 'replace', mark: { ...mark, size: 0.049 } } }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, logos: { policy: 'replace', mark: { ...mark, size: 0.351 } } }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, logos: { policy: 'replace', mark: { ...mark, inset: 0.16 } } }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, logos: { policy: 'replace', mark: { ...mark, insetX: -0.001 } } }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, logos: { policy: 'replace', mark: { ...mark, insetX: 0.16 } } }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, logos: { policy: 'replace', mark: { ...mark, insetY: -0.001 } } }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, logos: { policy: 'replace', mark: { ...mark, insetY: 0.16 } } }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, logos: { policy: 'replace', mark: { ...mark, insetZ: 0.02 } } }, parameters)).toBeNull();
    expect(validate({ ...base, logos: { policy: 'replace', mark: { ...mark, insetX: 0.16 } } })).toBe(false);
    expect(validate({ ...base, logos: { policy: 'replace', mark: { ...mark, insetY: -0.01 } } })).toBe(false);
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, logos: { policy: 'replace', mark: { ...mark, width: 1025 } } }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, logos: { policy: 'replace', mark: { ...mark, width: 60 } } }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, logos: { policy: 'replace', mark: { ...mark, pngBase64: 'A'.repeat(64) } } }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, logos: { policy: 'replace', mark: { ...mark, pngBase64: 'A'.repeat(43696) } } }, parameters)).toBeNull();
  });

  it('validates capability bindings, folds sourceDigest and proofDigest into the look fingerprint, and rejects malformed or unsafe bindings', async () => {
    const validate = new Ajv().compile(GENERAL_IMAGE_METHOD_RECIPE_ARTIFACT_SCHEMA);
    const base = artifact();
    const exclusionSource = 'function run(photo, std, summary) { return std.u8(photo.width * photo.height); }';
    const subjectSource = 'function run(photo, std, summary) { return std.u8(photo.width * photo.height); }';
    const measureSource = 'function run(photo, std, summary) { const o = std.f64(2); o[0] = 1; o[1] = 2; return o; }';
    const verdictSource = 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }';
    const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 };

    const exclusionCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-margin-captions',
      name: 'Ignore margin captions',
      sentence: 'Ignore grey captions on plain white margins.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.12 },
      limits,
      source: exclusionSource,
      proofDigest: '1'.repeat(64),
    });
    const subjectCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-product-set',
      name: 'Keep studio kit together',
      sentence: 'Keep multi-piece studio kits grouped as one product.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'post-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'subject-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.65 },
      limits,
      source: subjectSource,
      proofDigest: '2'.repeat(64),
    });
    const measureCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-measure-luma',
      name: 'Check border brightness',
      sentence: 'Measure border brightness and dark pixel share.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'measurement',
      measurementSpec: { count: 2, min: 0, max: 255 },
      measurementPassBand: { passMin: [0, 0], passMax: [255, 200] },
      limits,
      source: measureSource,
      proofDigest: '3'.repeat(64),
    });
    const verdictCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-triage-rooms',
      name: 'Hold room scenes',
      sentence: 'Hold full-room installation photographs for review.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'verdict',
      limits,
      source: verdictSource,
      proofDigest: '4'.repeat(64),
    });

    // Source digest matches capabilityProtocol.ts byte-for-byte.
    expect(await computeMethodCapabilitySourceDigest({
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      source: exclusionSource,
    })).toBe(computeCapabilitySourceDigest({
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      source: exclusionSource,
    }));

    for (const caps of [[exclusionCap], [subjectCap], [measureCap], [verdictCap], [exclusionCap, verdictCap]] as readonly (readonly GeneralImageMethodCapabilityBinding[])[]) {
      const candidate = { ...base, capabilities: caps };
      expect(validate(candidate), JSON.stringify(validate.errors)).toBe(true);
      expect(parseGeneralImageMethodRecipeArtifact(candidate, parameters)).toEqual(candidate);
      for (const cap of caps) expect(await verifyMethodCapabilityBindingDigests(cap)).toBe(true);
    }

    // Look fingerprint changes whenever capability source, sourceDigest, or proofDigest changes.
    const wrap = (caps?: readonly GeneralImageMethodCapabilityBinding[]) => ({
      schema: 'general-image-method-v6' as const,
      name: 'Studio',
      purpose: 'Frame',
      appliesWhen: 'Single product',
      excludes: '',
      guidance: '',
      parameters: [],
      referenceSlots: [] as const,
      artifact: { ...base, ...(caps ? { capabilities: caps } : {}) },
    });
    const withoutCapDigest = await digestGeneralImageMethodDefinition(wrap());
    const withCapDigest = await digestGeneralImageMethodDefinition(wrap([verdictCap]));
    const differentProofCap = await buildMethodCapabilityBinding({ ...verdictCap, proofDigest: '5'.repeat(64) });
    const differentSourceCap = await buildMethodCapabilityBinding({
      ...verdictCap,
      source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 0; o[1] = 4; return o; }',
    });
    expect(withCapDigest).not.toBe(withoutCapDigest);
    expect(await digestGeneralImageMethodDefinition(wrap([differentProofCap]))).not.toBe(withCapDigest);
    expect(await digestGeneralImageMethodDefinition(wrap([differentSourceCap]))).not.toBe(withCapDigest);

    // Rejects > 2 capabilities, duplicate IDs, duplicate slots, out-of-range mask bounds, and credential strings.
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, capabilities: [] }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, capabilities: [exclusionCap, subjectCap, verdictCap] }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, capabilities: [verdictCap, verdictCap] }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({
      ...base,
      capabilities: [verdictCap, { ...verdictCap, capabilityId: 'cap-triage-rooms-2' }],
    }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({
      ...base,
      capabilities: [{ ...exclusionCap, regionBound: { scope: 'full-frame', maxChangedFraction: 0.30 } }],
    }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({
      ...base,
      capabilities: [{ ...subjectCap, regionBound: { scope: 'full-frame', maxChangedFraction: 0.85 } }],
    }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({
      ...base,
      capabilities: [{ ...verdictCap, stage: 'pre-subject' }],
    }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({
      ...base,
      capabilities: [{ ...verdictCap, inputKind: 'photo-and-set-summary' }],
    }, parameters)).toBeNull();
    expect(parseGeneralImageMethodRecipeArtifact({
      ...base,
      capabilities: [{ ...verdictCap, name: 'Bearer sk-secret-token-1234567890' }],
    }, parameters)).toBeNull();
  });

  it('keeps content digests byte-identical when enabled is omitted or true, and produces a distinct round-tripping digest when enabled is false', async () => {
    const validate = new Ajv().compile(GENERAL_IMAGE_METHOD_RECIPE_ARTIFACT_SCHEMA);
    const base = artifact();
    const verdictSource = 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }';
    const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 };
    const sharedInput = {
      capabilityId: 'cap-triage-rooms',
      name: 'Hold room scenes',
      sentence: 'Hold full-room installation photographs for review.',
      runtime: 'capability-js-v1' as const,
      stdRevision: 'capability-std-v2' as const,
      runtimeDigest: 'b'.repeat(64),
      stage: 'pre-check' as const,
      inputKind: 'photo-rgba8' as const,
      outputKind: 'verdict' as const,
      limits,
      source: verdictSource,
      proofDigest: '4'.repeat(64),
    };

    const omitted = await buildMethodCapabilityBinding(sharedInput);
    const explicitTrue = await buildMethodCapabilityBinding({ ...sharedInput, enabled: true });
    const explicitFalse = await buildMethodCapabilityBinding({ ...sharedInput, enabled: false });

    expect(Object.hasOwn(omitted, 'enabled')).toBe(false);
    expect(Object.hasOwn(explicitTrue, 'enabled')).toBe(false);
    expect(explicitTrue).toEqual(omitted);
    expect(explicitTrue.contentDigest).toBe(omitted.contentDigest);
    expect(isMethodCapabilityBindingEnabled(omitted)).toBe(true);
    expect(isMethodCapabilityBindingEnabled({ ...omitted, enabled: true })).toBe(true);
    expect(isMethodCapabilityBindingEnabled(explicitFalse)).toBe(false);

    // Computing binding digest directly with `enabled: true` matches omitting `enabled`.
    const { contentDigest: _d, ...omittedWithoutDigest } = omitted;
    expect(await computeMethodCapabilityBindingDigest({ ...omittedWithoutDigest, enabled: true })).toBe(omitted.contentDigest);
    expect(explicitFalse.enabled).toBe(false);
    expect(explicitFalse.contentDigest).not.toBe(omitted.contentDigest);
    expect(explicitFalse.sourceDigest).toBe(omitted.sourceDigest);
    expect(await verifyMethodCapabilityBindingDigests(omitted)).toBe(true);
    expect(await verifyMethodCapabilityBindingDigests({ ...omitted, enabled: true })).toBe(true);
    expect(await verifyMethodCapabilityBindingDigests(explicitFalse)).toBe(true);
    // Tampering `enabled: false` without updating `contentDigest` fails closed.
    expect(await verifyMethodCapabilityBindingDigests({ ...omitted, enabled: false })).toBe(false);

    // Toggling off and back on restores the exact original binding and digest.
    const toggledOff = await setMethodCapabilityBindingEnabled(omitted, false);
    expect(toggledOff).toEqual(explicitFalse);
    const toggledBackOn = await setMethodCapabilityBindingEnabled(toggledOff, true);
    expect(toggledBackOn).toEqual(omitted);

    const wrap = (caps: readonly GeneralImageMethodCapabilityBinding[]) => ({
      schema: 'general-image-method-v6' as const,
      name: 'Studio',
      purpose: 'Frame',
      appliesWhen: 'Single product',
      excludes: '',
      guidance: '',
      parameters: [],
      referenceSlots: [] as const,
      artifact: { ...base, capabilities: caps },
    });

    const digestOmitted = await digestGeneralImageMethodDefinition(wrap([omitted]));
    const digestExplicitTrue = await digestGeneralImageMethodDefinition(wrap([{ ...omitted, enabled: true }]));
    const digestDisabled = await digestGeneralImageMethodDefinition(wrap([explicitFalse]));
    expect(digestExplicitTrue).toBe(digestOmitted);
    expect(digestDisabled).not.toBe(digestOmitted);

    // Parser canonicalizes `enabled: true` to omitted and round-trips `enabled: false`.
    const parsedTrue = parseGeneralImageMethodRecipeArtifact({ ...base, capabilities: [{ ...omitted, enabled: true }] }, parameters);
    expect(parsedTrue?.capabilities).toEqual([omitted]);
    const disabledArtifact = { ...base, capabilities: [explicitFalse] };
    expect(validate(disabledArtifact), JSON.stringify(validate.errors)).toBe(true);
    expect(parseGeneralImageMethodRecipeArtifact(disabledArtifact, parameters)).toEqual(disabledArtifact);
    // Rejects non-boolean `enabled`.
    expect(parseGeneralImageMethodRecipeArtifact({ ...base, capabilities: [{ ...omitted, enabled: 'no' }] }, parameters)).toBeNull();
  });

  it('pins existing fixture look digests unchanged whether enabled is absent or true', async () => {
    const baseVersion = await sampleTestVersion();
    if (baseVersion.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
    const fixtures = [
      CORNER_LOGO_CAPABILITY,
      RED_OVERLAY_CAPABILITY,
      SAMPLE_MEASUREMENT_CAPABILITY,
      SAMPLE_VERDICT_CAPABILITY,
    ];
    for (const fixture of fixtures) {
      const input = {
        capabilityId: fixture.capabilityId,
        name: fixture.name,
        sentence: fixture.description,
        runtime: fixture.runtime,
        stdRevision: fixture.stdRevision,
        runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
        stage: fixture.stage,
        inputKind: fixture.inputKind,
        outputKind: fixture.outputKind,
        ...(fixture.regionBound ? { regionBound: fixture.regionBound } : {}),
        ...(fixture.measurementSpec ? { measurementSpec: fixture.measurementSpec } : {}),
        limits: fixture.limits,
        source: fixture.source,
        ...(fixture.setReducerSource !== undefined ? { setReducerSource: fixture.setReducerSource } : {}),
        proofDigest: '7'.repeat(64),
      };
      const bindingAbsent = await buildMethodCapabilityBinding(input);
      const bindingTrue = await buildMethodCapabilityBinding({ ...input, enabled: true });
      const bindingFalse = await buildMethodCapabilityBinding({ ...input, enabled: false });

      // Raw legacy digest computed over the pre-`enabled` canonical JSON shape.
      const legacyLookDef = {
        ...baseVersion.definition,
        artifact: { ...baseVersion.definition.artifact, capabilities: [bindingAbsent] },
      };
      const legacyDigest = await sha256Text(
        canonicalStableJson(legacyLookDef, GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET),
        { domain: 'general-image-method-v6' },
      );

      expect(bindingTrue.contentDigest).toBe(bindingAbsent.contentDigest);
      expect(await digestGeneralImageMethodDefinition(legacyLookDef)).toBe(legacyDigest);
      expect(
        await digestGeneralImageMethodDefinition({
          ...baseVersion.definition,
          artifact: {
            ...baseVersion.definition.artifact,
            capabilities: [{ ...bindingAbsent, enabled: true }],
          },
        }),
      ).toBe(legacyDigest);
      expect(
        await digestGeneralImageMethodDefinition({
          ...baseVersion.definition,
          artifact: { ...baseVersion.definition.artifact, capabilities: [bindingFalse] },
        }),
      ).not.toBe(legacyDigest);
    }
  });
});
