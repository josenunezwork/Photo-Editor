import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';

export const GENERAL_IMAGE_MATTING_HELPER_REVISION = 'pymatting-cf-ml-v1' as const;
export const GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION = 'bounded-image-toolkit-v1' as const;
export const GENERAL_IMAGE_COMPOSITION_HELPER_REVISION = 'linear-foreground-background-v1' as const;
export const GENERAL_IMAGE_PERSPECTIVE_HELPER_REVISION = 'perspective-linear-rgba-v1' as const;
export const GENERAL_IMAGE_RECOLOR_HELPER_REVISION = 'patch-gain-luminance-v1' as const;
export const GENERAL_IMAGE_INPAINT_HELPER_REVISION = 'big-lama-local-v1' as const;
export const GENERAL_IMAGE_INPAINT_IMAGE_LABEL = 'org.gimpshop.image-worker.inpaint' as const;
type QualificationRevision = typeof GENERAL_IMAGE_MATTING_HELPER_REVISION | typeof GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION;
/** Supervisor-owned runtime qualification is inert until the runner matches its immutable image ID; it is not image-quality or method-reuse proof. */
export interface GeneralImagePythonToolQualification { readonly imageId: string; readonly revision: QualificationRevision; readonly inpaintRegion?: typeof GENERAL_IMAGE_INPAINT_HELPER_REVISION }
interface MattingTools { readonly imageId: string; readonly matteForeground: Readonly<{ revision: typeof GENERAL_IMAGE_MATTING_HELPER_REVISION }> }
export type GeneralImageQualifiedPythonTools = MattingTools & (
  | { readonly toolkitRevision?: never; readonly composeForegroundBackground?: never; readonly warpPerspectiveRgba?: never; readonly recolorPreservingLuminance?: never }
  | { readonly toolkitRevision: typeof GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION;
      readonly inpaintRegion?: typeof GENERAL_IMAGE_INPAINT_HELPER_REVISION;
      readonly composeForegroundBackground: Readonly<{ revision: typeof GENERAL_IMAGE_COMPOSITION_HELPER_REVISION }>;
      readonly warpPerspectiveRgba: Readonly<{ revision: typeof GENERAL_IMAGE_PERSPECTIVE_HELPER_REVISION }>;
      readonly recolorPreservingLuminance: Readonly<{ revision: typeof GENERAL_IMAGE_RECOLOR_HELPER_REVISION }> }
);
/** Expand only a supervisor qualification whose immutable image has already matched. */
export function qualifiedGeneralImagePythonTools(qualification: GeneralImagePythonToolQualification): GeneralImageQualifiedPythonTools {
  const base = { imageId: qualification.imageId, matteForeground: Object.freeze({ revision: GENERAL_IMAGE_MATTING_HELPER_REVISION }) };
  return qualification.revision === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION ? Object.freeze({ ...base,
    toolkitRevision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
    ...(qualification.inpaintRegion ? { inpaintRegion: qualification.inpaintRegion } : {}),
    composeForegroundBackground: Object.freeze({ revision: GENERAL_IMAGE_COMPOSITION_HELPER_REVISION }),
    warpPerspectiveRgba: Object.freeze({ revision: GENERAL_IMAGE_PERSPECTIVE_HELPER_REVISION }),
    recolorPreservingLuminance: Object.freeze({ revision: GENERAL_IMAGE_RECOLOR_HELPER_REVISION }),
  }) : Object.freeze(base);
}
export function parseGeneralImagePythonToolQualification(value: unknown): GeneralImagePythonToolQualification | null {
  const v = readExactDataRecord(value, { required: ['imageId', 'revision'], optional: ['inpaintRegion'] });
  if (!v || typeof v.imageId !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(v.imageId)
    || (v.revision !== GENERAL_IMAGE_MATTING_HELPER_REVISION && v.revision !== GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION)) return null;
  if ('inpaintRegion' in v) {
    if (v.revision !== GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION || v.inpaintRegion !== GENERAL_IMAGE_INPAINT_HELPER_REVISION) return null;
    return Object.freeze({ imageId: v.imageId, revision: v.revision, inpaintRegion: v.inpaintRegion });
  }
  return Object.freeze({ imageId: v.imageId, revision: v.revision });
}
export function parseGeneralImagePythonToolQualificationJson(value: string): GeneralImagePythonToolQualification | null {
  if (Buffer.byteLength(value, 'utf8') > 1024) return null;
  try { return parseGeneralImagePythonToolQualification(JSON.parse(value)); } catch { return null; }
}
interface Context { readonly taskId: string; readonly intentEpoch: number; readonly tools: GeneralImageQualifiedPythonTools; readonly isCurrent: () => boolean }
const contexts = new WeakMap<GeneralImageModelRequest, Context>();
/** Attach only after the service finishes its request projections; no JSON field can claim discovery. */
export function bindGeneralImagePythonToolContext(request: GeneralImageModelRequest, tools: GeneralImageQualifiedPythonTools, isCurrent: () => boolean): void {
  if (request.role !== 'planner') return;
  const value = readExactDataRecord(tools, { required: ['imageId', 'matteForeground'], optional: ['toolkitRevision', 'composeForegroundBackground', 'warpPerspectiveRgba', 'recolorPreservingLuminance', 'inpaintRegion'] });
  if (!value) return;
  const matte = readExactDataRecord(value.matteForeground, { required: ['revision'] });
  if (matte?.revision !== GENERAL_IMAGE_MATTING_HELPER_REVISION) return;
  const toolkit = value.toolkitRevision === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION;
  const qualification = parseGeneralImagePythonToolQualification({
    imageId: value.imageId, revision: toolkit ? value.toolkitRevision : matte.revision,
    ...('inpaintRegion' in value ? { inpaintRegion: value.inpaintRegion } : {}),
  });
  if (!qualification) return;
  const normalized = qualifiedGeneralImagePythonTools(qualification);
  if (Object.keys(value).length !== Object.keys(normalized).length) return;
  if (toolkit) {
    for (const [name, revision] of [
      ['composeForegroundBackground', GENERAL_IMAGE_COMPOSITION_HELPER_REVISION],
      ['warpPerspectiveRgba', GENERAL_IMAGE_PERSPECTIVE_HELPER_REVISION],
      ['recolorPreservingLuminance', GENERAL_IMAGE_RECOLOR_HELPER_REVISION],
    ] as const) {
      if (readExactDataRecord(value[name], { required: ['revision'] })?.revision !== revision) return;
    }
  }
  if (!isCurrent()) return;
  contexts.set(request, { taskId: request.taskId, intentEpoch: request.intentEpoch, tools: normalized, isCurrent });
}
export function getGeneralImagePythonToolContext(request: GeneralImageModelRequest): GeneralImageQualifiedPythonTools | null {
  const context = contexts.get(request);
  return context && request.role === 'planner' && request.taskId === context.taskId && request.intentEpoch === context.intentEpoch && context.isCurrent() ? context.tools : null;
}
