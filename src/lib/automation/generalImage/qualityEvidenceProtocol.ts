import { generalImagePngDataUrl } from './base64Shape';
import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { dimensionText } from '@/lib/shell/copyFormat';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { digestCanonicalJson, sha256Text } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_CRITIC_OVERVIEW_DATA_URL_LIMIT, GENERAL_IMAGE_CRITIC_OVERVIEW_EDGE, GENERAL_IMAGE_PREVIEW_DATA_URL_LIMIT, GENERAL_IMAGE_PREVIEW_EDGE, GENERAL_IMAGE_LIMITS, type GeneralImagePreview, type GeneralImageRequirementInfo } from './types';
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
  const edge = v?.kind === 'individual-full' ? GENERAL_IMAGE_CRITIC_OVERVIEW_EDGE : GENERAL_IMAGE_PREVIEW_EDGE;
  if (!v || !id(v.viewId) || !count(v.previewIndex, LIMIT.views - 1) || !id(v.assetId) || !oneOf(v.role, ['source', 'candidate']) || !oneOf(v.kind, ['individual-full', 'native-detail', 'sheet-triage']) || !count(v.width, edge) || v.width < 1 || !count(v.height, edge) || v.height < 1 || !oneOf(v.scale, ['native', 'downsampled']) || !hash(v.previewSha256)) return null;
  const native1x = rect !== null && v.width === rect.width && v.height === rect.height;
  const native2x = rect !== null && v.kind === 'native-detail' && v.width === rect.width * 2 && v.height === rect.height * 2;
  if (v.kind === 'sheet-triage' ? v.sourceRect !== null || v.scale !== 'downsampled' : !rect || (!native2x && (v.width > rect.width || v.height > rect.height)) || (v.scale === 'native') !== (native1x || native2x) || v.kind === 'native-detail' && v.scale !== 'native') return null;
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
function validQualityPreviewData(preview: GeneralImagePreview): boolean {
  const dataLimit = preview.crop ? GENERAL_IMAGE_PREVIEW_DATA_URL_LIMIT : GENERAL_IMAGE_CRITIC_OVERVIEW_DATA_URL_LIMIT;
  return typeof preview.dataUrl === 'string' && preview.dataUrl.length <= dataLimit && generalImagePngDataUrl(preview.dataUrl);
}
export function digestGeneralImageQualityPreview(preview: GeneralImagePreview): Promise<string> {
  if (!validQualityPreviewData(preview)) return Promise.reject(new TypeError('Invalid quality preview.'));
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
  const ids = visualRequirementIds(requirements);
  return parsed.findings.every(finding => qualityFindingProblem(finding, checked, ids) === null);
}
const visualRequirementIds = (requirements: readonly GeneralImageRequirementInfo[]) => new Set(requirements.filter(item => !item.proof || item.proof.kind === 'visual').map(item => item.id));
/** Intersection of the cited crops in source pixels; null when a cited view is unknown or the crops are disjoint. */
function citedRect(finding: GeneralImageQualityFinding, checked: GeneralImageQualityReviewContext): { left: number; top: number; right: number; bottom: number } | null {
  let left = 0, top = 0, right = checked.sourceWidth, bottom = checked.sourceHeight;
  for (const viewId of finding.viewIds) {
    const view = checked.views.find(item => item.viewId === viewId);
    if (!view) return null;
    const rect = view.sourceRect;
    if (!rect) continue;
    left = Math.max(left, rect.x); top = Math.max(top, rect.y);
    right = Math.min(right, rect.x + rect.width); bottom = Math.min(bottom, rect.y + rect.height);
  }
  return left < right && top < bottom ? { left, top, right, bottom } : null;
}
/** Structural reason a finding is not admissible against the checked context, or null when it is. Reasons carry ids and numbers only. */
function qualityFindingProblem(finding: GeneralImageQualityFinding, checked: GeneralImageQualityReviewContext, ids: ReadonlySet<string>): string | null {
  if (!ids.has(finding.requirementId)) return `unknown requirementId ${finding.requirementId}`;
  const views = finding.viewIds.map(viewId => checked.views.find(view => view.viewId === viewId));
  if (views.some(view => !view)) return `unknown viewIds [${finding.viewIds.join(',')}]`;
  if (!views.some(view => view?.role === 'source') || !views.some(view => view?.role === 'candidate')) return `viewIds [${finding.viewIds.join(',')}] lack a source/candidate pair`;
  if (views.some(view => !views.some(peer => peer?.role !== view?.role && JSON.stringify(peer?.sourceRect) === JSON.stringify(view?.sourceRect)))) return `viewIds [${finding.viewIds.join(',')}] have an unpaired sourceRect`;
  if (views.some(view => view?.kind === 'sheet-triage') && (finding.disposition !== 'uncertain' || finding.suggestedIntervention !== 'request-evidence')) return 'sheet-triage finding is not uncertain/request-evidence';
  const b = finding.bbox;
  // Normalized rounding allowance: half a four-decimal unit for x/y, one for summed edges.
  // The quarter-native-pixel cap can require finer coordinates on large images; boxes stay unchanged.
  const endpoint = (value: number) => Math.round(value * 1_000_000_000);
  const slack = (dimension: number, summed: boolean) => Math.floor(Math.min(summed ? 100_000 : 50_000, 0.25 / dimension * 1_000_000_000));
  // A tolerance cannot bridge disjoint cited crops or supply their missing intersection.
  const rect = citedRect(finding, checked);
  if (!rect) return `viewIds [${finding.viewIds.join(',')}] have no common sourceRect`;
  const { left, top, right, bottom } = rect;
  const boxLeft = b.x * checked.sourceWidth, boxTop = b.y * checked.sourceHeight;
  const boxRight = (b.x + b.width) * checked.sourceWidth, boxBottom = (b.y + b.height) * checked.sourceHeight;
  const outside = () => `bbox [${boxLeft.toFixed(1)},${boxTop.toFixed(1)},${dimensionText((boxRight - boxLeft).toFixed(1), (boxBottom - boxTop).toFixed(1), '')}] outside cited viewIds [${finding.viewIds.join(',')}] sourceRect [${left},${top},${dimensionText(right - left, bottom - top, '')}]`;
  if (boxLeft >= right || boxTop >= bottom || boxRight <= left || boxBottom <= top) return outside();
  // Enforce the native cap directly, including the integer-comparison rounding below.
  if (left - boxLeft > 0.25 || top - boxTop > 0.25 || boxRight - right > 0.25 || boxBottom - bottom > 0.25) return outside();
  const inside = endpoint(b.x) >= endpoint(left / checked.sourceWidth) - slack(checked.sourceWidth, false)
    && endpoint(b.y) >= endpoint(top / checked.sourceHeight) - slack(checked.sourceHeight, false)
    && endpoint(b.x + b.width) <= endpoint(right / checked.sourceWidth) + slack(checked.sourceWidth, true)
    && endpoint(b.y + b.height) <= endpoint(bottom / checked.sourceHeight) + slack(checked.sourceHeight, true);
  return inside ? null : outside();
}
export interface GeneralImageQualityEvidenceSanitization {
  readonly evidence: GeneralImageQualityEvidence;
  /** Findings kept with their bbox clamped to the cited crops' intersection. */
  readonly clamped: readonly { readonly index: number; readonly problem: string }[];
  /** Findings removed because no admissible box or citation could be recovered; `finding` is null when it did not parse. */
  readonly dropped: readonly { readonly index: number; readonly problem: string; readonly finding: GeneralImageQualityFinding | null }[];
}
/**
 * Findings are advisory diagnostics, so one malformed finding must not discard a usable review.
 * Clamps a bbox that overlaps its cited crops to their intersection and drops findings that cannot be
 * admitted; the envelope (version, view-set digest, finding count) stays strict. Every returned finding
 * satisfies {@link validateGeneralImageQualityEvidence}.
 */
export function sanitizeGeneralImageQualityEvidence(value: unknown, context: GeneralImageQualityReviewContext, requirements: readonly GeneralImageRequirementInfo[]): GeneralImageQualityEvidenceSanitization | null {
  const v = readExactDataRecord(value, { required: ['version', 'viewSetDigest', 'findings'] });
  const raw = v ? readDenseDataArray(v.findings, LIMIT.findings) : null; const checked = parseGeneralImageQualityReviewContext(context);
  if (!v || v.version !== VERSION || !hash(v.viewSetDigest) || !raw || !checked || v.viewSetDigest !== checked.viewSetDigest) return null;
  const ids = visualRequirementIds(requirements);
  const kept: GeneralImageQualityFinding[] = [], clamped: { index: number; problem: string }[] = [], dropped: { index: number; problem: string; finding: GeneralImageQualityFinding | null }[] = [];
  raw.forEach((entry, index) => {
    const finding = parseGeneralImageQualityFinding(entry);
    if (!finding) { dropped.push({ index, problem: 'finding does not parse', finding: null }); return; }
    const problem = qualityFindingProblem(finding, checked, ids);
    if (problem === null) { kept.push(finding); return; }
    const rect = citedRect(finding, checked);
    const b = finding.bbox;
    const x0 = rect ? Math.max(b.x, rect.left / checked.sourceWidth) : 0, y0 = rect ? Math.max(b.y, rect.top / checked.sourceHeight) : 0;
    const x1 = rect ? Math.min(b.x + b.width, rect.right / checked.sourceWidth) : 0, y1 = rect ? Math.min(b.y + b.height, rect.bottom / checked.sourceHeight) : 0;
    const bbox = rect && x1 > x0 && y1 > y0 ? box({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, true) : null;
    const repaired = bbox ? Object.freeze({ ...finding, bbox }) : null;
    if (repaired && qualityFindingProblem(repaired, checked, ids) === null) { kept.push(repaired); clamped.push({ index, problem }); return; }
    dropped.push({ index, problem, finding });
  });
  return Object.freeze({ evidence: Object.freeze({ version: VERSION, viewSetDigest: checked.viewSetDigest, findings: Object.freeze(kept) }), clamped: Object.freeze(clamped), dropped: Object.freeze(dropped) });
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
    if (!validQualityPreviewData(preview)) return null;
    try {
      const header = Uint8Array.from(atob(preview.dataUrl.slice(22, 66)), character => character.charCodeAt(0));
      const dimensions = await probeAiExampleEncodedDimensions(new Blob([header]), 'image/png');
      header.fill(0); if (!isCurrent() || dimensions.width !== preview.width || dimensions.height !== preview.height) return null;
    } catch { return null; }
    if (await digestGeneralImageQualityPreview(preview) !== view.previewSha256 || !isCurrent()) return null;
  }
  return context;
}
