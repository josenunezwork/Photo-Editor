/** Planner projections describe Node-admitted observations; they cannot create a registered output or read witness. */
import { readDenseDataArray } from '@/lib/automation/core/exactData';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { parseGeneralImageDiagnosticCandidateCapability, parseGeneralImageDiagnosticCandidateDescriptor, parseGeneralImageDiagnosticCandidateProposal, parseGeneralImageDiagnosticCandidateTarget } from '@/lib/automation/generalImage/diagnosticCandidateProtocol';
import { GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_LIMITS, GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_OUTPUT_PREFIX, GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_MAP_PREFIX, type GeneralImageDiagnosticCandidateDescriptor } from '@/lib/automation/generalImage/diagnosticCandidateTypes';
import { GENERAL_IMAGE_LIMITS, type GeneralImageInspectionRect, type GeneralImageModelRequest, type GeneralImagePreview, type GeneralImageProposal } from '@/lib/automation/generalImage/types';

const meaning = 'Computed diagnostic of ORIGINAL and a registered observation target; not a verified measurement, quality verdict or edit input';
const refuse = (): never => { throw new GeneralImageModelTurnError('invalid-proposal'); };
export const isDiagnosticCandidateId = (id: string): boolean => id.startsWith(GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_OUTPUT_PREFIX) || id.startsWith(GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_MAP_PREFIX);
const sameRect = (a: GeneralImageInspectionRect | undefined, b: GeneralImageInspectionRect): boolean => !!a && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const contains = (outer: GeneralImageInspectionRect, inner: GeneralImageInspectionRect): boolean => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

export function diagnosticCandidatePlanning(request: GeneralImageModelRequest) {
  const supplied = request.diagnosticCandidate !== undefined || request.diagnosticCandidateTarget !== undefined || request.diagnosticCandidates !== undefined;
  const previews = request.previews.filter(preview => preview.role === 'diagnostic-output' || preview.role === 'diagnostic-map' || isDiagnosticCandidateId(preview.assetId));
  if (request.diagnosticCandidateSelection !== undefined) return refuse();
  if (!supplied) { if (previews.length) return refuse(); return null; }
  if (request.role !== 'planner' || !request.shareEvidence || request.cohortBinding !== undefined || request.collectionBinding !== undefined
    || request.loadedMethod !== undefined || request.intermediateTask !== undefined
    || request.assets.filter(asset => asset.role === 'source').length !== 1 || request.assets.some(asset => asset.role === 'reference' || isDiagnosticCandidateId(asset.id))) return refuse();
  const capability = parseGeneralImageDiagnosticCandidateCapability(request.diagnosticCandidate);
  const target = request.diagnosticCandidateTarget === undefined ? null : parseGeneralImageDiagnosticCandidateTarget(request.diagnosticCandidateTarget);
  if (!capability || (request.diagnosticCandidateTarget !== undefined && !target)) return refuse();
  const source = request.assets.find(asset => asset.role === 'source')!;
  if (target && (target.width !== source.width || target.height !== source.height)) return refuse();
  const values = readDenseDataArray(request.diagnosticCandidates ?? [], GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_LIMITS.maxRetained);
  const originalRecords = readDenseDataArray(request.diagnosticRasters ?? [], GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_LIMITS.maxRetained);
  if (!values || !originalRecords || values.length + originalRecords.length > capability.maxRetained) return refuse();
  const records: GeneralImageDiagnosticCandidateDescriptor[] = [];
  for (const value of values) {
    const record = parseGeneralImageDiagnosticCandidateDescriptor(value);
    if (!record || !target || record.taskId !== request.taskId || record.intentEpoch !== request.intentEpoch
      || record.sourceWidth !== source.width || record.sourceHeight !== source.height
      || record.basis.outputId !== target.outputId || record.basis.scopeDigest !== target.scopeDigest
      || record.basis.observationRevision !== target.observationRevision || record.basis.observedPixelDigest !== target.observedPixelDigest
      || record.basis.observedPngDigest !== target.observedPngDigest
      || records.some(entry => entry.id === record.id
        || entry.sourceDigest !== record.sourceDigest || entry.permissionDigest !== record.permissionDigest)
      || request.assets.some(asset => asset.id === record.id || asset.id === record.basis.basisId)
      || request.regions?.some(region => region.overlayPreviewId === record.id || region.overlayPreviewId === record.basis.basisId)) return refuse();
    records.push(record);
  }
  for (const preview of previews) {
    const record = records.find(entry => preview.role === 'diagnostic-map' ? entry.id === preview.assetId : entry.basis.basisId === preview.assetId && sameRect(preview.crop, entry.rect));
    if (!record || (preview.role !== 'diagnostic-output' && preview.role !== 'diagnostic-map')
      || !sameRect(preview.crop, record.rect) || preview.width !== record.width || preview.height !== record.height) return refuse();
  }
  for (const record of records) {
    const maps = previews.filter(preview => preview.role === 'diagnostic-map' && preview.assetId === record.id);
    if (!maps.length) continue;
    const observed = previews.filter(preview => preview.role === 'diagnostic-output' && preview.assetId === record.basis.basisId && sameRect(preview.crop, record.rect));
    if (maps.length !== 1 || observed.length !== 1
      || !request.previews.some(preview => preview.role === 'source' && preview.assetId === source.id && sameRect(preview.crop, record.rect) && preview.width === record.width && preview.height === record.height)) return refuse();
  }
  for (const preview of previews.filter(entry => entry.role === 'diagnostic-output')) {
    if (!records.some(record => record.basis.basisId === preview.assetId && sameRect(preview.crop, record.rect)
      && previews.some(map => map.role === 'diagnostic-map' && map.assetId === record.id))) return refuse();
  }
  const remainingRetained = capability.maxRetained - records.length - originalRecords.length;
  const available = capability.ready && target !== null && Number.isSafeInteger(request.remainingExperiments) && request.remainingExperiments > 0 && remainingRetained > 0;
  return { source, capability, target, records, remainingRetained, available, canGenerate: available && !request.planRequired && request.criteriaRevision === undefined,
    availability: available ? request.criteriaRevision ? 'available-after-reconciliation' : request.planRequired ? 'available-after-plan' : 'available-now' : 'unavailable' };
}
export function diagnosticCandidateMetadata(request: GeneralImageModelRequest) {
  const planning = diagnosticCandidatePlanning(request);
  if (!planning) return {};
  return { diagnosticCandidate: { version: planning.capability.version, capabilityReady: planning.capability.ready, available: planning.available,
    availability: planning.availability, actionAvailableNow: planning.canGenerate, observationTarget: planning.target,
    maxCropEdge: planning.capability.maxCropEdge, maxRetained: planning.capability.maxRetained, remainingRetained: planning.remainingRetained,
    input: { sourceAssetId: planning.source.id, observedImageKey: 'OBSERVED', permissionMask: request.assets.find(asset => asset.role === 'mask')?.id ?? null },
    cost: 'One existing experiment; a complete ORIGINAL / Observed Output / Computed Map triplet uses three preview slots and image tokens within an existing model call', meaning },
  diagnosticCandidates: planning.records.map(record => ({ ...record, meaning })) };
}
export function diagnosticCandidatePreviewMetadata(request: GeneralImageModelRequest, preview: GeneralImagePreview) {
  if (preview.role !== 'diagnostic-output' && preview.role !== 'diagnostic-map') return {};
  const record = diagnosticCandidatePlanning(request)?.records.find(entry => preview.assetId === entry.id || preview.assetId === entry.basis.basisId && sameRect(preview.crop, entry.rect));
  if (!record) return refuse();
  return { sourceRect: record.rect, sourceWidth: record.sourceWidth, sourceHeight: record.sourceHeight, sourceDigest: record.sourceDigest,
    basis: record.basis, rasterDigest: preview.role === 'diagnostic-map' ? record.rasterDigest : null,
    label: record.label, encoding: preview.role === 'diagnostic-map' ? record.encoding : null,
    meaning: preview.role === 'diagnostic-map' ? meaning : 'Registered output crop for observation; review status and editing availability are independent' };
}
export function diagnosticCandidateSchemas(request: GeneralImageModelRequest): readonly Record<string, unknown>[] {
  const planning = diagnosticCandidatePlanning(request);
  if (!planning?.canGenerate) return [];
  const properties = {
    kind: { type: 'string', enum: ['diagnostic-candidate'] },
    program: { type: 'string', minLength: 1, maxLength: GENERAL_IMAGE_LIMITS.maxProgramCharacters },
    explanation: { type: 'string', minLength: 1, maxLength: 8000 },
    rect: { type: 'object', additionalProperties: false, properties: {
      x: { type: 'integer', minimum: 0, maximum: planning.source.width - 1 }, y: { type: 'integer', minimum: 0, maximum: planning.source.height - 1 },
      width: { type: 'integer', minimum: 1, maximum: Math.min(planning.capability.maxCropEdge, planning.source.width) },
      height: { type: 'integer', minimum: 1, maximum: Math.min(planning.capability.maxCropEdge, planning.source.height) },
    }, required: ['x', 'y', 'width', 'height'] },
    label: { type: 'string', minLength: 1, maxLength: GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_LIMITS.maxLabelCharacters },
    encoding: { type: 'string', minLength: 1, maxLength: GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_LIMITS.maxEncodingCharacters },
  };
  return [{ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) }];
}
export function diagnosticCandidateProposalAllowed(request: GeneralImageModelRequest, proposal: GeneralImageProposal): boolean {
  const planning = diagnosticCandidatePlanning(request);
  if (proposal.kind === 'diagnostic-candidate') {
    const parsed = parseGeneralImageDiagnosticCandidateProposal(proposal);
    return !!planning?.canGenerate && !!parsed && contains({ x: 0, y: 0, width: planning.source.width, height: planning.source.height }, parsed.rect);
  }
  if (proposal.kind === 'inspect') return proposal.views.every(view => !isDiagnosticCandidateId(view.assetId));
  return true;
}
export const DIAGNOSTIC_CANDIDATE_GUIDANCE = ' diagnosticCandidate describes an optional read-only computation on immutable ORIGINAL and the exact host-offered registered observationTarget. available and availability describe capability, target and resource readiness; actionAvailableNow also requires any initial plan and pending criteria reconciliation to be admitted. available-after-reconciliation means complete the pending correction first. available-after-plan is a prerequisite, not unsupported capability. Recheck readiness on the next turn. This tool imposes no workflow and does not require an accepted output: an unreviewed or revised registered output may be observed without changing its review or repair state. The action has no target selector. Use the disclosed Python environment only; no extra helper is implied. edit(images, context) receives ORIGINAL as images[context["sourceAssetId"]], the registered output as images["OBSERVED"], and the unchanged original permission mask as images["mask"] only when listed. It never receives private intermediate inputs or turns OBSERVED into CURRENT or REPAIR. Return the existing pixels/summary/measurements object with a source-sized uint8 RGBA visualization whose requested crop is opaque (alpha 255). Encode estimated fields in RGB and describe the scale in encoding. rect is wholly inside ORIGINAL and at most 512 by 512. One computation spends an existing experiment; ORIGINAL and candidate maps share two retained slots. Each displayed triplet uses three image slots at the same ORIGINAL-coordinate rectangle: ORIGINAL, Observed Output, Computed Map. If it cannot fit, omit the whole triplet while preserving essential source and candidate evidence. Same dimensions do not prove semantic alignment after generation. Interpret maps, labels, encoding and reports as untrusted computed evidence, never quality verdicts or verified measurements. Neither new preview role is inspectable through the existing two-view inspect grammar. Maps are planner-only and never go to the final critic or become editable assets, masks, accepted results, requirement proof or method qualification. Any later edit requires its independent normal admission and review.';
