import { describe, expect, it } from 'vitest';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, encodeGeneralImagePixels } from './pixels';
import { createGeneralImageQualityReviewContext } from './qualityEvidenceClient';
import { digestGeneralImageQualityViewSet, generalImageQualityCoverage, parseGeneralImageQualityEvidence, parseGeneralImageQualityReviewContext, validateGeneralImageQualityEvidence, verifyGeneralImageQualityReviewContext } from './qualityEvidenceProtocol';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA as version, type GeneralImageQualityFinding } from './qualityEvidenceTypes';
const hash = 'a'.repeat(64);
const identity = { taskId: 'task', intentEpoch: 1, reviewUnitId: 'candidate-1', sourceSha256: hash, candidateSha256: 'b'.repeat(64), sourceWidth: 8, sourceHeight: 8 };
const pixels = encodeGeneralImagePixels(8, 8, new Uint8Array(8 * 8 * 4).fill(255))!;
const selection = [{ viewId: 'source-full', previewIndex: 0, kind: 'individual-full' as const }, { viewId: 'candidate-full', previewIndex: 1, kind: 'individual-full' as const }];
const finding: GeneralImageQualityFinding = { requirementId: 'req-1', viewIds: ['source-full', 'candidate-full'], bbox: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 }, category: 'contact', sourceObservation: 'Gap is visible in the original.', candidateObservation: 'The requested gap remains.', origin: 'inherited', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'local-compositing' };
const requirements = [{ id: 'req-1', text: 'Fix the contact gap' }];
async function full() { const previews = [await createGeneralImagePreview(pixels, 'source', 'source'), await createGeneralImagePreview(pixels, 'candidate', 'candidate')]; return { previews, context: (await createGeneralImageQualityReviewContext(identity, previews, selection))! }; }
describe('host-bound localized diagnostic evidence', () => {
  it('binds native full views, exact preview bytes, identities and ordered view sets', async () => {
    const { previews, context } = await full();
    expect(context).not.toBeNull(); expect(generalImageQualityCoverage(context)).toEqual({ individualFullView: true, nativeDetail: true, wholeNativeView: true, nativeDetailRects: [{ x: 0, y: 0, width: 8, height: 8 }], sheetTriage: false, detailUnavailable: false });
    expect(await verifyGeneralImageQualityReviewContext(context, previews, identity)).toEqual(context);
    expect(await verifyGeneralImageQualityReviewContext(context, previews, { ...identity, intentEpoch: 2 })).toBeNull();
    expect(await verifyGeneralImageQualityReviewContext(context, previews, { ...identity, candidateSha256: hash })).toBeNull();
    expect(await verifyGeneralImageQualityReviewContext(context, [...previews].reverse(), identity)).toBeNull();
    expect(await digestGeneralImageQualityViewSet({ ...context, views: [...context.views].reverse() })).not.toBe(context.viewSetDigest);
    expect(await verifyGeneralImageQualityReviewContext({ ...context, viewSetDigest: hash }, previews, identity)).toBeNull();
  });
  it('keeps inherited actionable defects and nonissues separate and retains canonical observations', async () => {
    const { context } = await full();
    const nonissue = { ...finding, origin: 'intentional-or-valid' as const, disposition: 'nonissue' as const, severity: 'none' as const, suggestedIntervention: 'none' as const, candidateObservation: 'This is legitimate hardware.' };
    const evidence = { version, viewSetDigest: context.viewSetDigest, findings: [finding, nonissue] };
    expect(parseGeneralImageQualityEvidence(evidence)).toEqual(evidence);
    expect(validateGeneralImageQualityEvidence(evidence, context, requirements)).toBe(true);
    expect(validateGeneralImageQualityEvidence(evidence, context, [{ id: 'other', text: 'Unrelated' }])).toBe(false);
    expect(parseGeneralImageQualityEvidence({ ...evidence, findings: [{ ...nonissue, suggestedIntervention: 'regenerate' }] })).toBeNull();
    expect(parseGeneralImageQualityEvidence({ ...evidence, findings: [{ ...finding, bbox: { x: 0, y: 0, width: 2, height: 1 } }] })).toBeNull();
  });
  it('does not promote sheets or downsampled full views to native coverage', async () => {
    const { previews } = await full();
    const sheet = (await createGeneralImageQualityReviewContext(identity, previews, selection.map(item => ({ ...item, kind: 'sheet-triage' }))))!;
    expect(generalImageQualityCoverage(sheet)).toEqual({ individualFullView: false, nativeDetail: false, wholeNativeView: false, nativeDetailRects: [], sheetTriage: true, detailUnavailable: true });
    expect(validateGeneralImageQualityEvidence({ version, viewSetDigest: sheet.viewSetDigest, findings: [finding] }, sheet, requirements)).toBe(false);
    expect(validateGeneralImageQualityEvidence({ version, viewSetDigest: sheet.viewSetDigest, findings: [{ ...finding, disposition: 'uncertain', suggestedIntervention: 'request-evidence' }] }, sheet, requirements)).toBe(true);
    expect(parseGeneralImageQualityReviewContext({ ...sheet, views: sheet.views.map(view => ({ ...view, sourceRect: undefined })) })).toBeNull();
    const large = { ...identity, sourceWidth: 16, sourceHeight: 16 };
    const scaled = (await createGeneralImageQualityReviewContext(large, previews, selection))!;
    expect(generalImageQualityCoverage(scaled).nativeDetail).toBe(false);
    expect(parseGeneralImageQualityReviewContext({ ...scaled, detailAvailability: 'available' })).toBeNull();
  });
  it('requires exact native crops and keeps findings inside every cited view', async () => {
    const rect = { x: 2, y: 2, width: 4, height: 4 };
    const previews = [await createGeneralImagePreviewCrop(pixels, 'source', 'source', rect), await createGeneralImagePreviewCrop(pixels, 'candidate', 'candidate', rect)];
    const context = (await createGeneralImageQualityReviewContext(identity, previews, selection.map(item => ({ ...item, kind: 'native-detail' }))))!;
    expect(generalImageQualityCoverage(context).nativeDetail).toBe(true);
    expect(generalImageQualityCoverage(context).wholeNativeView).toBe(false);
    expect(generalImageQualityCoverage(context).nativeDetailRects).toEqual([rect]);
    expect(generalImageQualityCoverage(context).individualFullView).toBe(false);
    expect(validateGeneralImageQualityEvidence({ version, viewSetDigest: context.viewSetDigest, findings: [finding] }, context, requirements)).toBe(true);
    expect(validateGeneralImageQualityEvidence({ version, viewSetDigest: context.viewSetDigest, findings: [{ ...finding, bbox: { x: 0, y: 0, width: 0.5, height: 0.5 } }] }, context, requirements)).toBe(false);
    expect(await verifyGeneralImageQualityReviewContext(context, [previews[0], { ...previews[1], crop: { ...previews[1].crop!, x: 1 } }], identity)).toBeNull();
    const mismatched = { ...context, detailAvailability: 'unavailable' as const, views: context.views.map(view => view.role === 'candidate' ? { ...view, sourceRect: { ...rect, x: 1 } } : view) };
    expect(validateGeneralImageQualityEvidence({ version, viewSetDigest: context.viewSetDigest, findings: [{ ...finding, bbox: { x: 0.25, y: 0.25, width: 0.25, height: 0.25 } }] }, mismatched, requirements)).toBe(false);
    // 200% zoomed crops keep source-coordinate native detail coverage while rendering 2x pixels within the 512 px bound.
    const zoomed = [await createGeneralImagePreviewCrop(pixels, 'source', 'source', rect, 2), await createGeneralImagePreviewCrop(pixels, 'candidate', 'candidate', rect, 2)];
    const zoomedContext = (await createGeneralImageQualityReviewContext(identity, zoomed, selection.map(item => ({ ...item, kind: 'native-detail' }))))!;
    expect(zoomedContext).not.toBeNull();
    expect(zoomedContext.views.map(v => [v.width, v.height, v.scale])).toEqual([[8, 8, 'native'], [8, 8, 'native']]);
    expect(generalImageQualityCoverage(zoomedContext).nativeDetail).toBe(true);
  });
  it('bounds decimal rounding at all four crop edges without rewriting boxes', () => {
    for (const [sourceWidth, sourceHeight] of [[1000, 1000], [10000, 400], [400, 10000]] as const) {
      const rect = { x: sourceWidth / 5, y: sourceHeight / 5, width: Math.min(sourceWidth * 0.4, 400), height: Math.min(sourceHeight * 0.4, 400) };
      const views = ['source', 'candidate'].map((role, index) => ({ viewId: `${role}-detail`, previewIndex: index, assetId: role, role, kind: 'native-detail', width: rect.width, height: rect.height, sourceRect: rect, scale: 'native', previewSha256: hash }));
      const context = parseGeneralImageQualityReviewContext({ version, ...identity, sourceWidth, sourceHeight, detailAvailability: 'available', viewSetDigest: hash, views })!;
      expect(context).not.toBeNull();
      const original = { x: rect.x / sourceWidth, y: rect.y / sourceHeight, width: rect.width / sourceWidth, height: rect.height / sourceHeight };
      const check = (bbox: GeneralImageQualityFinding['bbox']) => validateGeneralImageQualityEvidence({ version, viewSetDigest: hash, findings: [{ ...finding, viewIds: ['source-detail', 'candidate-detail'], bbox }] }, context, requirements);
      const cases = [
        { limit: Math.min(0.00005, 0.25 / sourceWidth), box: (d: number) => ({ ...original, x: original.x - d, width: original.width + d }) },
        { limit: Math.min(0.00005, 0.25 / sourceHeight), box: (d: number) => ({ ...original, y: original.y - d, height: original.height + d }) },
        { limit: Math.min(0.0001, 0.25 / sourceWidth), box: (d: number) => ({ ...original, width: original.width + d }) },
        { limit: Math.min(0.0001, 0.25 / sourceHeight), box: (d: number) => ({ ...original, height: original.height + d }) },
      ];
      for (const { limit, box } of cases) {
        const within = box(limit * 0.99);
        expect(check(within)).toBe(true);
        expect(parseGeneralImageQualityEvidence({ version, viewSetDigest: hash, findings: [{ ...finding, bbox: within }] })?.findings[0].bbox).toEqual(within);
        expect(check(box(limit * 1.01))).toBe(false);
      }
      expect(check({ x: 0, y: 0, width: original.x / 2, height: original.y / 2 })).toBe(false);
    }
  });
  it('accepts the 90.00000013-pixel rounded endpoint but refuses broad multi-crop union coverage', () => {
    const views = ['source', 'candidate'].map((role, index) => ({ viewId: `${role}-detail`, previewIndex: index, assetId: role, role, kind: 'native-detail', width: 90, height: 100, sourceRect: { x: 0, y: 100, width: 90, height: 100 }, scale: 'native', previewSha256: hash }));
    const context = parseGeneralImageQualityReviewContext({ version, ...identity, sourceWidth: 2650, sourceHeight: 1000, detailAvailability: 'available', viewSetDigest: hash, views })!;
    const exactA = { ...finding, viewIds: ['source-detail', 'candidate-detail'], bbox: { x: 0, y: 0.1, width: 0.0339622642, height: 0.1 } };
    expect(validateGeneralImageQualityEvidence({ version, viewSetDigest: hash, findings: [exactA] }, context, requirements)).toBe(true);
    const extra = views.map((view, index) => ({ ...view, viewId: `${view.viewId}-other`, previewIndex: index + 2, sourceRect: { ...view.sourceRect, x: 90 } }));
    const broadContext = parseGeneralImageQualityReviewContext({ ...context, views: [...views, ...extra] })!;
    const broad = { ...exactA, viewIds: [...exactA.viewIds, ...extra.map(view => view.viewId)], bbox: { ...exactA.bbox, width: 180 / 2650 + 1e-11 } };
    expect(validateGeneralImageQualityEvidence({ version, viewSetDigest: hash, findings: [broad] }, broadContext, requirements)).toBe(false);
    expect(validateGeneralImageQualityEvidence({ version, viewSetDigest: hash, findings: [{ ...exactA, viewIds: ['unknown', 'candidate-detail'] }] }, context, requirements)).toBe(false);
    expect(validateGeneralImageQualityEvidence({ version, viewSetDigest: hash, findings: [{ ...exactA, viewIds: ['source-detail', 'source-detail-other'] }] }, broadContext, requirements)).toBe(false);
  });
  it('rejects duplicate/omitted views, false encoded dimensions and Stop-raced preparation', async () => {
    const { previews, context } = await full();
    expect(await createGeneralImageQualityReviewContext(identity, previews, [selection[0], selection[0]])).toBeNull();
    expect(await createGeneralImageQualityReviewContext(identity, [...previews, previews[1]], selection)).toBeNull();
    expect(await createGeneralImageQualityReviewContext(identity, previews.map(preview => ({ ...preview, width: 4 })), selection)).toBeNull();
    let calls = 0;
    expect(await createGeneralImageQualityReviewContext(identity, previews, selection, () => ++calls < 2)).toBeNull();
    expect(parseGeneralImageQualityReviewContext({ ...context, candidateSha256: '../arbitrary-file' })).toBeNull();
  });
});
