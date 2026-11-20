import type { GeneralImagePreview } from './types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityReviewContext, type GeneralImageQualityReviewIdentity, type GeneralImageQualityView } from './qualityEvidenceTypes';
import { digestGeneralImageQualityPreview, digestGeneralImageQualityViewSet, parseGeneralImageQualityView, verifyGeneralImageQualityReviewContext } from './qualityEvidenceProtocol';
export interface GeneralImageQualityViewSelection { readonly viewId: string; readonly previewIndex: number; readonly kind: GeneralImageQualityView['kind'] }

/** Captures actual submitted views; the host alone knows whether an image is an individual or a contact sheet. */
export async function createGeneralImageQualityReviewContext(identity: GeneralImageQualityReviewIdentity, previews: readonly GeneralImagePreview[], selections: readonly GeneralImageQualityViewSelection[], isCurrent: () => boolean = () => true): Promise<GeneralImageQualityReviewContext | null> {
  if (previews.length > 17 || selections.length > 17) return null;
  const capturedIdentity = { ...identity };
  const capturedPreviews = previews.map(preview => ({ ...preview, ...(preview.crop ? { crop: { ...preview.crop } } : {}) }));
  const capturedSelections = selections.map(selection => ({ ...selection }));
  const views: GeneralImageQualityView[] = [];
  if (!isCurrent() || capturedSelections.length > 17) return null;
  for (const selection of capturedSelections) {
    const preview = capturedPreviews[selection.previewIndex];
    if (!preview || preview.role !== 'source' && preview.role !== 'candidate') return null;
    const sourceRect = selection.kind === 'sheet-triage' ? null : preview.crop ? { x: preview.crop.x, y: preview.crop.y, width: preview.crop.width, height: preview.crop.height } : { x: 0, y: 0, width: capturedIdentity.sourceWidth, height: capturedIdentity.sourceHeight };
    let previewSha256: string;
    try { previewSha256 = await digestGeneralImageQualityPreview(preview); } catch { return null; }
    if (!isCurrent()) return null;
    const isNative = sourceRect !== null && ((sourceRect.width === preview.width && sourceRect.height === preview.height) || (selection.kind === 'native-detail' && sourceRect.width * 2 === preview.width && sourceRect.height * 2 === preview.height));
    const view = parseGeneralImageQualityView({ ...selection, assetId: preview.assetId, role: preview.role, width: preview.width, height: preview.height, sourceRect, scale: isNative ? 'native' : 'downsampled', previewSha256 });
    if (!view) return null; views.push(view);
  }
  const native = views.some(source => source.role === 'source' && source.scale === 'native' && source.sourceRect && views.some(candidate => candidate.role === 'candidate' && candidate.scale === 'native' && JSON.stringify(source.sourceRect) === JSON.stringify(candidate.sourceRect)));
  const context = { ...capturedIdentity, version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, detailAvailability: native ? 'available' as const : 'unavailable' as const, views };
  let viewSetDigest: string;
  try { viewSetDigest = await digestGeneralImageQualityViewSet(context); } catch { return null; }
  if (!isCurrent()) return null;
  return verifyGeneralImageQualityReviewContext({ ...context, viewSetDigest }, capturedPreviews, capturedIdentity, isCurrent);
}
