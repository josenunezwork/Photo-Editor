import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { digestCanonicalJson, sha256Text } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_LIMITS, type GeneralImagePreview, type GeneralImageRequirementInfo } from './types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA as VERSION, GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS as LIMIT, GENERAL_IMAGE_QUALITY_CATEGORIES, GENERAL_IMAGE_QUALITY_ORIGINS, GENERAL_IMAGE_QUALITY_DISPOSITIONS, GENERAL_IMAGE_QUALITY_SEVERITIES, GENERAL_IMAGE_QUALITY_CONFIDENCES, GENERAL_IMAGE_QUALITY_INTERVENTIONS, type GeneralImageQualityEvidenceCapability, type GeneralImageQualityBox, type GeneralImageQualityView, type GeneralImageQualityReviewContext, type GeneralImageQualityReviewIdentity, type GeneralImageQualityFinding, type GeneralImageQualityEvidence, type GeneralImageQualityCoverage } from './qualityEvidenceTypes';
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v);
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const count = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= LIMIT.observationCharacters;
const oneOf = <T extends string>(v: unknown, values: readonly T[]): v is T => typeof v === 'string' && values.includes(v as T);
function box(value: unknown, normalized: boolean): GeneralImageQualityBox | null {
  const v = readExactDataRecord(value, { required: ['x', 'y', 'width', 'height'] });
  if (!v || ![v.x, v.y, v.width, v.height].every(item => typeof item === 'number' && Number.isFinite(item) && (normalized || Number.isSafeInteger(item)))) return null;
  const { x, y, width, height } = v as unknown as GeneralImageQualityBox;
  return x >= 0 && y >= 0 && width > 0 && height > 0 && (!normalized || x + width <= 1 && y + height <= 1) ? Object.freeze({ x, y, width, height }) : null;
}
export function parseGeneralImageQualityEvidenceCapability(value: unknown): GeneralImageQualityEvidenceCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready'] });
  return v?.version === VERSION && typeof v.ready === 'boolean' ? Object.freeze({ version: VERSION, ready: v.ready }) : null;
}
export function parseGeneralImageQualityView(value: unknown): GeneralImageQualityView | null {
  const v = readExactDataRecord(value, { required: ['viewId', 'previewIndex', 'assetId', 'role', 'kind', 'width', 'height', 'sourceRect', 'scale', 'previewSha256'] });
  const rect = v?.sourceRect === null ? null : box(v?.sourceRect, false);
  if (!v || !id(v.viewId) || !count(v.previewIndex, LIMIT.views - 1) || !id(v.assetId) || !oneOf(v.role, ['source', 'candidate']) || !oneOf(v.kind, ['individual-full', 'native-detail', 'sheet-triage']) || !count(v.width, 512) || v.width < 1 || !count(v.height, 512) || v.height < 1 || !oneOf(v.scale, ['native', 'downsampled']) || !hash(v.previewSha256)) return null;
  if (v.kind === 'sheet-triage' ? v.sourceRect !== null || v.scale !== 'downsampled' : !rect || v.width > rect.width || v.height > rect.height || (v.scale === 'native') !== (v.width === rect.width && v.height === rect.height) || v.kind === 'native-detail' && v.scale !== 'native') return null;
  return Object.freeze({ viewId: v.viewId, previewIndex: v.previewIndex, assetId: v.assetId, role: v.role, kind: v.kind, width: v.width, height: v.height, sourceRect: rect, scale: v.scale, previewSha256: v.previewSha256 });
}
function matchedNative(views: readonly GeneralImageQualityView[]): boolean {
  return views.some(source => source.role === 'source' && source.scale === 'native' && source.sourceRect && views.some(candidate => candidate.role === 'candidate' && candidate.scale === 'native' && candidate.sourceRect && JSON.stringify(source.sourceRect) === JSON.stringify(candidate.sourceRect)));
}
export function parseGeneralImageQualityReviewContext(value: unknown): GeneralImageQualityReviewContext | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'reviewUnitId', 'sourceSha256', 'candidateSha256', 'sourceWidth', 'sourceHeight', 'detailAvailability', 'views', 'viewSetDigest'] });
  const raw = v ? readDenseDataArray(v.views, LIMIT.views) : null; const views = raw?.map(parseGeneralImageQualityView);
  if (!v || v.version !== VERSION || !id(v.taskId) || !count(v.intentEpoch) || !id(v.reviewUnitId) || !hash(v.sourceSha256) || !hash(v.candidateSha256) || !count(v.sourceWidth, GENERAL_IMAGE_LIMITS.maxPixels) || v.sourceWidth < 1 || !count(v.sourceHeight, GENERAL_IMAGE_LIMITS.maxPixels) || v.sourceHeight < 1 || v.sourceWidth * v.sourceHeight > GENERAL_IMAGE_LIMITS.maxPixels || !oneOf(v.detailAvailability, ['available', 'unavailable']) || !hash(v.viewSetDigest) || !views || views.length < 2 || views.some(view => view === null)) return null;
  const checked = views as GeneralImageQualityView[];
  if (new Set(checked.map(view => view.viewId)).size !== checked.length || new Set(checked.map(view => view.previewIndex)).size !== checked.length || !checked.some(view => view.role === 'source') || !checked.some(view => view.role === 'candidate')) return null;
  for (const view of checked) {
    const rect = view.sourceRect;
    if (rect && (rect.x + rect.width > v.sourceWidth || rect.y + rect.height > v.sourceHeight)) return null;
    if (view.kind === 'individual-full' && (!rect || rect.x !== 0 || rect.y !== 0 || rect.width !== v.sourceWidth || rect.height !== v.sourceHeight)) return null;
  }
  if ((v.detailAvailability === 'available') !== matchedNative(checked)) return null;
  return Object.freeze({ version: VERSION, taskId: v.taskId, intentEpoch: v.intentEpoch, reviewUnitId: v.reviewUnitId, sourceSha256: v.sourceSha256, candidateSha256: v.candidateSha256, sourceWidth: v.sourceWidth, sourceHeight: v.sourceHeight, detailAvailability: v.detailAvailability, views: Object.freeze(checked), viewSetDigest: v.viewSetDigest });
}
export function digestGeneralImageQualityViewSet(value: Omit<GeneralImageQualityReviewContext, 'viewSetDigest'>): Promise<string> {
  const parsed = parseGeneralImageQualityReviewContext({ ...value, viewSetDigest: '0'.repeat(64) });
  if (!parsed) return Promise.reject(new TypeError('Invalid quality view context.'));
  const { viewSetDigest: _digest, ...context } = parsed;
  return digestCanonicalJson(context, { maxDepth: 8, maxNodes: 1000, maxStringCodeUnits: 20000, maxUtf8Bytes: 40000 }, { domain: `${VERSION}:view-set` });
}
export function digestGeneralImageQualityPreview(preview: GeneralImagePreview): Promise<string> {
  if (typeof preview.dataUrl !== 'string' || preview.dataUrl.length > 1_500_000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(preview.dataUrl)) return Promise.reject(new TypeError('Invalid quality preview.'));
  return sha256Text(preview.dataUrl, { domain: `${VERSION}:preview` });
}
export function generalImageQualityCoverage(context: GeneralImageQualityReviewContext): GeneralImageQualityCoverage {
  const individualFullView = ['source', 'candidate'].every(role => context.views.some(view => view.role === role && view.kind === 'individual-full'));
  const nativeDetailRects = context.views.filter(view => view.role === 'source' && view.scale === 'native' && view.sourceRect && context.views.some(candidate => candidate.role === 'candidate' && candidate.scale === 'native' && JSON.stringify(candidate.sourceRect) === JSON.stringify(view.sourceRect))).map(view => view.sourceRect!);
  const wholeNativeView = nativeDetailRects.some(rect => rect.x === 0 && rect.y === 0 && rect.width === context.sourceWidth && rect.height === context.sourceHeight);
  return Object.freeze({ individualFullView, nativeDetail: nativeDetailRects.length > 0, wholeNativeView, nativeDetailRects: Object.freeze(nativeDetailRects), sheetTriage: context.views.some(view => view.kind === 'sheet-triage'), detailUnavailable: context.detailAvailability === 'unavailable' });
}
export function parseGeneralImageQualityFinding(value: unknown): GeneralImageQualityFinding | null {
  const v = readExactDataRecord(value, { required: ['requirementId', 'viewIds', 'bbox', 'category', 'sourceObservation', 'candidateObservation', 'origin', 'disposition', 'severity', 'confidence', 'suggestedIntervention'] });
  const views = v ? readDenseDataArray(v.viewIds, LIMIT.findingViews) : null; const bbox = v ? box(v.bbox, true) : null;
  if (!v || !id(v.requirementId) || !views || views.length < 2 || !views.every(id) || new Set(views).size !== views.length || !bbox || !oneOf(v.category, GENERAL_IMAGE_QUALITY_CATEGORIES) || !text(v.sourceObservation) || !text(v.candidateObservation) || !oneOf(v.origin, GENERAL_IMAGE_QUALITY_ORIGINS) || !oneOf(v.disposition, GENERAL_IMAGE_QUALITY_DISPOSITIONS) || !oneOf(v.severity, GENERAL_IMAGE_QUALITY_SEVERITIES) || !oneOf(v.confidence, GENERAL_IMAGE_QUALITY_CONFIDENCES) || !oneOf(v.suggestedIntervention, GENERAL_IMAGE_QUALITY_INTERVENTIONS)) return null;
  if (v.disposition === 'nonissue' && (v.severity !== 'none' || v.suggestedIntervention !== 'none') || v.origin === 'intentional-or-valid' && v.disposition !== 'nonissue') return null;
  return Object.freeze({ requirementId: v.requirementId, viewIds: Object.freeze(views as string[]), bbox, category: v.category, sourceObservation: v.sourceObservation, candidateObservation: v.candidateObservation, origin: v.origin, disposition: v.disposition, severity: v.severity, confidence: v.confidence, suggestedIntervention: v.suggestedIntervention });
}
export function parseGeneralImageQualityEvidence(value: unknown): GeneralImageQualityEvidence | null {
  const v = readExactDataRecord(value, { required: ['version', 'viewSetDigest', 'findings'] });
  const raw = v ? readDenseDataArray(v.findings, LIMIT.findings) : null; const findings = raw?.map(parseGeneralImageQualityFinding);
  return v?.version === VERSION && hash(v.viewSetDigest) && findings && findings.every(finding => finding !== null) ? Object.freeze({ version: VERSION, viewSetDigest: v.viewSetDigest, findings: Object.freeze(findings as GeneralImageQualityFinding[]) }) : null;
}
/** Checks diagnostic coverage only; a finding box never becomes an admitted region or execution mask. */
export function validateGeneralImageQualityEvidence(evidence: GeneralImageQualityEvidence, context: GeneralImageQualityReviewContext, requirements: readonly GeneralImageRequirementInfo[]): boolean {
  const parsed = parseGeneralImageQualityEvidence(evidence); const checked = parseGeneralImageQualityReviewContext(context);
  if (!parsed || !checked || parsed.viewSetDigest !== checked.viewSetDigest) return false;
  const ids = new Set(requirements.filter(item => !item.proof || item.proof.kind === 'visual').map(item => item.id));
  return parsed.findings.every(finding => {
    if (!ids.has(finding.requirementId)) return false;
    const views = finding.viewIds.map(viewId => checked.views.find(view => view.viewId === viewId));
    if (views.some(view => !view) || !views.some(view => view?.role === 'source') || !views.some(view => view?.role === 'candidate')) return false;
    if (views.some(view => !views.some(peer => peer?.role !== view?.role && JSON.stringify(peer?.sourceRect) === JSON.stringify(view?.sourceRect)))) return false;
    if (views.some(view => view?.kind === 'sheet-triage') && (finding.disposition !== 'uncertain' || finding.suggestedIntervention !== 'request-evidence')) return false;
    const b = finding.bbox;
    // Normalized rounding allowance: half a four-decimal unit for x/y, one for summed edges.
    // The quarter-native-pixel cap can require finer coordinates on large images; boxes stay unchanged.
    const endpoint = (value: number) => Math.round(value * 1_000_000_000);
    const slack = (dimension: number, summed: boolean) => Math.floor(Math.min(summed ? 100_000 : 50_000, 0.25 / dimension * 1_000_000_000));
    let left = 0, top = 0, right = checked.sourceWidth, bottom = checked.sourceHeight;
    for (const view of views) {
      const rect = view?.sourceRect;
      if (!rect) continue;
      left = Math.max(left, rect.x); top = Math.max(top, rect.y);
      right = Math.min(right, rect.x + rect.width); bottom = Math.min(bottom, rect.y + rect.height);
    }
    // A tolerance cannot bridge disjoint cited crops or supply their missing intersection.
    if (left >= right || top >= bottom) return false;
    const boxLeft = b.x * checked.sourceWidth, boxTop = b.y * checked.sourceHeight;
    const boxRight = (b.x + b.width) * checked.sourceWidth, boxBottom = (b.y + b.height) * checked.sourceHeight;
    if (boxLeft >= right || boxTop >= bottom || boxRight <= left || boxBottom <= top) return false;
    // Enforce the native cap directly, including the integer-comparison rounding below.
    if (left - boxLeft > 0.25 || top - boxTop > 0.25 || boxRight - right > 0.25 || boxBottom - bottom > 0.25) return false;
    return endpoint(b.x) >= endpoint(left / checked.sourceWidth) - slack(checked.sourceWidth, false)
      && endpoint(b.y) >= endpoint(top / checked.sourceHeight) - slack(checked.sourceHeight, false)
      && endpoint(b.x + b.width) <= endpoint(right / checked.sourceWidth) + slack(checked.sourceWidth, true)
      && endpoint(b.y + b.height) <= endpoint(bottom / checked.sourceHeight) + slack(checked.sourceHeight, true);
  });
}
/** Rechecks every digest against the exact attached previews; identities are supplied by the retained host/task binding. */
export async function verifyGeneralImageQualityReviewContext(value: unknown, previews: readonly GeneralImagePreview[], identity: GeneralImageQualityReviewIdentity, isCurrent: () => boolean = () => true): Promise<GeneralImageQualityReviewContext | null> {
  const context = parseGeneralImageQualityReviewContext(value);
  const identityKeys = ['taskId', 'intentEpoch', 'reviewUnitId', 'sourceSha256', 'candidateSha256', 'sourceWidth', 'sourceHeight'] as const;
  if (!context || !isCurrent() || identityKeys.some(key => context[key] !== identity[key])) return null;
  const selected = new Set(context.views.map(view => view.previewIndex));
  if (previews.some((preview, index) => (preview.role === 'source' || preview.role === 'candidate') && !selected.has(index))) return null;
  if (await digestGeneralImageQualityViewSet(context) !== context.viewSetDigest || !isCurrent()) return null;
  for (const view of context.views) {
    const preview = previews[view.previewIndex];
    if (!preview || preview.assetId !== view.assetId || preview.role !== view.role || preview.width !== view.width || preview.height !== view.height) return null;
    if (view.kind === 'native-detail' ? !preview.crop || JSON.stringify(view.sourceRect) !== JSON.stringify({ x: preview.crop.x, y: preview.crop.y, width: preview.crop.width, height: preview.crop.height }) || preview.crop.sourceWidth !== context.sourceWidth || preview.crop.sourceHeight !== context.sourceHeight : preview.crop !== undefined) return null;
    if (typeof preview.dataUrl !== 'string' || preview.dataUrl.length > 1_500_000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(preview.dataUrl)) return null;
    try {
      const header = Uint8Array.from(atob(preview.dataUrl.slice(22, 66)), character => character.charCodeAt(0));
      const dimensions = await probeAiExampleEncodedDimensions(new Blob([header]), 'image/png');
      header.fill(0); if (!isCurrent() || dimensions.width !== preview.width || dimensions.height !== preview.height) return null;
    } catch { return null; }
    if (await digestGeneralImageQualityPreview(preview) !== view.previewSha256 || !isCurrent()) return null;
  }
  return context;
}
