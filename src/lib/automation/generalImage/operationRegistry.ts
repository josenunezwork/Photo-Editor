import { assessGeneralImageSkillEvidence, GENERAL_IMAGE_TRUSTED_SKILL_EVIDENCE } from './operationSkillCards';
import { CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1 } from '@/lib/automation/core/modelOperationRanges';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import type { Size } from '@/lib/marketplace/types';
import { generalImageFramePreviewSize } from './framing';
import { generalImageUpscaleDimensions, generalImageUpscaleRefusal } from './upscale';
import { UPSCALE_MODEL_SCALE } from '@/lib/automation/core/upscaleLimits';
import {
  GENERAL_IMAGE_REMOVAL_GRID, GENERAL_IMAGE_REMOVAL_MAX_MARKS, generalImageRemovalBoxesDisjoint, generalImageRemovalWindow,
} from './operationRemoval';

export const GENERAL_IMAGE_OPERATION_PLAN = 'general-image-operation-plan-v1';
export const GENERAL_IMAGE_OPERATION_PLAN_HEADER = 'X-General-Image-Operation-Plan';
export const GENERAL_IMAGE_REMOVAL_PLAN_HEADER = 'X-General-Image-Removal-Plan';
export const GENERAL_IMAGE_REMOVAL_PLAN = 'general-image-removal-plan-v1';
export const GENERAL_IMAGE_TYPED_FAMILIES_HEADER = 'X-General-Image-Typed-Families';
export const GENERAL_IMAGE_OPERATION_PREVIEW_EDGE = 768;
export const GENERAL_IMAGE_OPERATION_PREVIEW_CHARACTERS = 3_200_000;
export const GENERAL_IMAGE_OPERATION_CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
export const GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES = 15;

type Parameter = Readonly<
  { type: 'integer' | 'number'; minimum: number; maximum: number }
  | { type: 'string'; enum: readonly string[] }
  | { type: 'boolean' }
>;
const integer = (minimum: number, maximum: number) => ({ type: 'integer', minimum, maximum } as const);
const number = (minimum: number, maximum: number) => ({ type: 'number', minimum, maximum } as const);
const choice = <const Values extends readonly string[]>(...values: Values) => ({ type: 'string', enum: values } as const);

function toneParameter(kind: 'exposure' | 'temperature' | 'vibrance', name: string) {
  const range = CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1[kind]?.find(([field]) => field === name);
  if (!range) throw new Error('Missing model range for a registered tone control.');
  return integer(range[1], range[2]);
}

export type OperationCorner = typeof GENERAL_IMAGE_OPERATION_CORNERS[number];
export interface GeneralImageOperationScene {
  readonly native: Size;
  readonly working: Size;
  readonly backdrop: 'plain' | 'transparent' | 'uncertain';
  readonly subject: Readonly<{ x: number; y: number; width: number; height: number }> | null;
  readonly tilt: number | null;
  readonly corners: readonly OperationCorner[];
  readonly logoReference: boolean;
  readonly upscale: boolean;
  readonly markRemoval?: true;
  readonly localSkills?: 'evaluation' | 'qualified';
  readonly localSkillSegmentation?: true;
  readonly enabledTypedFamilies?: readonly GeneralImageTypedCoverageFamily[];
  readonly glassPaneCount?: number;
  /**
   * The subject box comes from the mid-tone sweep test (a plain darker or tinted sweep the shared light-sweep
   * cutout refuses), not from a framing matte: studio-shadow is offered, frame and replace-background are not.
   */
  readonly midToneSweep?: true;
}

interface OperationDefinition {
  readonly parameters: Readonly<Record<string, Parameter>>;
  readonly measurements: readonly string[];
  readonly executor: 'device' | 'local-worker';
  readonly description: string;
  readonly available: (scene: GeneralImageOperationScene) => boolean;
}

const hasSubject = (scene: GeneralImageOperationScene) => scene.backdrop !== 'uncertain' && scene.subject !== null && !scene.midToneSweep;
const hasLocalMatte = (scene: GeneralImageOperationScene) => scene.localSkills !== undefined
  && !scene.logoReference && (hasSubject(scene) || scene.localSkillSegmentation === true);
const regionCoordinate = integer(0, GENERAL_IMAGE_REMOVAL_GRID);
const regionBox = { left: regionCoordinate, top: regionCoordinate, right: regionCoordinate, bottom: regionCoordinate };
const rgb = { red: integer(0, 255), green: integer(0, 255), blue: integer(0, 255) };
export const GENERAL_IMAGE_STUDIO_SHADOW_DEFAULTS = { light: 'top-front', strength: 0.5 } as const;

export const GENERAL_IMAGE_LOCAL_SKILL_VARIANTS = {
  'recolor-surface': { strength: number(0.5, 1), featherPx: number(0, 4) },
  'ground-composite': { harmonize: number(0, 1), contact: number(0, 0.8) },
  'cutout-background': { edgeSoftness: number(0.5, 1.5) },
  'masked-tone': { exposureMilliEv: toneParameter('exposure', 'exposureMilliEv') },
} as const satisfies Record<string, Readonly<Record<string, Parameter>>>;

export type GeneralImageLocalSkillKind = keyof typeof GENERAL_IMAGE_LOCAL_SKILL_VARIANTS;
export function isGeneralImageLocalSkill(kind: string): kind is GeneralImageLocalSkillKind {
  return Object.hasOwn(GENERAL_IMAGE_LOCAL_SKILL_VARIANTS, kind);
}

function validLocalSkillBox(parameters: { left: number; top: number; right: number; bottom: number }): boolean {
  return parameters.left < parameters.right && parameters.top < parameters.bottom;
}

// The same parameter rules build the model schema and parse its answer on both sides of the worker.
export const GENERAL_IMAGE_OPERATIONS = {
  frame: {
    parameters: { width: integer(0, MAX_PROJECT_DIMENSION), height: integer(0, MAX_PROJECT_DIMENSION),
      square: { type: 'boolean' }, margin: number(0, 0.49), marginPixels: integer(0, MAX_PROJECT_DIMENSION) },
    measurements: ['output-size', 'subject-position', 'subject-fill'], executor: 'device', available: hasSubject,
    description: 'Center a fully visible product. Use width and height 0 for native size (short edge when square), and marginPixels 0 when using a fractional margin. Do not use for a selective crop or vignette.',
  },
  straighten: {
    parameters: { width: integer(0, MAX_PROJECT_DIMENSION), height: integer(0, MAX_PROJECT_DIMENSION) },
    measurements: ['output-size', 'residual-tilt'], executor: 'device', available: scene => scene.tilt !== null,
    description: 'Correct measured roll with a centered crop. Use width and height 0 to keep the native dimensions. Does not fix perspective or keystoning.',
  },
  'replace-background': {
    parameters: { mode: choice('solid', 'transparent'), red: integer(0, 255), green: integer(0, 255), blue: integer(0, 255) },
    measurements: ['output-size', 'background-match', 'subject-retained'], executor: 'device', available: hasSubject,
    description: 'Replace the background with a solid RGB color or transparency. Use zeros for transparent RGB. Does not change the product color or replace a scene.',
  },
  'adjust-tone-colour': {
    parameters: { exposureMilliEv: toneParameter('exposure', 'exposureMilliEv'), temperaturePermille: toneParameter('temperature', 'temperaturePermille'),
      tintPermille: toneParameter('temperature', 'tintPermille'), saturationPermille: toneParameter('vibrance', 'saturationPermille') },
    measurements: ['tone-direction', 'alpha-preserved'], executor: 'device', available: () => true,
    description: 'Apply whole-photo editable exposure, white balance, or saturation. Use zero for unchanged controls. Does not cover subject-only corrections or a protected backdrop.',
  },
  'remove-corner-mark': {
    parameters: { corner: choice(...GENERAL_IMAGE_OPERATION_CORNERS) },
    measurements: ['corner-mark-removed', 'outside-mark-exact'], executor: 'device', available: scene => scene.corners.length > 0,
    description: 'Clear an isolated graphic on a uniform corner. Does not cover lettering or graphics on the subject.',
  },
  'remove-mark': {
    parameters: { left: integer(0, GENERAL_IMAGE_REMOVAL_GRID), top: integer(0, GENERAL_IMAGE_REMOVAL_GRID),
      right: integer(0, GENERAL_IMAGE_REMOVAL_GRID), bottom: integer(0, GENERAL_IMAGE_REMOVAL_GRID) },
    measurements: ['outside-mark-exact', 'alpha-preserved'], executor: 'local-worker',
    available: scene => scene.markRemoval === true && !scene.logoReference,
    description: 'Remove a clearly visible mark such as a sticker, price tag, caption, or overlay text anywhere in the photo. Supply a tight box enclosing the whole mark (including any faint outline or shadow), normalized independently on each axis from 0 to 10000. Do not choose a technique. Use one remove-mark per separate mark (up to 4 disjoint marks), with no other operations.',
  },
  'replace-logo': {
    parameters: { corner: choice(...GENERAL_IMAGE_OPERATION_CORNERS) },
    measurements: ['replacement-matches-reference', 'outside-mark-exact'], executor: 'device',
    available: scene => scene.logoReference && scene.corners.length > 0,
    description: 'Replace a detached corner mark using the supplied logo, aligned to the original mark.',
  },
  upscale: {
    parameters: { scale: number(1, UPSCALE_MODEL_SCALE), width: integer(0, MAX_PROJECT_DIMENSION), height: integer(0, MAX_PROJECT_DIMENSION) },
    measurements: ['output-size', 'source-grid-fidelity'], executor: 'device',
    available: scene => scene.upscale && generalImageUpscaleRefusal(scene.working, generalImageUpscaleDimensions(scene.working, { scale: 2 })) === null,
    description: 'Enlarge by scale (width and height 0), or give both exact dimensions (scale 1). Preserves aspect ratio. Use as the only operation.',
  },
  'recolor-surface': {
    parameters: { ...regionBox, ...rgb },
    measurements: ['colour-distance', 'uniformity', 'rim-preserved', 'outside-support-exact'],
    executor: 'local-worker', available: scene => hasLocalMatte(scene) && scene.localSkillSegmentation === true,
    description: 'Recolour one clearly identifiable painted surface to the requested RGB while automatically preserving neutral metal hardware, white holes, and shading. Enclose the surface in a tight source box on the 0–10000 grid. Use the same box and RGB for all variants.',
  },
  'ground-composite': {
    parameters: { ...regionBox, floorLeft: regionCoordinate, floorTop: regionCoordinate,
      floorRight: regionCoordinate, floorBottom: regionCoordinate },
    measurements: ['edge-fringe', 'scene-cast', 'floor-only-shadow', 'outside-support-exact'],
    executor: 'local-worker', available: scene => scene.localSkills !== undefined && scene.localSkillSegmentation === true && !scene.logoReference,
    description: 'Ground a single identifiable subject with a contact shadow on the surrounding floor. Supply a tight subject box and a separate floor box on the 0–10000 source grid. Preserve the product interior exactly.',
  },
  'cutout-background': {
    parameters: { ...regionBox, mode: choice('solid', 'transparent'), ...rgb },
    measurements: ['matte-confidence', 'edge-fringe', 'subject-retained'],
    executor: 'device', available: hasLocalMatte,
    description: 'Isolate a single distinct subject within a tight source box on the 0–10000 grid. Replace its surroundings with solid RGB or transparency. Use zero RGB for transparency. Does not generate a new scene.',
  },
  'masked-tone': {
    parameters: { ...regionBox, targetLuma: integer(1, 254), direction: choice('brighter', 'darker') },
    measurements: ['target-luma', 'outside-support-exact'],
    executor: 'device', available: hasLocalMatte,
    description: 'Apply editable exposure inside one tight subject box on the 0–10000 source grid. State the intended mean luma (8-bit sRGB) and direction. Every variant must adjust exposure in that direction.',
  },
} as const satisfies Record<string, OperationDefinition>;

export type GeneralImageOperationKind = keyof typeof GENERAL_IMAGE_OPERATIONS;
export const GENERAL_IMAGE_LAYER_OPERATIONS = {
  ...GENERAL_IMAGE_OPERATIONS,
  // A LayerProgram composes layers, so the v2 one-operation rule does not apply.
  'remove-mark': {
    ...GENERAL_IMAGE_OPERATIONS['remove-mark'],
    description: 'Remove printed or overlaid marks such as a price sticker, caption or overlay text. Ground where on the mark and supply a tight box enclosing the whole mark (with any faint outline or shadow), normalized on each axis from 0 to 10000. Use one layer per separate mark.',
  },
  // The layer source reads only exposureMilliEv; the where matte bounds the change.
  'masked-tone': {
    ...GENERAL_IMAGE_OPERATIONS['masked-tone'],
    parameters: GENERAL_IMAGE_LOCAL_SKILL_VARIANTS['masked-tone'],
    description: 'Apply editable exposure inside the where matte only. Set exposureMilliEv to the signed change (1000 = one stop brighter, negative darkens).',
  },
  'match-reference-look': {
    parameters: {},
    measurements: ['tone-direction', 'alpha-preserved'],
    executor: 'device',
    available: (scene: GeneralImageOperationScene & { readonly toneReference?: true }) => scene.toneReference === true,
    description: 'Match the single attached studio photo’s exposure, white balance and backdrop brightness using neutral anchors. Use a pre patch on whole-photo with detail="none" and reframe=null. Use params={"backdropOnly":true} for an explicit backdrop-only request, otherwise params={}.',
  },
  'studio-shadow': {
    parameters: { light: choice('top-front', 'front-left', 'front-right'), strength: number(0.1, 1) },
    measurements: ['effect-present', 'outside-support-exact'],
    executor: 'device', available: scene => (scene.backdrop === 'plain' || scene.midToneSweep === true) && scene.subject !== null,
    description: 'Add a soft contact and drop shadow under a product on a plain studio backdrop. Use a pre patch with where={part:"backdrop"} and detail="none". The host finds the product base. Use light="top-front" by default (or "front-left"/"front-right" for directional light) and strength=0.5 for a subtle shadow.',
  },
  'repair-compression': {
    parameters: {},
    measurements: ['compression-artefacts', 'outside-artefact-exact'],
    executor: 'device', available: () => true,
    description: 'Repair JPEG compression artefacts (8×8 blockiness, ringing beside edges, blurred colour edges) without inventing detail. Use for requests to fix compression, JPEG artefacts, blockiness or pixelation, or as a first clean-up before other edits. Use a pre patch on whole-photo with detail="none" and params={}. Pixels with no measured artefact stay exact.',
  },
  'repair-glare': {
    parameters: {},
    measurements: ['specular-glare', 'outside-glare-exact'],
    executor: 'device', available: () => true,
    description: 'Reduce specular glare, hotspots and reflections of light on glossy packaging, glass, metal or plastic. Recovers the surface colour and the print visible under the reflection; white print and white surfaces are not reflections and stay unchanged. Use a pre patch with where on the product part (or whole-photo), detail="none" and params={}. Pixels with no measured reflection stay exact.',
  },
  // Offered only on lighting, colour-match or composite wording (see layerProgramOfferedOperations).
  'harmonize-appearance': {
    parameters: { mode: choice('wb-and-tone', 'directional-relight'), strength: number(0.1, 1) },
    measurements: ['scene-cast', 'outside-support-exact'],
    executor: 'device', available: () => true,
    description: 'Match a pasted object’s exposure, contrast and colour cast to the scene around it. Use a pre patch with where on that object only (never whole-photo), protect on labels, hardware or people, and detail="none". mode="wb-and-tone" for colour cast and brightness, "directional-relight" when scene light falls from one side; strength 0.75. Not for grounding a cutout on a floor (ground-composite).',
  },
} as const satisfies Record<string, OperationDefinition>;

const kinds = Object.keys(GENERAL_IMAGE_OPERATIONS) as GeneralImageOperationKind[];
export const GENERAL_IMAGE_MAX_OPERATIONS = kinds.filter(kind => !isGeneralImageLocalSkill(kind)).length;

export const GENERAL_IMAGE_TYPED_COVERAGE_FAMILIES = Object.freeze([
  'framing',
  'mark-removal',
  'catalogue',
  'upscale',
  'overlay-text',
  'color-variant',
  'old-badge',
  'compound-corner-framing',
  'composite',
  'cutout',
  'masked-exposure',
] as const);

export type GeneralImageTypedCoverageFamily = typeof GENERAL_IMAGE_TYPED_COVERAGE_FAMILIES[number];

export type GeneralImageTypedFamilyAllowlist = Readonly<Record<GeneralImageTypedCoverageFamily, boolean>>;

// Attribution table for diff-scoped evaluation only (no runtime routing).
export const GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST: GeneralImageTypedFamilyAllowlist = Object.freeze({
  framing: true,
  'mark-removal': true,
  catalogue: true,
  upscale: true,
  'overlay-text': true,
  'color-variant': true,
  'old-badge': true,
  'compound-corner-framing': true,
  composite: true,
  cutout: true,
  'masked-exposure': true,
});

export function isGeneralImageTypedCoverageFamily(value: unknown): value is GeneralImageTypedCoverageFamily {
  return typeof value === 'string' && (GENERAL_IMAGE_TYPED_COVERAGE_FAMILIES as readonly string[]).includes(value);
}

/** Parses a comma-separated list of opt-in typed coverage families into canonical registry order; null if invalid. */
export function parseGeneralImageTypedFamilyList(raw: string | null | undefined): readonly GeneralImageTypedCoverageFamily[] | null {
  if (raw === null || raw === undefined) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const parts = trimmed.split(',').map(part => part.trim());
  if (parts.some(part => !isGeneralImageTypedCoverageFamily(part))) return null;
  const selected = new Set(parts as GeneralImageTypedCoverageFamily[]);
  if (selected.size !== parts.length) return null;
  return Object.freeze(GENERAL_IMAGE_TYPED_COVERAGE_FAMILIES.filter(family => selected.has(family)));
}

/** Merges opt-in evaluation families onto the default registry allowlist without mutating the default table. */
export function resolveGeneralImageTypedFamilyAllowlist(
  enabled?: readonly GeneralImageTypedCoverageFamily[],
): GeneralImageTypedFamilyAllowlist {
  if (!enabled || enabled.length === 0) return GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST;
  const overrides = Object.fromEntries(enabled.map(family => [family, true]));
  return Object.freeze({ ...GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST, ...overrides });
}

export function generalImageSceneAllowlist(
  scene?: Pick<GeneralImageOperationScene, 'enabledTypedFamilies'>,
): GeneralImageTypedFamilyAllowlist {
  return resolveGeneralImageTypedFamilyAllowlist(scene?.enabledTypedFamilies);
}

export const GENERAL_IMAGE_OPERATION_COVERAGE_FAMILY: Readonly<Record<GeneralImageOperationKind, GeneralImageTypedCoverageFamily>> = Object.freeze({
  frame: 'framing',
  straighten: 'framing',
  'remove-mark': 'mark-removal',
  upscale: 'upscale',
  'remove-corner-mark': 'old-badge',
  'replace-logo': 'old-badge',
  'replace-background': 'cutout',
  'adjust-tone-colour': 'masked-exposure',
  'recolor-surface': 'color-variant',
  'ground-composite': 'composite',
  'cutout-background': 'cutout',
  'masked-tone': 'masked-exposure',
});

type ParameterValue<P> = P extends { enum: readonly (infer V)[] } ? V
  : P extends { type: 'boolean' } ? boolean : number;
export type GeneralImageOperation = {
  [K in GeneralImageOperationKind]: Readonly<{ kind: K; parameters: Readonly<{
    [P in keyof typeof GENERAL_IMAGE_OPERATIONS[K]['parameters']]: ParameterValue<typeof GENERAL_IMAGE_OPERATIONS[K]['parameters'][P]>
  }> } & (K extends GeneralImageLocalSkillKind ? { variants: readonly GeneralImageLocalSkillVariant<K>[] } : object)>;
}[GeneralImageOperationKind];

export type GeneralImageLocalSkillVariant<K extends GeneralImageLocalSkillKind> = Readonly<{
  [P in keyof typeof GENERAL_IMAGE_LOCAL_SKILL_VARIANTS[K]]: ParameterValue<typeof GENERAL_IMAGE_LOCAL_SKILL_VARIANTS[K][P]>
}>;
export type GeneralImageLocalSkillOperation = Extract<GeneralImageOperation, { kind: GeneralImageLocalSkillKind }>;

const MIN_VARIANTS = 2;
const MAX_VARIANTS = 3;

export type GeneralImageOperationPlanReply =
  | Readonly<{ kind: 'operation-plan'; operations: readonly GeneralImageOperation[] }>
  | Readonly<{ kind: 'operation-cannot' }>;

const exactObject = <P extends Readonly<Record<string, unknown>>>(properties: P) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});

export function generalImageOperationAvailable(kind: GeneralImageOperationKind, scene: GeneralImageOperationScene): boolean {
  return GENERAL_IMAGE_OPERATIONS[kind].available(scene) && (!isGeneralImageLocalSkill(kind) || scene.localSkills === 'evaluation'
    || assessGeneralImageSkillEvidence(GENERAL_IMAGE_TRUSTED_SKILL_EVIDENCE[kind] ?? null) === 'admitted');
}

export function generalImageOperationAllowedForGoal(
  kind: GeneralImageOperationKind,
  scene: GeneralImageOperationScene,
  _goal: string,
  _allowlist: GeneralImageTypedFamilyAllowlist = generalImageSceneAllowlist(scene),
): boolean {
  return generalImageOperationAvailable(kind, scene);
}

export function generalImageOperationPlanSchema(
  scene: GeneralImageOperationScene,
  goal?: string,
  allowlist: GeneralImageTypedFamilyAllowlist = generalImageSceneAllowlist(scene),
) {
  const choices = kinds.filter(kind => goal === undefined ? generalImageOperationAvailable(kind, scene)
    : generalImageOperationAllowedForGoal(kind, scene, goal, allowlist)).map(kind => exactObject({
    kind: choice(kind), parameters: exactObject(GENERAL_IMAGE_OPERATIONS[kind].parameters),
    ...(isGeneralImageLocalSkill(kind) ? { variants: { type: 'array', minItems: MIN_VARIANTS,
      maxItems: MAX_VARIANTS, items: exactObject(GENERAL_IMAGE_LOCAL_SKILL_VARIANTS[kind]) } } : {}),
  }));
  return exactObject({ proposal: { anyOf: [
    exactObject({ kind: choice('operation-cannot') }),
    exactObject({ kind: choice('operation-plan'), operations: {
      type: 'array', minItems: 1, maxItems: GENERAL_IMAGE_MAX_OPERATIONS, items: { anyOf: choices },
    } }),
    exactObject({ kind: choice('question'), question: { type: 'string' },
      options: { type: 'array', items: { type: 'string' } } }),
  ] } });
}

function matchesParameter(value: unknown, rule: Parameter): boolean {
  if (rule.type === 'boolean') return typeof value === 'boolean';
  if (rule.type === 'string') return typeof value === 'string' && rule.enum.includes(value);
  return typeof value === 'number' && Number.isFinite(value) && value >= rule.minimum && value <= rule.maximum
    && (rule.type !== 'integer' || Number.isSafeInteger(value));
}

function readParameters(value: unknown, rules: Readonly<Record<string, Parameter>>) {
  const parameters = readExactDataRecord(value, { required: Object.keys(rules) });
  return parameters && Object.entries(rules).every(([name, rule]) => matchesParameter(parameters[name], rule))
    ? Object.freeze(Object.fromEntries(Object.keys(rules).map(name => [name, parameters[name]]))) : null;
}

function readLocalSkillVariants(kind: GeneralImageLocalSkillKind, value: unknown) {
  const items = readDenseDataArray(value, MAX_VARIANTS);
  if (!items || items.length < MIN_VARIANTS) return null;
  const variants = items.map(item => readParameters(item, GENERAL_IMAGE_LOCAL_SKILL_VARIANTS[kind]));
  if (variants.some(variant => variant === null) || new Set(variants.map(variant => JSON.stringify(variant))).size !== variants.length) return null;
  return Object.freeze(variants);
}

function parseOperation(value: unknown): GeneralImageOperation | null {
  const raw = readExactDataRecord(value, { required: ['kind', 'parameters'], optional: ['variants'] });
  const kind = kinds.find(name => name === raw?.kind);
  if (!raw || !kind) return null;
  const parameters = readParameters(raw.parameters, GENERAL_IMAGE_OPERATIONS[kind].parameters);
  const variants = isGeneralImageLocalSkill(kind) ? readLocalSkillVariants(kind, raw.variants) : null;
  if (!parameters || (isGeneralImageLocalSkill(kind) ? !variants : 'variants' in raw)) return null;
  // Every key and value above has the rule from the matching discriminant.
  const operation = { kind, parameters, ...(variants ? { variants } : {}) } as GeneralImageOperation;
  switch (operation.kind) {
    case 'recolor-surface':
      if (!validLocalSkillBox(operation.parameters)) return null;
      break;
    case 'ground-composite': {
      const { floorLeft, floorTop, floorRight, floorBottom } = operation.parameters;
      if (!validLocalSkillBox(operation.parameters) || !validLocalSkillBox({ left: floorLeft, top: floorTop, right: floorRight, bottom: floorBottom })
        || operation.variants.some(variant => !variant.harmonize && !variant.contact)) return null;
      break;
    }
    case 'cutout-background': {
      const p = operation.parameters;
      if (!validLocalSkillBox(p) || p.mode === 'transparent' && (p.red || p.green || p.blue)) return null;
      break;
    }
    case 'masked-tone':
      if (!validLocalSkillBox(operation.parameters) || operation.variants.some(variant =>
        variant.exposureMilliEv * (operation.parameters.direction === 'brighter' ? 1 : -1) <= 0)) return null;
      break;
    case 'frame': {
      const { width, height, square, margin, marginPixels } = operation.parameters;
      if ((width === 0) !== (height === 0) || square && width !== height || width > 0 && !generalImageFramePreviewSize({ width, height })
        || marginPixels > 0 && margin > 0) return null;
      break;
    }
    case 'straighten': {
      const { width, height } = operation.parameters;
      if ((width === 0) !== (height === 0) || width > 0 && !generalImageFramePreviewSize({ width, height })) return null;
      break;
    }
    case 'replace-background':
      if (operation.parameters.mode === 'transparent' && (operation.parameters.red || operation.parameters.green || operation.parameters.blue)) return null;
      break;
    case 'adjust-tone-colour':
      if (Object.values(operation.parameters).every(value => value === 0)) return null;
      break;
    case 'remove-mark':
      if (operation.parameters.left >= operation.parameters.right || operation.parameters.top >= operation.parameters.bottom) return null;
      break;
    case 'upscale': {
      const { scale, width, height } = operation.parameters;
      if ((width === 0) !== (height === 0) || (width === 0 ? scale === 1 : scale !== 1)) return null;
      break;
    }
  }
  return Object.freeze(operation);
}

export function parseGeneralImageOperationPlanReply(value: unknown): GeneralImageOperationPlanReply | null {
  const cannot = readExactDataRecord(value, { required: ['kind'] });
  if (cannot?.kind === 'operation-cannot') return { kind: 'operation-cannot' };
  const raw = readExactDataRecord(value, { required: ['kind', 'operations'] });
  const operations = raw?.kind === 'operation-plan' ? readDenseDataArray(raw.operations, GENERAL_IMAGE_MAX_OPERATIONS)?.map(parseOperation) : null;
  if (!operations?.length || operations.some(operation => operation === null)) return null;
  const plan = operations.filter(operation => operation !== null);
  const allRemoveMarks = plan.every(operation => operation.kind === 'remove-mark');
  if (allRemoveMarks) {
    if (plan.length > GENERAL_IMAGE_REMOVAL_MAX_MARKS) return null;
  } else if (new Set(plan.map(operation => operation.kind)).size !== plan.length) return null;
  return Object.freeze({ kind: 'operation-plan', operations: Object.freeze(plan) });
}

export function operationUpscaleTarget(scene: GeneralImageOperationScene, parameters: Extract<GeneralImageOperation, { kind: 'upscale' }>['parameters']): Size {
  return generalImageUpscaleDimensions(scene.working, parameters.width ? { width: parameters.width, height: parameters.height } : { scale: parameters.scale });
}

export function generalImageOperationPlanAllowed(reply: GeneralImageOperationPlanReply, scene: GeneralImageOperationScene): boolean {
  if (reply.kind === 'operation-cannot') return true;
  return reply.operations.every((operation, index) => {
    if (!generalImageOperationAvailable(operation.kind, scene)) return false;
    switch (operation.kind) {
      case 'recolor-surface':
      case 'ground-composite':
      case 'cutout-background':
      case 'masked-tone':
        return reply.operations.length === 1;
      case 'remove-mark':
        return reply.operations.length <= GENERAL_IMAGE_REMOVAL_MAX_MARKS
          && reply.operations.every(entry => entry.kind === 'remove-mark')
          && generalImageRemovalWindow(operation.parameters, scene.native) !== null
          && reply.operations.slice(0, index).every(previous =>
            previous.kind === 'remove-mark' && generalImageRemovalBoxesDisjoint(previous.parameters, operation.parameters));
      case 'remove-corner-mark':
      case 'replace-logo':
        return scene.corners.includes(operation.parameters.corner) && reply.operations.slice(0, index)
          .every(previous => previous.kind === 'remove-corner-mark' || previous.kind === 'replace-logo')
          && !reply.operations.slice(0, index).some(previous =>
            (previous.kind === 'remove-corner-mark' || previous.kind === 'replace-logo') && previous.parameters.corner === operation.parameters.corner);
      case 'frame': {
        const { marginPixels, width, height, square } = operation.parameters;
        const size = width ? { width, height } : square ? { width: Math.min(scene.native.width, scene.native.height), height: Math.min(scene.native.width, scene.native.height) } : scene.native;
        return generalImageFramePreviewSize(size) !== null && marginPixels < Math.min(size.width, size.height) / 2;
      }
      case 'straighten':
        return (operation.parameters.width > 0 || scene.tilt !== null && Math.abs(scene.tilt) >= 0.25)
          && generalImageFramePreviewSize(operation.parameters.width ? operation.parameters : scene.native) !== null
          && reply.operations.slice(0, index).every(previous =>
            previous.kind === 'remove-corner-mark' || previous.kind === 'replace-logo');
      case 'adjust-tone-colour':
        return index === reply.operations.length - 1 && !reply.operations.some(previous =>
          previous.kind === 'replace-background' || previous.kind === 'replace-logo');
      case 'upscale':
        return reply.operations.length === 1 && generalImageUpscaleRefusal(scene.working, operationUpscaleTarget(scene, operation.parameters)) === null;
      default:
        return true;
    }
  });
}

function sceneSize(value: unknown): Size | null {
  const raw = readExactDataRecord(value, { required: ['width', 'height'] });
  return raw && typeof raw.width === 'number' && typeof raw.height === 'number' && generalImageFramePreviewSize({ width: raw.width, height: raw.height })
    ? { width: raw.width, height: raw.height } : null;
}

export function parseGeneralImageOperationScene(value: unknown): GeneralImageOperationScene | null {
  const raw = readExactDataRecord(value, { required: ['native', 'working', 'backdrop', 'subject', 'tilt', 'corners', 'logoReference', 'upscale'],
    optional: ['markRemoval', 'localSkills', 'localSkillSegmentation', 'enabledTypedFamilies', 'glassPaneCount', 'midToneSweep'] });
  if (!raw) return null;
  const native = sceneSize(raw.native), working = sceneSize(raw.working);
  const { backdrop, tilt, logoReference, upscale, glassPaneCount } = raw;
  if (!native || !working || (backdrop !== 'plain' && backdrop !== 'transparent' && backdrop !== 'uncertain')
    || (tilt !== null && (typeof tilt !== 'number' || !matchesParameter(tilt, number(-GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES, GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES))))
    || typeof logoReference !== 'boolean' || typeof upscale !== 'boolean'
    || 'markRemoval' in raw && raw.markRemoval !== true
    || 'localSkills' in raw && raw.localSkills !== 'evaluation' && raw.localSkills !== 'qualified'
    || 'localSkillSegmentation' in raw && (raw.localSkillSegmentation !== true || raw.localSkills === undefined)
    || 'glassPaneCount' in raw && !isMeasuredGlassPaneCount(glassPaneCount)
    || 'midToneSweep' in raw && (raw.midToneSweep !== true || backdrop === 'transparent' || raw.subject === null)) return null;
  let enabledTypedFamilies: readonly GeneralImageTypedCoverageFamily[] | undefined;
  if ('enabledTypedFamilies' in raw) {
    const rawFamilies = readDenseDataArray(raw.enabledTypedFamilies, GENERAL_IMAGE_TYPED_COVERAGE_FAMILIES.length);
    if (!rawFamilies?.length || rawFamilies.some(entry => !isGeneralImageTypedCoverageFamily(entry))) return null;
    const unique = GENERAL_IMAGE_TYPED_COVERAGE_FAMILIES.filter(family => rawFamilies.includes(family));
    if (unique.length !== rawFamilies.length) return null;
    enabledTypedFamilies = Object.freeze(unique);
  }
  const rawCorners = readDenseDataArray(raw.corners, GENERAL_IMAGE_OPERATION_CORNERS.length);
  const corners = GENERAL_IMAGE_OPERATION_CORNERS.filter(corner => rawCorners?.includes(corner));
  if (!rawCorners || corners.length !== rawCorners.length) return null;
  const box = readExactDataRecord(raw.subject, { required: ['x', 'y', 'width', 'height'] });
  let subject = null;
  if (box) {
    const { x, y, width, height } = box;
    if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number'
      || ![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0 || width <= 0 || height <= 0
      || x + width > working.width || y + height > working.height) return null;
    subject = { x, y, width, height };
  } else if (raw.subject !== null) return null;
  return { native, working, backdrop, subject, tilt, corners, logoReference, upscale, ...(raw.markRemoval ? { markRemoval: true } : {}),
    ...(raw.localSkills === 'evaluation' || raw.localSkills === 'qualified' ? { localSkills: raw.localSkills } : {}),
    ...(raw.localSkillSegmentation ? { localSkillSegmentation: true } : {}),
    ...(enabledTypedFamilies ? { enabledTypedFamilies } : {}),
    ...(isMeasuredGlassPaneCount(glassPaneCount) ? { glassPaneCount } : {}),
    ...(raw.midToneSweep === true ? { midToneSweep: true } : {}) };
}

export function isMeasuredGlassPaneCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function isGeneralImageOperationKind(value: unknown): value is GeneralImageOperationKind {
  return kinds.some(kind => kind === value);
}

export function generalImageAdmissibleOperationKinds(
  scene: GeneralImageOperationScene,
  _goal: string,
  _allowlist: GeneralImageTypedFamilyAllowlist = generalImageSceneAllowlist(scene),
): readonly GeneralImageOperationKind[] {
  return kinds.filter(kind => generalImageOperationAvailable(kind, scene));
}

export function generalImageOperationReplyAllowed(
  reply: { readonly kind: string },
  scene: GeneralImageOperationScene | undefined,
  _goal: string,
  _allowlist: GeneralImageTypedFamilyAllowlist = generalImageSceneAllowlist(scene),
): boolean {
  if (reply.kind === 'operation-plan' || reply.kind === 'operation-cannot') {
    const parsed = parseGeneralImageOperationPlanReply(reply);
    return !!scene && !!parsed && generalImageOperationPlanAllowed(parsed, scene);
  }
  return scene === undefined || reply.kind === 'question';
}
