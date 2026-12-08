import type { LocalProjectReferenceTone } from '@/lib/automation/generalImage/methodLocalRunner';
import { localMethodCatalog, localMethodIdentity } from '@/lib/automation/generalImage/methodLocalCatalog';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition, parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import {
  GENERAL_IMAGE_METHOD_MARK_LIMITS,
  KEEP_SIZE_MIN_FILL,
  PROJECT_REFERENCE_MAX_EV,
  type GeneralImageMethodCapabilityBinding,
  type GeneralImageMethodLogos,
  type GeneralImageMethodMarginText,
  type GeneralImageMethodRecipeShadow,
  type GeneralImageMethodWhenTooSmall,
} from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodDefinition, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { HAND_BUILT_MAX_MARGIN, HAND_BUILT_MIN_MARGIN, handBuiltSizeIssue, validHandBuiltBackground } from '@/lib/automation/generalImage/methodHandBuiltLimits';
import type { Size } from '@/lib/marketplace/types';

export { HAND_BUILT_MAX_EDGE, HAND_BUILT_MAX_MARGIN, HAND_BUILT_MIN_MARGIN, handBuiltSizeIssue, validHandBuiltBackground,
  validHandBuiltEdge } from '@/lib/automation/generalImage/methodHandBuiltLimits';

export interface HandBuiltMethodSettings {
  readonly name: string;
  readonly request: string;
  readonly margin: number;
  readonly background: string;
  readonly shadow: GeneralImageMethodRecipeShadow;
  readonly referenceTone?: LocalProjectReferenceTone;
  readonly anchorClipped?: boolean;
  readonly size?: Size;
  readonly logos?: GeneralImageMethodLogos;
  readonly maxEnlargement?: number;
  readonly whenTooSmall?: GeneralImageMethodWhenTooSmall;
  readonly keepSizeMinFill?: number;
  readonly marginText?: GeneralImageMethodMarginText;
  readonly capabilities?: readonly GeneralImageMethodCapabilityBinding[];
}
export const HAND_BUILT_SIZES = {
  'square-1000': { width: 1000, height: 1000 },
  'square-1200': { width: 1200, height: 1200 },
  'square-1600': { width: 1600, height: 1600 },
  'square-2000': { width: 2000, height: 2000 },
  'portrait-1600-2000': { width: 1600, height: 2000 },
} as const;
export const HAND_BUILT_ENLARGEMENT_STEPS = [1, 1.25, 1.5] as const;
export const HAND_BUILT_MAX_ENLARGEMENT_DEFAULT = GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultEnlargement;
export const HAND_BUILT_WHEN_TOO_SMALL_DEFAULT: GeneralImageMethodWhenTooSmall = 'needs-check';
export const HAND_BUILT_MARGIN_TEXT_DEFAULT: GeneralImageMethodMarginText = 'check';
export const HAND_BUILT_LOGOS_DEFAULT: GeneralImageMethodLogos = Object.freeze({ policy: 'keep' });
export const HAND_BUILT_DEFAULTS = Object.freeze({
  margin: 0.075,
  background: '#ffffff',
  shadow: 'keep' as const,
  size: HAND_BUILT_SIZES['square-1200'],
  maxEnlargement: HAND_BUILT_MAX_ENLARGEMENT_DEFAULT,
});
const clip = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max);

export function newProjectMethodId(): string {
  return `method-${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

/**
 * A method built from the installed on-device steps, with no model involved. The person's words are its purpose;
 * margin is a bounded parameter. The target size, background and shadow are fixed into the version they prove.
 */
export async function handBuiltMethodVersion(settings: HandBuiltMethodSettings): Promise<GeneralImageMethodVersion> {
  const size = settings.size ?? HAND_BUILT_DEFAULTS.size;
  if (handBuiltSizeIssue(size) || !validHandBuiltBackground(settings.background)) throw new Error('The on-device look settings are invalid.');
  const catalog = await localMethodCatalog();
  const reference = settings.referenceTone;
  const name = clip(settings.name, 80) || clip(settings.request, 80) || 'Consistent set';
  const definition = parseStoredGeneralImageMethodDefinition({
    schema: 'general-image-method-v6', name, purpose: clip(settings.request, 500) || name,
    appliesWhen: settings.anchorClipped ? 'One whole product, or a product cut off by the frame on a transparent background'
      : 'One whole product the photo shows completely, on a plain or separable background',
    excludes: settings.anchorClipped ? 'Several products, busy scenes, or outlines that cannot be separated'
      : 'Several products, busy scenes, products cut off at the photo edge, or outlines that cannot be separated', guidance: '',
    parameters: [{ name: 'margin', type: 'number', min: HAND_BUILT_MIN_MARGIN, max: HAND_BUILT_MAX_MARGIN,
      default: Math.min(HAND_BUILT_MAX_MARGIN, Math.max(HAND_BUILT_MIN_MARGIN, settings.margin)) }], referenceSlots: [],
    artifact: { kind: 'recipe', execution: 'device-local', capabilityRevision: catalog.revision, referenceProfileDigest: reference?.profileDigest ?? null,
      targetProfile: { ...size, background: settings.background.toLowerCase(), tone: reference?.tone ?? { mode: 'preserve' }, shadow: settings.shadow },
      limits: catalog.limits,
      helpers: [{ ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: { parameter: 'margin' }, ...(settings.anchorClipped ? { edgeClipped: 'anchor-flush' } : {}) },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('shadow'), preserve: settings.shadow === 'keep' },
        ...(reference ? [{ ...await localMethodIdentity('reference-tone'), profileDigest: reference.profileDigest,
          evidence: reference.tone.evidence, maximumEv: PROJECT_REFERENCE_MAX_EV }] : [])],
      recipe: { id: 'consistent-set', name, description: clip(settings.request, 500) || name, loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [
        { ...await localMethodIdentity('subject-position'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.025 },
        { ...await localMethodIdentity('subject-fill'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.04 },
        { ...await localMethodIdentity('background-evenness'), scope: 'background', unit: 'channel-rms', required: true, maximum: 4 },
        { ...await localMethodIdentity('background-residual'), scope: 'background', unit: 'channel-rms', required: true, maximum: 8 },
        { ...await localMethodIdentity('source-preservation'), scope: 'subject', unit: 'fraction', required: true, maximum: 0 },
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true },
        ...(reference ? [{ ...await localMethodIdentity('tone-clipping'), scope: 'output', unit: 'fraction', required: true, maximum: 0 }] : [])],
      onCheckFailure: 'needs-check',
      logos: settings.logos ?? HAND_BUILT_LOGOS_DEFAULT,
      maxEnlargement: settings.maxEnlargement ?? HAND_BUILT_MAX_ENLARGEMENT_DEFAULT,
      ...(settings.whenTooSmall !== undefined ? { whenTooSmall: settings.whenTooSmall } : {}),
      ...(settings.keepSizeMinFill !== undefined
        ? { keepSizeMinFill: settings.keepSizeMinFill }
        : settings.whenTooSmall === 'keep-size'
          ? { keepSizeMinFill: KEEP_SIZE_MIN_FILL }
          : {}),
      ...(settings.marginText !== undefined ? { marginText: settings.marginText } : {}),
      ...(settings.capabilities?.length ? { capabilities: settings.capabilities } : {}),
    },
  });
  if (!definition) throw new Error('The on-device method could not be built.');
  return newProjectMethodVersion(definition, 'on-device');
}

/**
 * The person's "If a photo is too small" and "Maximum enlargement" choices, written over a Look the engine authored, so
 * the samples, the saved Look and the batch run all use them. A choice the person never made leaves the engine's own
 * value (or the runner default) in place; an explicit choice wins over whatever the engine wrote.
 */
export function withPersonSizeChoice(
  definition: Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v6' }>,
  settings: Pick<HandBuiltMethodSettings, 'maxEnlargement' | 'whenTooSmall' | 'keepSizeMinFill'>,
): Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v6' }> {
  const { maxEnlargement, whenTooSmall, keepSizeMinFill } = settings;
  if (maxEnlargement === undefined && whenTooSmall === undefined && keepSizeMinFill === undefined) return definition;
  const { artifact } = definition;
  const nextWhenTooSmall = whenTooSmall ?? artifact.whenTooSmall;
  const nextMinFill = keepSizeMinFill ?? artifact.keepSizeMinFill ?? (nextWhenTooSmall === 'keep-size' ? KEEP_SIZE_MIN_FILL : undefined);
  const next = parseStoredGeneralImageMethodDefinition({ ...definition, artifact: {
    ...artifact,
    ...(maxEnlargement !== undefined ? { maxEnlargement } : {}),
    ...(nextWhenTooSmall !== undefined ? { whenTooSmall: nextWhenTooSmall } : {}),
    ...(nextMinFill !== undefined ? { keepSizeMinFill: nextMinFill } : {}),
  } });
  if (!next || next.schema !== 'general-image-method-v6') throw new Error('The size choice could not be applied to this look.');
  return next;
}

export async function newProjectMethodVersion(definition: GeneralImageMethodDefinition, model: string): Promise<GeneralImageMethodVersion> {
  const contentDigest = await digestGeneralImageMethodDefinition(definition);
  const version = parseStoredGeneralImageMethodVersion({ methodId: newProjectMethodId(), version: 1,
    parentDigest: null, contentDigest, definition, provenance: { model, route: 'routine' } });
  if (!version) throw new Error('The on-device method could not be built.');
  return version;
}
/** Reads the person-facing settings back from a saved version, so a rename or change starts from them. */
export function handBuiltSettingsOf(version: GeneralImageMethodVersion, fallback: Pick<HandBuiltMethodSettings, 'margin' | 'background' | 'shadow' | 'anchorClipped'> = HAND_BUILT_DEFAULTS): HandBuiltMethodSettings | null {
  const d = version.definition;
  if (d.schema !== 'general-image-method-v6') return null;
  const frame = d.artifact.helpers.find(h => h.op === 'frame-subject');
  const binding = frame?.margin;
  const margin = typeof binding === 'number' ? binding : d.parameters.find(p => p.name === (binding?.parameter ?? 'margin'))?.default;
  const { width, height, background, shadow, tone } = d.artifact.targetProfile;
  const anchorClipped = frame ? frame.edgeClipped === 'anchor-flush' : fallback.anchorClipped;
  return { name: d.name, request: d.purpose, margin: typeof margin === 'number' && margin >= HAND_BUILT_MIN_MARGIN && margin <= HAND_BUILT_MAX_MARGIN ? margin : fallback.margin,
    ...(anchorClipped ? { anchorClipped: true } : {}),
    size: { width, height }, background: validHandBuiltBackground(background) ? background.toLowerCase() : fallback.background,
    shadow,
    ...(tone.mode === 'reference' && tone.evidence === 'project-photo' && d.artifact.referenceProfileDigest
      ? { referenceTone: { tone, profileDigest: d.artifact.referenceProfileDigest } } : {}),
    ...(d.artifact.logos !== undefined ? { logos: d.artifact.logos } : {}),
    ...(d.artifact.maxEnlargement !== undefined ? { maxEnlargement: d.artifact.maxEnlargement } : {}),
    ...(d.artifact.whenTooSmall !== undefined ? { whenTooSmall: d.artifact.whenTooSmall } : {}),
    ...(d.artifact.keepSizeMinFill !== undefined ? { keepSizeMinFill: d.artifact.keepSizeMinFill } : {}),
    ...(d.artifact.marginText !== undefined ? { marginText: d.artifact.marginText } : {}),
    ...(d.artifact.capabilities?.length ? { capabilities: d.artifact.capabilities } : {}) };
}
