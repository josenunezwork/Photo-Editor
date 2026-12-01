import { AUTOMATION_RECIPE_SCHEMA } from '@/lib/automation/recipe/recipeSchemas';
import {
  GENERAL_IMAGE_METHOD_CAPABILITY_LIMITS as CAP,
  GENERAL_IMAGE_METHOD_MARK_LIMITS as MARK,
  GENERAL_IMAGE_METHOD_RECIPE_LIMITS as LIMIT,
  PROJECT_REFERENCE_MAX_EV,
} from './methodRecipeTypes';

const { $schema: _recipeDialect, ...recipeSchema } = AUTOMATION_RECIPE_SCHEMA;
const object = <T extends Record<string, unknown>>(properties: T) => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });
const enumeration = (...values: readonly string[]) => ({ type: 'string', enum: values });
const integer = (maximum: number) => ({ type: 'integer', minimum: 1, maximum });
const revision = { type: 'string', pattern: '^[A-Za-z0-9._-]{1,100}$' };
const hash = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const parameter = object({ parameter: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' } });
const numeric = (maximum: number) => ({ anyOf: [{ type: 'number', minimum: 0, maximum }, parameter] });
const boolean = { anyOf: [{ type: 'boolean' }, parameter] };
const helper = (op: string, fields: Record<string, unknown>) => object({ op: enumeration(op), revision, digest: hash, ...fields });
const frame = helper('frame-subject', { margin: numeric(0.45) });
const check = (metric: string, scope: string, unit: string, fields: Record<string, unknown> = {}) => object({ metric: enumeration(metric), revision, digest: hash, scope: enumeration(scope), unit: enumeration(unit), required: { type: 'boolean' }, ...fields });
const rgb = { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number', minimum: 0, maximum: 1 } };
const toneVariants = [
  object({ mode: enumeration('preserve') }),
  object({ mode: enumeration('reference'), evidence: enumeration('same-product', 'neutral-reference'), linearRgb: rgb, luminance: { type: 'number', minimum: 0, maximum: 1 } }),
];
const helperVariants = [
  helper('measure-source', { measurement: enumeration('subject-bounds', 'background', 'tone') }),
  helper('subject-evidence', { policy: enumeration('plain-or-admitted-matte', 'admitted-matte') }),
  helper('cutout-subject', { policy: enumeration('admitted-matte'), minimumConfidence: numeric(1) }),
  frame,
  helper('background-fill', { mode: enumeration('plain-or-admitted-matte') }),
  helper('shadow', { preserve: boolean }),
  helper('reference-tone', { profileDigest: hash, evidence: enumeration('same-product', 'neutral-reference'), maximumEv: numeric(2) }),
];
const helperList = { type: 'array', minItems: 1, maxItems: LIMIT.helpers, items: { anyOf: helperVariants } };

/** Storage/inspection schema only; method-create never advertises this artifact before a local runner exists. */
const REQUIRED_ARTIFACT_SCHEMA = object({
  kind: enumeration('recipe'), execution: enumeration('device-local'), capabilityRevision: revision,
  referenceProfileDigest: { anyOf: [hash, { type: 'null' }] },
  targetProfile: object({ width: integer(16384), height: integer(16384), background: { type: 'string', pattern: '^#[a-fA-F0-9]{6}$' }, shadow: enumeration('keep', 'remove'), tone: { anyOf: toneVariants } }),
  limits: object({ steps: integer(LIMIT.steps), pixels: integer(LIMIT.pixels), bytes: integer(LIMIT.bytes), memoryBytes: integer(LIMIT.memoryBytes), checks: integer(LIMIT.checks), milliseconds: integer(LIMIT.milliseconds) }),
  helpers: helperList,
  recipe: { ...recipeSchema, properties: { ...AUTOMATION_RECIPE_SCHEMA.properties, tags: { ...AUTOMATION_RECIPE_SCHEMA.properties.tags, maxItems: 32 }, parameters: { ...AUTOMATION_RECIPE_SCHEMA.properties.parameters, maxItems: 8 }, steps: { ...AUTOMATION_RECIPE_SCHEMA.properties.steps, maxItems: LIMIT.steps } } },
  checks: { type: 'array', minItems: 1, maxItems: LIMIT.checks, items: { anyOf: [
    check('subject-position', 'subject', 'fraction', { tolerance: numeric(1) }),
    check('subject-fill', 'subject', 'fraction', { tolerance: numeric(1) }),
    check('background-evenness', 'background', 'channel-rms', { maximum: numeric(255) }),
    check('background-residual', 'background', 'channel-rms', { maximum: numeric(255) }),
    check('tone-clipping', 'output', 'fraction', { maximum: numeric(1) }),
    check('source-preservation', 'subject', 'fraction', { maximum: numeric(1) }),
    check('output-size', 'output', 'pixels'),
  ] } },
  onCheckFailure: enumeration('needs-check'),
});
/** The product noun for the local segmenter. Optional in storage, so methods saved before it existed keep their shape and digest. */
export const METHOD_SUBJECT_PROMPT_SCHEMA = { type: 'string', pattern: '^[A-Za-z][A-Za-z -]{0,59}$' };
export const METHOD_AUTHORING_RECIPE_ARTIFACT_SCHEMA = { ...REQUIRED_ARTIFACT_SCHEMA, properties: { ...REQUIRED_ARTIFACT_SCHEMA.properties, subjectPrompt: METHOD_SUBJECT_PROMPT_SCHEMA } };
const replacementMarkSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['pngBase64', 'sha256', 'width', 'height', 'corner', 'size'],
  properties: {
    pngBase64: { type: 'string', minLength: 44, maxLength: MARK.maxPngBase64Length, pattern: '^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$' },
    sha256: hash,
    width: integer(MARK.maxDimension),
    height: integer(MARK.maxDimension),
    corner: enumeration('top-left', 'top-right', 'bottom-left', 'bottom-right'),
    size: { type: 'number', minimum: MARK.minSizeFraction, maximum: MARK.maxSizeFraction },
    inset: { type: 'number', minimum: 0, maximum: MARK.maxInsetFraction },
    insetX: { type: 'number', minimum: 0, maximum: MARK.maxInsetFraction },
    insetY: { type: 'number', minimum: 0, maximum: MARK.maxInsetFraction },
    placement: enumeration('canvas-anchor', 'surface-quad'),
  },
};
const logosSchema = {
  anyOf: [
    object({ policy: enumeration('keep', 'remove') }),
    object({ policy: enumeration('replace'), mark: replacementMarkSchema }),
  ],
};
const approvedMarginMarkSchema = object({
  pngBase64: { type: 'string', minLength: 44, maxLength: MARK.maxPngBase64Length, pattern: '^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$' },
  sha256: hash,
  width: integer(MARK.maxDimension),
  height: integer(MARK.maxDimension),
});
const marginTextSchema = {
  anyOf: [
    enumeration('check'),
    object({
      leaveOut: hash,
      marks: { type: 'array', minItems: 1, maxItems: MARK.maxApprovedMarginMarks, items: approvedMarginMarkSchema },
    }),
  ],
};

const capabilityLimitsSchema = object({
  maxCodeBytes: { type: 'integer', minimum: 1, maximum: CAP.maxCodeBytes },
  maxMemoryBytes: { type: 'integer', minimum: CAP.minMemoryBytes, maximum: CAP.maxMemoryBytes },
  maxFuel: { type: 'integer', minimum: CAP.minFuel, maximum: CAP.maxFuel },
  maxMilliseconds: { type: 'integer', minimum: CAP.minMilliseconds, maximum: CAP.maxMilliseconds },
});
const capabilityBaseProperties = {
  capabilityId: { type: 'string', pattern: '^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$' },
  name: { type: 'string', minLength: 1, maxLength: CAP.maxNameLength },
  sentence: { type: 'string', minLength: 1, maxLength: CAP.maxSentenceLength },
  runtime: enumeration('capability-js-v1'),
  stdRevision: enumeration('capability-std-v1', 'capability-std-v2'),
  runtimeDigest: hash,
  inputKind: enumeration('photo-rgba8', 'photo-and-set-summary'),
  limits: capabilityLimitsSchema,
  source: { type: 'string', minLength: 1, maxLength: CAP.maxCodeBytes },
  setReducerSource: { type: 'string', minLength: 1, maxLength: CAP.maxCodeBytes },
  sourceDigest: hash,
  proofDigest: hash,
  contentDigest: hash,
  enabled: { type: 'boolean' },
};
const capabilityBaseRequired = [
  'capabilityId', 'name', 'sentence', 'runtime', 'stdRevision', 'runtimeDigest',
  'stage', 'inputKind', 'outputKind', 'limits', 'source', 'sourceDigest', 'proofDigest', 'contentDigest',
] as const;
const capabilityRegionBoundSchema = (maxFraction: number) => object({
  scope: enumeration('corners', 'border-band', 'exterior-only', 'full-frame'),
  maxChangedFraction: { type: 'number', minimum: CAP.minChangedFraction, maximum: maxFraction },
});
const capabilityMeasurementSpecSchema = object({
  count: { type: 'integer', minimum: 1, maximum: CAP.maxMeasurementCount },
  min: { type: 'number', minimum: -CAP.maxMeasurementMagnitude, maximum: CAP.maxMeasurementMagnitude },
  max: { type: 'number', minimum: -CAP.maxMeasurementMagnitude, maximum: CAP.maxMeasurementMagnitude },
});
const capabilityMeasurementPassBandSchema = object({
  passMin: {
    type: 'array',
    minItems: 1,
    maxItems: CAP.maxMeasurementCount,
    items: { type: 'number', minimum: -CAP.maxMeasurementMagnitude, maximum: CAP.maxMeasurementMagnitude },
  },
  passMax: {
    type: 'array',
    minItems: 1,
    maxItems: CAP.maxMeasurementCount,
    items: { type: 'number', minimum: -CAP.maxMeasurementMagnitude, maximum: CAP.maxMeasurementMagnitude },
  },
});
const capabilityVariant = (
  stage: string,
  outputKind: string,
  extraProperties: Record<string, unknown>,
  extraRequired: readonly string[] = [],
) => ({
  type: 'object',
  additionalProperties: false,
  required: [...capabilityBaseRequired, ...extraRequired],
  properties: {
    ...capabilityBaseProperties,
    stage: enumeration(stage),
    outputKind: enumeration(outputKind),
    ...extraProperties,
  },
});
const capabilitiesSchema = {
  type: 'array',
  minItems: 1,
  maxItems: CAP.maxCapabilities,
  items: {
    anyOf: [
      capabilityVariant('pre-subject', 'exclusion-mask', { regionBound: capabilityRegionBoundSchema(CAP.maxExclusionChangedFraction) }, ['regionBound']),
      capabilityVariant('post-subject', 'subject-mask', { regionBound: capabilityRegionBoundSchema(CAP.maxSubjectChangedFraction) }, ['regionBound']),
      capabilityVariant('pre-check', 'measurement', {
        measurementSpec: capabilityMeasurementSpecSchema,
        measurementPassBand: capabilityMeasurementPassBandSchema,
      }, ['measurementSpec']),
      capabilityVariant('pre-check', 'verdict', {}),
    ],
  },
};

export const GENERAL_IMAGE_METHOD_RECIPE_ARTIFACT_SCHEMA = {
  ...METHOD_AUTHORING_RECIPE_ARTIFACT_SCHEMA,
  properties: {
    ...METHOD_AUTHORING_RECIPE_ARTIFACT_SCHEMA.properties,
    targetProfile: {
      ...REQUIRED_ARTIFACT_SCHEMA.properties.targetProfile,
      properties: {
        ...REQUIRED_ARTIFACT_SCHEMA.properties.targetProfile.properties,
        shadow: enumeration('keep', 'remove', 'add'),
        tone: { anyOf: [...toneVariants, object({
          mode: enumeration('reference'), evidence: enumeration('project-photo'),
          photoId: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' },
          linearRgb: { anyOf: [rgb, { type: 'null' }] }, luminance: { type: 'number', exclusiveMinimum: 0, maximum: 1 },
        })] },
      },
    },
    helpers: {
      ...helperList,
      items: { anyOf: [...helperVariants.map(variant => variant === frame ? {
        ...frame, properties: { ...frame.properties, edgeClipped: enumeration('needs-check', 'anchor-flush') },
      } : variant), helper('reference-tone', {
        profileDigest: hash, evidence: enumeration('project-photo'),
        maximumEv: { type: 'number', minimum: 0, maximum: PROJECT_REFERENCE_MAX_EV },
      })] },
    },
    logos: logosSchema,
    maxEnlargement: { type: 'number', minimum: MARK.minEnlargement, maximum: MARK.maxEnlargement },
    whenTooSmall: enumeration('needs-check', 'keep-size'),
    keepSizeMinFill: { type: 'number', minimum: MARK.minKeepSizeMinFill, maximum: MARK.maxKeepSizeMinFill },
    marginText: marginTextSchema,
    capabilities: capabilitiesSchema,
  },
};

