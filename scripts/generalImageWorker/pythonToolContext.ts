import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';

export const GENERAL_IMAGE_MATTING_HELPER_REVISION = 'pymatting-cf-ml-v1' as const;
/** Supervisor-owned qualification is inert until the runner matches its actual immutable image ID. */
export interface GeneralImagePythonToolQualification { readonly imageId: string; readonly revision: typeof GENERAL_IMAGE_MATTING_HELPER_REVISION }
export interface GeneralImageQualifiedPythonTools { readonly imageId: string; readonly matteForeground: Readonly<{ revision: typeof GENERAL_IMAGE_MATTING_HELPER_REVISION }> }
export function parseGeneralImagePythonToolQualification(value: unknown): GeneralImagePythonToolQualification | null {
  const v = readExactDataRecord(value, { required: ['imageId', 'revision'] });
  return v && typeof v.imageId === 'string' && /^sha256:[a-f0-9]{64}$/.test(v.imageId) && v.revision === GENERAL_IMAGE_MATTING_HELPER_REVISION ? Object.freeze({ imageId: v.imageId, revision: GENERAL_IMAGE_MATTING_HELPER_REVISION }) : null;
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
  const value = readExactDataRecord(tools, { required: ['imageId', 'matteForeground'] });
  const helper = value ? readExactDataRecord(value.matteForeground, { required: ['revision'] }) : null;
  const qualification = helper && value ? parseGeneralImagePythonToolQualification({ imageId: value.imageId, revision: helper.revision }) : null;
  if (!qualification || !isCurrent()) return;
  contexts.set(request, { taskId: request.taskId, intentEpoch: request.intentEpoch, tools: Object.freeze({ imageId: qualification.imageId, matteForeground: Object.freeze({ revision: qualification.revision }) }), isCurrent });
}
export function getGeneralImagePythonToolContext(request: GeneralImageModelRequest): GeneralImageQualifiedPythonTools | null {
  const context = contexts.get(request);
  return context && request.role === 'planner' && request.taskId === context.taskId && request.intentEpoch === context.intentEpoch && context.isCurrent() ? context.tools : null;
}
