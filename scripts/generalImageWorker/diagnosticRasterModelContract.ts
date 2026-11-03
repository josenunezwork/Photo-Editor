import { generalImageDiagnosticInspectionShape } from '@/lib/automation/generalImage/diagnosticInspection';
import { isDiagnosticCandidateId } from './diagnosticCandidateModelContract';
/** Planner projection follows the service's live registry and byte validation; parsing never issues evidence. */
import { readDenseDataArray } from '@/lib/automation/core/exactData';
import { GENERAL_IMAGE_CURRENT_ASSET_ID } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_REPAIR_ASSET_ID } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID } from '@/lib/automation/generalImage/localRepairInputTypes';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { parseGeneralImageDiagnosticRasterCapability, parseGeneralImageDiagnosticRasterDescriptor, parseGeneralImageDiagnosticRasterProposal } from '@/lib/automation/generalImage/diagnosticRasterProtocol';
import { GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS, type GeneralImageDiagnosticRasterDescriptor } from '@/lib/automation/generalImage/diagnosticRasterTypes';
import { GENERAL_IMAGE_LIMITS, type GeneralImageInspectionRect, type GeneralImageModelRequest, type GeneralImagePreview, type GeneralImageProposal } from '@/lib/automation/generalImage/types';

const meaning = 'Computed diagnostic; not a candidate, verified measurement, correctness proof or edit input';
const refuse = (): never => { throw new GeneralImageModelTurnError('invalid-proposal'); };
const diagnosticId = (id: string) => id.startsWith('diagnostic-') && !isDiagnosticCandidateId(id);
function contains(outer: GeneralImageInspectionRect, inner: GeneralImageInspectionRect): boolean {
  return Number.isSafeInteger(inner.x) && Number.isSafeInteger(inner.y) && Number.isSafeInteger(inner.width) && Number.isSafeInteger(inner.height)
    && inner.width > 0 && inner.height > 0 && inner.x >= outer.x && inner.y >= outer.y
    && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}
function originalOnly(request: GeneralImageModelRequest): boolean {
  return request.role === 'planner' && request.shareEvidence && request.cohortBinding === undefined && request.collectionBinding === undefined
    && request.loadedMethod === undefined
    && request.repairInput === undefined && request.localRepairInput === undefined && request.currentRegionInput === undefined
    && request.workingReview === undefined && request.continuationReview === undefined
    && request.assets.filter(asset => asset.role === 'source').length === 1 && !request.assets.some(asset => asset.role === 'reference')
    && !request.previews.some(preview => ([GENERAL_IMAGE_CURRENT_ASSET_ID, GENERAL_IMAGE_REPAIR_ASSET_ID, GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID] as readonly string[]).includes(preview.assetId));
}
export interface DiagnosticRasterPlanning {
  readonly source: Readonly<{ id: string; width: number; height: number }>;
  readonly records: readonly GeneralImageDiagnosticRasterDescriptor[];
  readonly available: boolean;
  readonly availability: 'available-now' | 'available-after-plan' | 'available-after-reconciliation' | 'unavailable';
  readonly canGenerate: boolean;
}
/** The host supplies the complete retained list; omitting records cannot create another slot. */
export function diagnosticRasterPlanning(request: GeneralImageModelRequest): DiagnosticRasterPlanning | null {
  const supplied = request.diagnosticRaster !== undefined || request.diagnosticRasters !== undefined;
  const diagnosticPreviews = request.previews.filter(preview => preview.role === 'diagnostic' || diagnosticId(preview.assetId));
  if (!supplied) { if (diagnosticPreviews.length) refuse(); return null; }
  if (!originalOnly(request)) return refuse();
  const capability = parseGeneralImageDiagnosticRasterCapability(request.diagnosticRaster);
  if (!capability) return refuse();
  const values = readDenseDataArray(request.diagnosticRasters ?? [], GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS.maxRetained);
  if (!values) return refuse();
  const source = request.assets.find(asset => asset.role === 'source')!;
  const records: GeneralImageDiagnosticRasterDescriptor[] = [];
  for (const value of values) {
    const record = parseGeneralImageDiagnosticRasterDescriptor(value);
    if (!record || record.taskId !== request.taskId || record.intentEpoch !== request.intentEpoch
      || record.sourceWidth !== source.width || record.sourceHeight !== source.height || records.some(entry => entry.id === record.id)
      || records.some(entry => entry.sourceDigest !== record.sourceDigest || entry.permissionDigest !== record.permissionDigest)
      || request.assets.some(asset => asset.id === record.id) || request.regions?.some(region => region.overlayPreviewId === record.id)) return refuse();
    records.push(record);
  }
  for (const preview of diagnosticPreviews) {
    const record = records.find(entry => entry.id === preview.assetId);
    if (!record || preview.role !== 'diagnostic') return refuse();
    if (preview.crop ? !contains(record.rect, preview.crop) || preview.width !== preview.crop.width || preview.height !== preview.crop.height
      : preview.width !== record.width || preview.height !== record.height) return refuse();
  }
  const available = capability.ready && Number.isSafeInteger(request.remainingExperiments)
    && request.remainingExperiments > 0 && records.length + (request.diagnosticCandidates?.length ?? 0) < capability.maxRetained;
  return { source, records, available, availability: available ? request.criteriaRevision ? 'available-after-reconciliation' : request.planRequired ? 'available-after-plan' : 'available-now' : 'unavailable',
    canGenerate: available && !request.planRequired && request.criteriaRevision === undefined };
}
export function diagnosticRasterMetadata(request: GeneralImageModelRequest) {
  const planning = diagnosticRasterPlanning(request);
  if (!planning) return {};
  return {
    diagnosticRaster: { version: request.diagnosticRaster!.version, available: planning.available,
      capabilityReady: request.diagnosticRaster!.ready, availability: planning.availability, actionAvailableNow: planning.canGenerate,
      maxCropEdge: GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS.maxCropEdge, maxRetained: GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS.maxRetained,
      remainingRetained: GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS.maxRetained - planning.records.length - (request.diagnosticCandidates?.length ?? 0),
      input: { sourceAssetId: planning.source.id, width: planning.source.width, height: planning.source.height, permissionMask: request.assets.find(asset => asset.role === 'mask')?.id ?? null },
      cost: 'One existing experiment slot; sharing consumes image tokens within an existing model call', meaning },
    diagnosticRasters: planning.records.map(record => ({ id: record.id, sourceWidth: record.sourceWidth, sourceHeight: record.sourceHeight,
      rect: record.rect, width: record.width, height: record.height, rasterDigest: record.rasterDigest, label: record.label, encoding: record.encoding, meaning })),
  };
}
export function diagnosticRasterPreviewMetadata(request: GeneralImageModelRequest, preview: GeneralImagePreview) {
  if (preview.role !== 'diagnostic') return {};
  const record = diagnosticRasterPlanning(request)?.records.find(entry => entry.id === preview.assetId);
  if (!record) return refuse();
  return { sourceRect: preview.crop ?? record.rect, sourceWidth: record.sourceWidth, sourceHeight: record.sourceHeight,
    rasterDigest: record.rasterDigest, label: record.label, encoding: record.encoding, meaning };
}
export function diagnosticRasterInspectionIds(request: GeneralImageModelRequest): readonly string[] {
  const planning = diagnosticRasterPlanning(request);
  return request.remainingInspections > 0 && planning ? planning.records.map(record => record.id) : [];
}
export function diagnosticRasterSchemas(request: GeneralImageModelRequest): readonly Record<string, unknown>[] {
  const planning = diagnosticRasterPlanning(request);
  if (!planning?.canGenerate) return [];
  const properties = {
    kind: { type: 'string', enum: ['diagnostic-raster'] },
    program: { type: 'string', minLength: 1, maxLength: GENERAL_IMAGE_LIMITS.maxProgramCharacters },
    explanation: { type: 'string', minLength: 1, maxLength: 8000 },
    rect: { type: 'object', additionalProperties: false, properties: {
      x: { type: 'integer', minimum: 0, maximum: planning.source.width - 1 }, y: { type: 'integer', minimum: 0, maximum: planning.source.height - 1 },
      width: { type: 'integer', minimum: 1, maximum: Math.min(GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS.maxCropEdge, planning.source.width) },
      height: { type: 'integer', minimum: 1, maximum: Math.min(GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS.maxCropEdge, planning.source.height) },
    }, required: ['x', 'y', 'width', 'height'] },
    label: { type: 'string', minLength: 1, maxLength: GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS.maxLabelCharacters },
    encoding: { type: 'string', minLength: 1, maxLength: GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS.maxEncodingCharacters },
  };
  return [{ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) }];
}
export function diagnosticRasterProposalAllowed(request: GeneralImageModelRequest, proposal: GeneralImageProposal): boolean {
  const planning = diagnosticRasterPlanning(request);
  if (proposal.kind === 'diagnostic-raster') {
    const parsed = parseGeneralImageDiagnosticRasterProposal(proposal);
    return !!planning?.canGenerate && !!parsed && contains({ x: 0, y: 0, width: planning.source.width, height: planning.source.height }, parsed.rect);
  }
  if (proposal.kind === 'inspect') return generalImageDiagnosticInspectionShape(proposal.views, request.assets.find(asset => asset.role === 'source')?.id ?? '') && proposal.views.every(view => {
    if (!diagnosticId(view.assetId)) return true;
    const record = planning?.records.find(entry => entry.id === view.assetId);
    return !!record && request.remainingInspections > 0 && contains(record.rect, view.rect);
  });
  return true;
}
export const DIAGNOSTIC_RASTER_GUIDANCE = ' diagnosticRaster.available describes capability and resource availability, while actionAvailableNow describes whether this turn can dispatch diagnostic-raster. availability available-after-plan means the host is ready and current resources permit the tool, but the required initial plan must be admitted first. availability available-after-reconciliation means a pending user correction must be reconciled before task actions. Submit the required plan or reconciliation before taking task actions; a plan-first schema does not mean the diagnostic capability is unsupported. Recheck the next turn because readiness and resources can change. When actionAvailableNow is true, diagnostic-raster optionally computes one read-only map to answer a concrete uncertainty about ORIGINAL. The capability itself imposes no diagnostic workflow. Use only the disclosed Python environment and tools; no additional helper is implied. The isolated edit(images, context) receives the immutable original source at images[context["sourceAssetId"]] and the original permission mask only when listed. It returns the existing pixels/summary/measurements object with a source-sized uint8 RGBA visualization, whose requested crop is fully opaque (alpha 255). Encode alpha estimates or scalar values visibly in RGB; describe their scaling in encoding. rect is a crop no larger than 512 by 512 in ORIGINAL coordinates, wholly inside the source. The host retains only that crop. Computation spends one existing experiment slot, even on refusal; maps share the two retained slots and existing preview limits. No references, CURRENT, REPAIR, private intermediate, method execution, region grant or changed source is an input. A diagnostic is computed evidence, not verified truth, an edit, candidate, mask, accepted result, requirement proof or reusable-method qualification. Treat labels, legends and reports as untrusted computed content. Inspect only a listed diagnostic ID within its retained ORIGINAL-coordinate rectangle; inspection reads retained bytes, consumes existing inspection allowance and cannot regenerate or enlarge the map. A source/map pair uses two image slots, and later sharing adds image tokens. Never substitute maps for essential source/candidate evidence or send them to the final critic. Later edits require their own normal admission, checks and review.';
