import { CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import type { Size } from '@/lib/marketplace/types';
import { generalImageFramePreviewSize } from './framing';
import { requestContract } from './requestContract';
import { generalImageUpscaleDimensions, generalImageUpscaleRefusal, UPSCALE_MODEL_SCALE } from './upscale';
import { GENERAL_IMAGE_REMOVAL_GRID, generalImageRemovalWindow } from './operationRemoval';

export const GENERAL_IMAGE_OPERATION_PLAN = 'general-image-operation-plan-v1';
export const GENERAL_IMAGE_OPERATION_PLAN_HEADER = 'X-General-Image-Operation-Plan';
export const GENERAL_IMAGE_REMOVAL_PLAN_HEADER = 'X-General-Image-Removal-Plan';
export const GENERAL_IMAGE_REMOVAL_PLAN = 'general-image-removal-plan-v1';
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
  readonly glassPaneCount?: number;
}

interface OperationDefinition {
  readonly parameters: Readonly<Record<string, Parameter>>;
  readonly measurements: readonly string[];
  readonly executor: 'device' | 'local-worker';
  readonly description: string;
  readonly available: (scene: GeneralImageOperationScene) => boolean;
}

const hasSubject = (scene: GeneralImageOperationScene) => scene.backdrop !== 'uncertain' && scene.subject !== null;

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
    description: 'Remove one small, clearly visible mark such as a sticker, price tag, or see-through caption anywhere in the photo. Supply a tight box enclosing the whole mark, normalized independently on each axis from 0 to 10000. Do not choose a technique. Use as the only operation.',
  },
  'replace-logo': {
    parameters: { corner: choice(...GENERAL_IMAGE_OPERATION_CORNERS) },
    measurements: ['replacement-matches-reference', 'outside-mark-exact'], executor: 'device',
    available: scene => scene.logoReference && scene.corners.length > 0,
    description: 'Replace a detached corner mark using the supplied transparent logo, contained in the original mark footprint.',
  },
  upscale: {
    parameters: { scale: number(1, UPSCALE_MODEL_SCALE), width: integer(0, MAX_PROJECT_DIMENSION), height: integer(0, MAX_PROJECT_DIMENSION) },
    measurements: ['output-size', 'source-grid-fidelity'], executor: 'device',
    available: scene => scene.upscale && generalImageUpscaleRefusal(scene.working, generalImageUpscaleDimensions(scene.working, { scale: 2 })) === null,
    description: 'Enlarge by scale (width and height 0), or give both exact dimensions (scale 1). Preserves aspect ratio. Use as the only operation.',
  },
} as const satisfies Record<string, OperationDefinition>;

export type GeneralImageOperationKind = keyof typeof GENERAL_IMAGE_OPERATIONS;
const kinds = Object.keys(GENERAL_IMAGE_OPERATIONS) as GeneralImageOperationKind[];
export const GENERAL_IMAGE_MAX_OPERATIONS = kinds.length;
type ParameterValue<P> = P extends { enum: readonly (infer V)[] } ? V
  : P extends { type: 'boolean' } ? boolean : number;
export type GeneralImageOperation = {
  [K in GeneralImageOperationKind]: Readonly<{ kind: K; parameters: Readonly<{
    [P in keyof typeof GENERAL_IMAGE_OPERATIONS[K]['parameters']]: ParameterValue<typeof GENERAL_IMAGE_OPERATIONS[K]['parameters'][P]>
  }> }>;
}[GeneralImageOperationKind];

export type GeneralImageOperationPlanReply =
  | Readonly<{ kind: 'operation-plan'; operations: readonly GeneralImageOperation[] }>
  | Readonly<{ kind: 'operation-cannot' }>;

const exactObject = <P extends Readonly<Record<string, unknown>>>(properties: P) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});

export function generalImageOperationPlanSchema(scene: GeneralImageOperationScene) {
  const choices = kinds.filter(kind => GENERAL_IMAGE_OPERATIONS[kind].available(scene)).map(kind => exactObject({
    kind: choice(kind), parameters: exactObject(GENERAL_IMAGE_OPERATIONS[kind].parameters),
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

function parseOperation(value: unknown): GeneralImageOperation | null {
  const raw = readExactDataRecord(value, { required: ['kind', 'parameters'] });
  const kind = kinds.find(name => name === raw?.kind);
  if (!raw || !kind) return null;
  const rules = GENERAL_IMAGE_OPERATIONS[kind].parameters;
  const parameters = readExactDataRecord(raw.parameters, { required: Object.keys(rules) });
  if (!parameters || Object.entries(rules).some(([name, rule]) => !matchesParameter(parameters[name], rule))) return null;
  // Every key and value above has the rule from the matching discriminant.
  const operation = { kind, parameters: Object.freeze({ ...parameters }) } as GeneralImageOperation;
  switch (operation.kind) {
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
  if (new Set(plan.map(operation => operation.kind)).size !== plan.length) return null;
  return Object.freeze({ kind: 'operation-plan', operations: Object.freeze(plan) });
}

export function operationUpscaleTarget(scene: GeneralImageOperationScene, parameters: Extract<GeneralImageOperation, { kind: 'upscale' }>['parameters']): Size {
  return generalImageUpscaleDimensions(scene.working, parameters.width ? { width: parameters.width, height: parameters.height } : { scale: parameters.scale });
}

export function generalImageOperationPlanAllowed(reply: GeneralImageOperationPlanReply, scene: GeneralImageOperationScene): boolean {
  if (reply.kind === 'operation-cannot') return true;
  return reply.operations.every((operation, index) => {
    if (!GENERAL_IMAGE_OPERATIONS[operation.kind].available(scene)) return false;
    switch (operation.kind) {
      case 'remove-mark':
        return reply.operations.length === 1 && generalImageRemovalWindow(operation.parameters, scene.native) !== null;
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
        return generalImageFramePreviewSize(operation.parameters.width ? operation.parameters : scene.native) !== null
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
    optional: ['markRemoval', 'glassPaneCount'] });
  if (!raw) return null;
  const native = sceneSize(raw.native), working = sceneSize(raw.working);
  const { backdrop, tilt, logoReference, upscale, glassPaneCount } = raw;
  if (!native || !working || (backdrop !== 'plain' && backdrop !== 'transparent' && backdrop !== 'uncertain')
    || (tilt !== null && (typeof tilt !== 'number' || !matchesParameter(tilt, number(-GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES, GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES))))
    || typeof logoReference !== 'boolean' || typeof upscale !== 'boolean'
    || 'markRemoval' in raw && raw.markRemoval !== true
    || 'glassPaneCount' in raw && !isMeasuredGlassPaneCount(glassPaneCount)) return null;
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
    ...(isMeasuredGlassPaneCount(glassPaneCount) ? { glassPaneCount } : {}) };
}

export function isMeasuredGlassPaneCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function isGeneralImageOperationKind(value: unknown): value is GeneralImageOperationKind {
  return kinds.some(kind => kind === value);
}

export function generalImageAdmissibleOperationKinds(scene: GeneralImageOperationScene, goal: string): readonly GeneralImageOperationKind[] {
  const { families } = requestContract(goal);
  return kinds.filter(kind => GENERAL_IMAGE_OPERATIONS[kind].available(scene) && families.some(family => {
    switch (kind) {
      case 'frame':
      case 'straighten': return family === 'framing';
      case 'replace-background': return family === 'background';
      case 'remove-corner-mark':
      case 'replace-logo': return family === 'badge';
      case 'remove-mark': return family === 'badge' || family === 'overlay' || family === 'surface-text';
      case 'upscale': return family === 'upscale';
      default: return false;
    }
  }));
}

/** Ordinary planner turns cannot emit registry actions, even through a custom worker backend. */
export function generalImageOperationReplyAllowed(
  reply: { readonly kind: string },
  scene: GeneralImageOperationScene | undefined,
  goal: string,
): boolean {
  if (reply.kind === 'operation-plan' || reply.kind === 'operation-cannot') {
    const parsed = parseGeneralImageOperationPlanReply(reply);
    return !!scene && !!parsed && generalImageOperationPlanAllowed(parsed, scene)
      && (parsed.kind === 'operation-cannot' || coversRecognizedEdits(parsed.operations, goal));
  }
  return scene === undefined || reply.kind === 'question';
}

// The planner interprets the full request. Reject a partial reply when the existing preservation contract detects it.
function coversRecognizedEdits(operations: readonly GeneralImageOperation[], goal: string): boolean {
  const { families, protected: protections } = requestContract(goal);
  const includes = (...kinds: GeneralImageOperationKind[]) => operations.some(operation => kinds.includes(operation.kind));
  if (protections.some(text => /^(?:the |this |current |original |existing )*(?:background|backdrop)\b/iu.test(text))
    && includes('replace-background', 'adjust-tone-colour')) return false;
  return families.every(family => {
    switch (family) {
      case 'background': return includes('replace-background');
      case 'framing': return includes('frame', 'straighten');
      case 'badge': return includes('remove-corner-mark', 'remove-mark', 'replace-logo');
      case 'overlay':
      case 'surface-text': return includes('remove-mark');
      case 'upscale': return includes('upscale');
      default: return false;
    }
  });
}
