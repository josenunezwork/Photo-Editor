import { localMethodCatalog, localMethodIdentity } from '@/lib/automation/generalImage/methodLocalCatalog';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition, parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';

export interface HandBuiltMethodSettings {
  readonly name: string;
  readonly request: string;
  readonly margin: number;
  readonly background: '#ffffff' | '#f2f2f2';
  readonly shadow: 'keep' | 'remove';
  readonly anchorClipped?: boolean;
}
export const HAND_BUILT_DEFAULTS = Object.freeze({ margin: 0.075, background: '#ffffff' as const, shadow: 'keep' as const, size: 1200 });
const clip = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max);

export function newProjectMethodId(): string {
  return `method-${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

/**
 * A method built from the installed on-device steps, with no model involved. The person's words are its purpose;
 * margin is a bounded parameter, and background and shadow are fixed into the version they prove.
 */
export async function handBuiltMethodVersion(settings: HandBuiltMethodSettings): Promise<GeneralImageMethodVersion> {
  const catalog = await localMethodCatalog();
  const name = clip(settings.name, 80) || clip(settings.request, 80) || 'Consistent set';
  const definition = parseStoredGeneralImageMethodDefinition({
    schema: 'general-image-method-v6', name, purpose: clip(settings.request, 500) || name,
    appliesWhen: settings.anchorClipped ? 'One product with a usable cutout, including a product that runs off the photo edge'
      : 'One whole product the photo shows completely, on a plain or separable background',
    excludes: settings.anchorClipped ? 'Several products, busy scenes, or outlines that cannot be separated'
      : 'Several products, busy scenes, products cut off at the photo edge, or outlines that cannot be separated', guidance: '',
    parameters: [{ name: 'margin', type: 'number', min: 0.05, max: 0.2, default: Math.min(0.2, Math.max(0.05, settings.margin)) }], referenceSlots: [],
    artifact: { kind: 'recipe', execution: 'device-local', capabilityRevision: catalog.revision, referenceProfileDigest: null,
      targetProfile: { width: HAND_BUILT_DEFAULTS.size, height: HAND_BUILT_DEFAULTS.size, background: settings.background, tone: { mode: 'preserve' }, shadow: settings.shadow },
      limits: catalog.limits,
      helpers: [{ ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: { parameter: 'margin' }, ...(settings.anchorClipped ? { edgeClipped: 'anchor-flush' } : {}) },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('shadow'), preserve: settings.shadow === 'keep' }],
      recipe: { id: 'consistent-set', name, description: clip(settings.request, 500) || name, loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [
        { ...await localMethodIdentity('subject-position'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.025 },
        { ...await localMethodIdentity('subject-fill'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.04 },
        { ...await localMethodIdentity('background-evenness'), scope: 'background', unit: 'channel-rms', required: true, maximum: 4 },
        { ...await localMethodIdentity('background-residual'), scope: 'background', unit: 'channel-rms', required: true, maximum: 8 },
        { ...await localMethodIdentity('source-preservation'), scope: 'subject', unit: 'fraction', required: true, maximum: 0 },
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true }],
      onCheckFailure: 'needs-check' },
  });
  if (!definition) throw new Error('The on-device method could not be built.');
  return newProjectMethodVersion(definition, 'on-device');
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
  const { background, shadow } = d.artifact.targetProfile;
  const anchorClipped = frame ? frame.edgeClipped === 'anchor-flush' : fallback.anchorClipped;
  return { name: d.name, request: d.purpose, margin: typeof margin === 'number' && margin >= 0.05 && margin <= 0.2 ? margin : fallback.margin,
    ...(anchorClipped ? { anchorClipped: true } : {}),
    background: background === '#f2f2f2' || background === '#ffffff' ? background : fallback.background,
    shadow: shadow === 'remove' || shadow === 'keep' ? shadow : fallback.shadow };
}
