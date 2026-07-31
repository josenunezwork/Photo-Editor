import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  localCleanupContainedImageFrame,
  localRegionCleanupCoveragePercent,
  localRegionExecutionGateMode,
  reviewedLocalGoalSuggestionHandoff,
} from './LocalRegionCleanupWorkspace';

const source = readFileSync(resolve(import.meta.dirname, 'LocalRegionCleanupWorkspace.tsx'), 'utf8');

describe('LocalRegionCleanupWorkspace source contract', () => {
  it('never turns a rejected advertised Web Lock into an unlocked local retry', () => {
    expect(localRegionExecutionGateMode({ available: true, mode: 'web-locks' })).toBe('exclusive');
    expect(localRegionExecutionGateMode({ available: false, reason: 'web-locks-missing' })).toBe('local-only');
    expect(localRegionExecutionGateMode({ available: false, reason: 'insecure-context' })).toBe('local-only');
    expect(localRegionExecutionGateMode({ available: false, reason: 'web-locks-rejected' })).toBe('blocked');
  });

  it('maps authoring only to the contained source pixels, excluding letterbox space', () => {
    expect(localCleanupContainedImageFrame(400, 300, 1600, 900)).toEqual({ left: 0, top: 37.5, width: 400, height: 225 });
    expect(localCleanupContainedImageFrame(300, 400, 900, 1600)).toEqual({ left: 37.5, top: 0, width: 225, height: 400 });
    expect(localCleanupContainedImageFrame(0, 300, 1600, 900)).toBeNull();
  });

  it('keeps the local-only review, approval, and exact-blob handoff visible, including rerender-before-effect download invalidation', () => {
    expect(source).toContain('Local Region Treatment');
    expect(source).toContain('Local Only');
    expect(source).toContain('No Provider Upload');
    expect(source).toContain('No Before/After or');
    expect(source).toContain('example images are needed.');
    expect(source).toContain('only a new flattened PNG copy can download.');
    expect(source).toContain('Load Source Locally');
    expect(source).toContain('Revise Regions');
    expect(source).toContain('Approve Result');
    expect(source).toContain('Download Approved Copy');
    expect(source).toContain('materializeLocalSpatialReviewSource');
    expect(source).toContain('withTransientImageDocument');
    expect(source).toContain('automationExecutionGate.getCapability()');
    expect(source).toContain('automationExecutionGate.runExclusive(runTransientReview)');
    expect(source).toContain('contentAwareFillReviewedMask');
    expect(source).toContain('opaqueCoverReviewedMask');
    expect(source).toContain("kind: 'spatial-treatment-operation'");
    expect(source).toContain("kind: 'opaque-cover-v1'");
    expect(source).toContain("colorSrgb8: '#000000'");
    expect(source).toContain('createSpatialTreatmentApprovalV2');
    expect(source).toContain('createSpatialTreatmentExecutionReceiptV2');
    expect(source).toContain('createSpatialTreatmentReceiptExportV2');
    expect(source).toContain('withTransientImageDocument(');
    expect(source).toContain('materialization.file,');
    expect(source).toContain('async (lease) => {');
    expect(source).toContain('isolateDocument: true');
    expect(source).toContain('snapshotComposite({');
    expect(source).toContain('documentId: lease.documentId');
    expect(source).toContain('expectedRevision: outcome.documentRevisionAfter');
    expect(source).toContain('outcome.documentRevisionBefore !== document.revision');
    expect(source).toContain('outcome.documentRevisionAfter !== document.revision + 1');
    expect(source).toMatch(/downloadBlob\s*\(\s*result\.blob/);
    expect(source).toContain("binding: {");
    expect(source).toContain('projectUpdatedAt: project.updatedAt');
    expect(source).toContain('documentRefId: target.id');
    expect(source).toContain('source: materialization.source');
    expect(source).toContain('const resultIsCurrent = Boolean(');
    expect(source).toContain('result.binding.projectUpdatedAt === project.updatedAt');
    expect(source).toContain('result.binding.documentRefId === target.id');
    expect(source).toContain('result.binding.source === materialization.source');
    expect(source).toMatch(/resultIsCurrent\s*&&\s*approved\s*&&\s*result\.approval/);
    expect(source).toContain('if (!result || !materialization || busy || !resultIsCurrent) return;');
    expect(source).toContain('if (busy || (captureLastApprovedDraft && !resultIsCurrent)) return;');
    expect(source).toMatch(/downloadRequested\s*&&\s*approved\s*&&\s*resultIsCurrent/);
    expect(source).toMatch(/downloadRequested\s*&&\s*resultIsCurrent\s*\?/);
    expect(source).toMatch(/onClick=\{\(\) => \{\s*if \(!resultIsCurrent\) return;[\s\S]{0,180}downloadBlob\(\s*result\.blob/);
    expect(source).toMatch(/onClick=\{\(\) => \{\s*if \(!resultIsCurrent\) return;[\s\S]{0,260}receiptExport\.text/);
    expect(source).toContain('localRegionCleanupPercentTextToBasisPoints');
    expect(source).toMatch(/activeRasterLayerId:\s*document\.activeLayerId,\s*lease/);
    expect(source).toContain('createSpatialCleanupExecutionReceiptV1');
    expect(source).toContain('verifySpatialCleanupExecutionReceiptV1');
    expect(source).toContain('createSpatialCleanupReceiptExportV1');
    expect(source).toContain('receiptExport: SpatialCleanupReceiptExportV1 | null');
    expect(source).toContain('Download Review Receipt');
    expect(source).toMatch(
      /Receipt download requested\.\s+Keep the review receipt open\s+until you confirm it saved\./,
    );
    expect(source).not.toContain("setMessage('Receipt download requested.')");
    expect(source).toMatch(
      /new Blob\s*\(\s*\[receiptExport\.text\],\s*\{\s*type:\s*receiptExport\.mimeType/,
    );
    expect(source).toMatch(
      /cryptographic binding metadata,\s+but no source pixels,\s+mask bytes,\s+paths,\s+prompts,\s+provider output,\s+credentials,\s+or hidden reasoning\./,
    );
    expect(source).toContain('maxEdge: Math.max(document.width, document.height)');
    expect(source).toMatch(
      /Download requested\.\s+Keep this reviewed copy open until you\s+confirm it saved\./,
    );
    expect(source).not.toContain('LOCAL_PREVIEW_ADAPTER_READY');
  });

  it('has no network, recipe, or Jobs execution path', () => {
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toMatch(/\brecipe\b/i);
    expect(source).not.toMatch(/Jobs(?:\s|<|\.)*(?:run|queue|execute|create)/i);
  });

  it('calculates union coverage so overlapping regions remain under the safety cap', () => {
    expect(localRegionCleanupCoveragePercent([
      { id: 'one', leftBp: 0, topBp: 0, rightBp: 5000, bottomBp: 5000 },
      { id: 'two', leftBp: 2500, topBp: 0, rightBp: 7500, bottomBp: 5000 },
    ])).toBe(37.5);
    expect(source).toContain('ResizeObserver');
    expect(source).toContain('aria-invalid={Boolean(error)}');
    expect(source).not.toContain('role="application"');
    expect(source).toContain('const [laneTargetIds] = useState');
    expect(source).toContain('const operationRef = useRef(0)');
    expect(source).toContain('download requests');
    expect(source).toContain('previewUrlRef.current = null;');
    expect(source).toContain('setPreviewUrl(null);');
    expect(source).toContain('LocalRegionSuggestionPanel');
    expect(source).toContain('const busy = operationBusy || suggestionBusy;');
    expect(source).toContain('Suggested regions cannot exceed');
    expect(source).toContain("'Manual Treatment Local'");
    expect(source).toContain("'Local Only'");
    expect(source).toContain("'Optional Consent Required'");
    expect(source).toContain("'No Provider Upload'");
    expect(source).toContain('remotePreviewSuggestionAvailable: regionSuggestionsAvailable');
    expect(source).toContain('remoteSuggestionBusy');
    expect(source).toContain('suggestionDraftDirty');
    expect(source).toContain('Content-Aware Fill — reconstruct nearby texture');
    expect(source).toContain('Opaque Cover — paint solid black');
    expect(source).toContain('const [treatment, setTreatment]');
    expect(source).toContain("'content-aware-fill':");
    expect(source).toContain('Content-Aware Fill selected. Preview and approve a fresh local result before downloading.');
    expect(source).toContain("'opaque-cover':");
    expect(source).toContain('Opaque Cover selected. Preview and approve a fresh local result before downloading.');
    expect(source).toContain("'regional-gaussian-blur':");
    expect(source).toContain('Regional Blur selected. Preview and approve a fresh local result before downloading.');
    expect(source).toContain('setMessage(treatmentSelectionMessage[next]);');
    expect(source).toContain("useState<LocalRegionTreatment | null>(null)");
    expect(source).toContain('setTreatment(null);');
    expect(source).toContain('changeTreatment');
    expect(source).toContain('<fieldset');
    expect(source).toContain('type="radio"');
    expect(source).toContain('disabled={previewBlocker !== null}');
    expect(source).toContain('const selectedTreatment = treatment;');
    expect(source).toContain('LOCAL_REGION_TREATMENT_SELECTION_REQUIRED');
    expect(source).toContain('localRegionTreatmentPngFilename');
    expect(source).toContain('Reviewed treatment:');
    expect(source).toContain('They cannot choose a treatment or color,');
    expect(source).toMatch(/approve,\s+or\s+create Jobs\./);
    expect(source).toContain('Regional Blur — cosmetic only, not redaction');
    expect(source).toContain('id="regional-blur-warning"');
    expect(source).toContain('aria-describedby="regional-blur-warning"');
    expect(source).toContain('Confirmed Saved — Next Photo');
    expect(source).toContain('Confirmed Saved — Finish');
    expect(source).toMatch(
      /if\s*\(!resultIsCurrent\)\s*return;[\s\S]{0,80}advance\(true\)/,
    );
    expect(source).toMatch(
      /if\s*\(!target\s*&&\s*cursor\s*>=\s*laneTargetIds\.length\)[\s\S]{0,180}completionStatusRef\.current\?\.focus\(\)/,
    );
    expect(source).toMatch(
      /aria-live="polite"[\s\S]{0,180}ref=\{completionStatusRef\}/,
    );
    expect(source).toContain('Treatment and regions reset for this photo.');
    expect(source).toMatch(
      /localRegionCleanupLoadFailureMessage\s*\(\s*localSpatialReviewLoadFailureCode\s*\(\s*error\s*\)/,
    );
    expect(source).toContain('const startFreshLastApprovedRegions');
    expect(source).toMatch(
      /window\.requestAnimationFrame\s*\(\s*\(\)\s*=>\s*regionsHeadingRef\.current\?\.focus\s*\(\s*\)/,
    );
    expect(source).toContain('disabled={busy || remoteSuggestionBusy}');
    expect(source).toContain('regionalGaussianBlurReviewedMask');
    expect(source).toContain("kind: 'regional-gaussian-blur-v1'");
    expect(source).toContain('createSpatialTreatmentApprovalV3');
    expect(source).toContain('createSpatialTreatmentExecutionReceiptV3');
    expect(source).toContain('createSpatialTreatmentReceiptExportV3');
    expect(source).toContain("outputEncoding: 'png-srgb8'");
    expect(source).toContain('verifyRegionalBlurFullResolutionPngIntegrity');
    expect(source).toContain('pre-post-full-resolution-composite-png-decoded-rgba8-v1');
    expect(source).toMatch(
      /decodeBlobToImageData\s*\(\s*preTreatmentComposite\.blob\s*,?\s*\)/,
    );
    expect(source).toContain('decodeBlobToImageData(snapshot.blob)');
    expect(source).toContain('includeDataUrl: false');
    expect(source).not.toMatch(/Promise\.all\s*\(\s*\[\s*decodeBlobToImageData/);
    expect(source).toContain('preTreatmentComposite.sourceWidth !== document.width');
    expect(source).toContain('snapshot.sourceHeight !== document.height');
    expect(source.indexOf('const preTreatmentComposite')).toBeLessThan(
      source.indexOf('await actions.regionalGaussianBlurReviewedMask(request)'),
    );
    expect(source).toContain('expectedRevision: document.revision');
    expect(source).toContain('expectedRevision: outcome.documentRevisionAfter');
    expect(source).toContain('Fixed full-resolution Gaussian blur is cosmetic only, not secure redaction');
    expect(source).toContain('Use Opaque Cover for sensitive information, then review the exact PNG.');
    expect(source).toContain('Regional Blur — cosmetic only, not redaction');
    expect(source).toContain('REGIONAL_BLUR_CAPACITY_ERROR');
    expect(source).toContain('localRegionTreatmentPreviewBlocker');
    expect(source).toContain('const hasUncommittedCoordinateDraft = Object.keys(drafts).length > 0;');
    expect(source).toMatch(
      /if\s*\(\s*previewBlocker\s*\|\|\s*!actions\s*\|\|\s*!target\s*\|\|\s*!materialization\s*\|\|\s*!regions\.length\s*\|\|\s*!treatment\s*\|\|\s*busy\s*\)\s*return/,
    );
    expect(source).toMatch(/onChange=\{\(event\)\s*=>\s*\{\s*setDrafts/);
    expect(source).toMatch(
      /\[key\]:\s*event\.target\.value[\s\S]*setFieldErrors[\s\S]*\[key\]:\s*''[\s\S]*invalidate\s*\(\s*\)/,
    );
    expect(source).toContain('aria-describedby="local-treatment-preview-blocker"');
    expect(source).toContain('Clear Authored Regions');
    expect(source).toContain('inputMode="decimal"');
    expect(source).toContain('resultHeadingRef.current?.focus()');
    expect(source).toContain('approvalStatusRef.current?.focus()');
    expect(source).toContain('Result approved. Download the reviewed copy when ready.');
    expect(source).toContain('const messageIsStatus');
    expect(source).toContain('message && !messageIsStatus');
    expect(source).toMatch(
      /message\?\.startsWith\s*\(\s*'Last approved regions copied as target-local drafts\.'/,
    );
    expect(source).toMatch(
      /message\?\.startsWith\s*\(\s*'Last approved region draft dismissed\.'/,
    );
    expect(source).not.toContain('treatmentRef.current?.focus()');
  });

  it('renders a local-goal advisory as a badge only and keeps human treatment authority closed', () => {
    expect(source).toContain('advisoryTreatment?: LocalSpatialTreatment | null;');
    expect(source).toContain('advisoryTreatment = null');
    expect(source).toContain("advisoryTreatment === 'content-aware-fill'");
    expect(source).toContain("advisoryTreatment === 'opaque-cover'");
    expect(source).toContain('Suggested From Your Local Goal');
    expect(source).toContain('A local goal advisory is local advice only; choose yourself.');
    expect(source).not.toContain('setTreatment(advisoryTreatment');
    expect(source).not.toContain('treatment = advisoryTreatment');
    expect(source).not.toContain('advisoryTreatment={');
    expect(source).not.toContain('advisoryTreatment,');
    expect(source).not.toContain('advisoryTreatment:');
    expect(source).toContain("selectedTreatment === 'content-aware-fill'");
    expect(source).toContain("kind: 'spatial-cleanup-operation'");
    expect(source).toContain("kind: 'spatial-treatment-operation'");
  });

  it('passes a copied reviewed-goal draft only to the optional suggestion panel', () => {
    expect(source).toContain('initialRegionSuggestionQuery?: string | null;');
    expect(source).toContain('initialRegionSuggestionQuery = null');
    expect(source).toContain('const [regionSuggestionQuery, setRegionSuggestionQuery]');
    expect(source).toContain('const [regionSuggestionQueryCarried, setRegionSuggestionQueryCarried]');
    expect(source).toContain('query={regionSuggestionQuery}');
    expect(source).toContain('queryCarriedFromReviewedGoal={regionSuggestionQueryCarried}');
    expect(source).toContain('setRegionSuggestionQueryCarried(false);');
    expect(source).not.toContain('setTreatment(initialRegionSuggestionQuery');
  });

  it('renders the complete human-owned local preview path before the collapsed optional Gemini helper', () => {
    const localPreviewAction = source.indexOf("'Preview Local Result'");
    const optionalHelper = source.indexOf('<details className="mt-3 rounded border border-border bg-input p-3">');
    const helperDisclosure = source.indexOf('Help Me Locate Regions With Gemini…');
    const suggestionPanel = source.lastIndexOf('<LocalRegionSuggestionPanel');

    expect(localPreviewAction).toBeGreaterThan(-1);
    expect(optionalHelper).toBeGreaterThan(localPreviewAction);
    expect(helperDisclosure).toBeGreaterThan(optionalHelper);
    expect(suggestionPanel).toBeGreaterThan(helperDisclosure);
    expect(source.slice(optionalHelper, suggestionPanel)).toContain('<summary');
    expect(source.slice(optionalHelper, suggestionPanel)).not.toMatch(/<details[^>]*\bopen(?:=|\s|>)/);
    expect(source.slice(optionalHelper, suggestionPanel)).toContain('focus-ring');
    expect(source.slice(optionalHelper, suggestionPanel)).toContain('cursor-pointer');
  });

  it('preserves the exact reviewed goal locally while keeping optional provider queries capped at 512 characters', () => {
    const atLimit = 'x'.repeat(512);
    const tooLong = 'x'.repeat(513);
    const longestAcceptedLocalGoal = 'x'.repeat(2_000);

    expect(reviewedLocalGoalSuggestionHandoff(atLimit)).toEqual({
      goal: atLimit,
      canSeedOptionalSuggestion: true,
    });
    expect(reviewedLocalGoalSuggestionHandoff(tooLong)).toEqual({
      goal: tooLong,
      canSeedOptionalSuggestion: false,
    });
    expect(reviewedLocalGoalSuggestionHandoff(longestAcceptedLocalGoal)).toEqual({
      goal: longestAcceptedLocalGoal,
      canSeedOptionalSuggestion: false,
    });
    expect(source).toContain('reviewedLocalGoal?: string | null;');
    expect(source).toContain('Reviewed Local Goal');
    expect(source).toContain('longer than 512 characters');
    expect(source).toContain('Enter a shorter locator');
  });
});
