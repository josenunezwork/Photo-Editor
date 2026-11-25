import { generalImageSkillCards } from '@/lib/automation/generalImage/operationSkillCards';
import {
  generalImageLayerProgramReplyAllowed,
  generalImageLayerProgramSchema,
  LAYER_PROGRAM_ADJUST_OPS,
  LAYER_PROGRAM_ADJUST_PARAM_RULES,
  LAYER_PROGRAM_TONE_ADJUST_OPS,
} from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_OPERATIONS, generalImageOperationAllowedForGoal, generalImageOperationPlanSchema, generalImageOperationReplyAllowed, resolveGeneralImageTypedFamilyAllowlist, type GeneralImageOperationKind } from '@/lib/automation/generalImage/operationRegistry';
import { generalImageActionAdmissionOf, generalImageContinuationBase, generalImageContinuationRefusal, generalImageNamedContinuationError, isGeneralImageContinuationAction, type GeneralImageContinuationBase, type GeneralImageContinuationAdmission } from '@/lib/automation/generalImage/continuationAdmission';
import { formatGeneralImagePreservationRubric, generalImagePreservationRubric, type GeneralImagePreservationCheck } from '@/lib/automation/generalImage/preservationRubric';
import { boundedVerificationSchema, criticPreservationChecks, criticPreservationGuidance, criticPreservationSchema, readCriticPreservationChecks } from './criticPreservation';
import { generalImageVerificationProposalAllowed, generalImageVerificationRubric } from '@/lib/automation/generalImage/boundedVerification';
import { generalImageGlassEffectRequested, isGeneralImageGlassContentsIntent } from '@/lib/automation/generalImage/glassContentsIntent';
import { imageServicePrefersLocalOverlay } from '@/lib/automation/generalImage/imageServiceContext';
import { parseGeneralImageCollateralBoxes } from '@/lib/automation/generalImage/collateralFacts';
import { parseGeneralImageImageVariantsCapacity } from '@/lib/automation/generalImage/imageVariantProtocol';
import { imageVariantsFitBounds } from '@/lib/automation/generalImage/imageVariantBounds';
import { maskCoverageMetadata, MASK_COVERAGE_GUIDANCE } from './maskCoverageModelContract';
import { originalReferencePlanning, originalReferenceMetadata, originalReferenceSchema, originalReferenceProposalAllowed, ORIGINAL_REFERENCE_GUIDANCE } from './originalReferenceModelContract';
import { diagnosticCandidatePlanning, diagnosticCandidateMetadata, diagnosticCandidatePreviewMetadata, diagnosticCandidateSchemas, diagnosticCandidateProposalAllowed, isDiagnosticCandidateId, DIAGNOSTIC_CANDIDATE_GUIDANCE } from './diagnosticCandidateModelContract';
import { criteriaRevisionContext, criteriaRevisionSchemas, criteriaRevisionProposalAllowed, CRITERIA_INTENT_GUIDANCE, CRITERIA_REVISION_GUIDANCE } from './criteriaRevisionModelContract';
import { diagnosticRasterPlanning, diagnosticRasterMetadata, diagnosticRasterPreviewMetadata, diagnosticRasterInspectionIds, diagnosticRasterSchemas, diagnosticRasterProposalAllowed, DIAGNOSTIC_RASTER_GUIDANCE } from './diagnosticRasterModelContract';
import { GENERAL_IMAGE_FINAL_INSPECTION_FEEDBACK, GENERAL_IMAGE_FINAL_INSPECTION_NOTICE, GENERAL_IMAGE_REDUNDANT_INSPECTION_FEEDBACK, GENERAL_IMAGE_REDUNDANT_INSPECTION_NOTICE } from '@/lib/automation/generalImage/criticInspectionFeedback';
import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, getGeneralImagePythonToolContext, type GeneralImageQualifiedPythonTools } from './pythonToolContext';
import { describeGeneralImagePlannerPythonTools, describeGeneralImagePythonTools, generalImageHelperFirstContract } from './pythonToolCatalog';
import { generalImageProgramCharacterBudget } from './pythonPreludes';
import { parseGeneralImageCurrentRegionInputCapability } from '@/lib/automation/generalImage/currentRegionInputProtocol';
import { parseGeneralImageRegionReference } from '@/lib/automation/generalImage/regionProtocol';
import type { GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import { parseGeneralImageLocalRepairInputPlanningContext } from '@/lib/automation/generalImage/localRepairInputProtocol';
import { GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID, type GeneralImageLocalRepairInputPlanningContext } from '@/lib/automation/generalImage/localRepairInputTypes';
import { GENERAL_IMAGE_CONTINUATION_PARENT_ID } from '@/lib/automation/generalImage/continuationReviewTypes';
import { getVerifiedContinuationReview, getVerifiedMaskBoundaryReview, getVerifiedOverlayPlateReview, getVerifiedPartialApplicationReview, type VerifiedContinuationReview, type VerifiedOverlayPlateReview, type VerifiedPartialApplicationReview } from './workingInputReview';
import { isOverlayTextRemovalTask } from './overlayPlateRestore';
import { requiresOverlayTextRestoration } from '@/lib/automation/generalImage/overlayTextGuard';
import { requestContract } from '@/lib/automation/generalImage/requestContract';
import { canPackBeforeAfterOverview, buildBeforeAfterOverviewSheet, buildMultiCandidateOverviewSheet, buildRegionOverviewSheet, downsampleOverviewPng } from './overviewSheet';
import {
  findNearDuplicateMultiPlanBranches,
  batchInspectionShortlist,
  batchCritiqueHasCompleteVerdicts,
  batchRankingMatchesShortlist,
  parseGeneralImageBatchReviewContext,
  parseGeneralImageMultiPlanPlanningContext,
  readGeneralImageMultiPlanProposal,
} from '@/lib/automation/generalImage/multiPlanPolicy';
import {
  GENERAL_IMAGE_MULTI_PLAN_LIMITS,
  type GeneralImageBatchReviewContext,
  type GeneralImageComplementaryMergeHint,
  type GeneralImageMultiPlanPlanningContext,
} from '@/lib/automation/generalImage/multiPlanTypes';
import { parseGeneralImageQualityReviewContext, sanitizeGeneralImageQualityEvidence, validateGeneralImageQualityEvidence, generalImageQualityCoverage } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS, GENERAL_IMAGE_QUALITY_CATEGORIES, GENERAL_IMAGE_QUALITY_ORIGINS, GENERAL_IMAGE_QUALITY_DISPOSITIONS, GENERAL_IMAGE_QUALITY_SEVERITIES, GENERAL_IMAGE_QUALITY_CONFIDENCES, GENERAL_IMAGE_QUALITY_INTERVENTIONS, type GeneralImageQualityBox, type GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { nativeAdjustmentPlanning, nativeAdjustmentProposalAllowed, nativeAdjustmentSchemas, nativeAdjustmentMetadata, NATIVE_ADJUSTMENT_PLANNER_GUIDANCE, type NativeAdjustmentPlanning } from './nativeAdjustmentPlanner';
import { parseGeneralImageMethodSupportSetCapability, matchesGeneralImageMethodSupportSetCapability, generalImageMethodSupportSetBounds } from '@/lib/automation/generalImage/methodSupportSetPreparationProtocol';
import { GENERAL_IMAGE_REGION_LIMITS } from '@/lib/automation/generalImage/regionTypes';
import { parseGeneralImageWorkingInputCapability } from '@/lib/automation/generalImage/workingInputProtocol';
import { parseGeneralImageRepairInputPlanningContext } from '@/lib/automation/generalImage/repairInputProtocol';
import { GENERAL_IMAGE_REPAIR_ASSET_ID, type GeneralImageRepairInputPlanningContext } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_CURRENT_ASSET_ID } from '@/lib/automation/generalImage/workingInputTypes';
import { parseGeneralImageMethodPreparedReferenceCapability, matchesGeneralImageMethodPreparedReferenceCapability, parseGeneralImageMethodRegionPreparationCapability, matchesGeneralImageMethodRegionPreparationCapability } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { parseGeneralImageMethodLearningProjection } from '@/lib/automation/generalImage/methodLearning';
/** Provider-neutral admitted model content and proposal validation for the Node worker. */
import { GENERAL_IMAGE_REGION_MAX_TEXT_CHARACTERS } from '@/lib/automation/generalImage/regionProtocol';
import { SAM31_MAX_PROMPTS } from '@/lib/segmentation/sam31Protocol';
import { generalImageMethodSchemas } from './methodSchema';
import { isRecord } from '@/lib/guards';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_MAX_MASK_REGIONS, generalImageRegionChainCapacity, generalImageRegionChainProposalAllowed, parseGeneralImageProposal, parseGeneralImageProposalForRole } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_LIMITS, type GeneralImageInspectionRect, type GeneralImageModelRequest, type GeneralImageProposal, type GeneralImageVerifiedFacts } from '@/lib/automation/generalImage/types';
import { isWholePhotoEngineRegionCoverage } from '@/lib/automation/generalImage/editScope';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Planner Guidance and Request Context      — Static planner guidance and the request-derived input contexts.
//   2. Task Intent and Visible Change            — Goal intent classification and the minimum visible change a candidate must show.
//   3. Overlay Text Plate Inspection             — Which views the critic must inspect before accepting overlay-text removal.
//   4. Intent-Specific Guidance and Repairs      — Critic and planner guidance per intent, upscale honesty, fleck repairs.
//   5. Critic Review Guidance and Evidence       — Review guidance, localized evidence schema and inspection assets.
//   6. Response Schema and Request Metadata      — Turn guidance, mask capacity, response schema, metadata and end game.
//   7. Deterministic Facts and Source Comparison — Keys, deterministic requirement facts and source comparison projection.
//   8. Contract Preparation and Validation       — Preparing the model contract and validating proposals.
// Search for "── N." to jump.

// ── 1. Planner Guidance and Request Context ──────────────────────────────────
const IMAGE_VARIANTS_GUIDANCE = ' The optional imageVariants projection permits image-edit-variants only when maxVariantsNow is at least two. It is one optional batch of two or three meaningfully differentiated prompts over the exact ORIGINAL source and original task mask. Single image-edit remains available. Do not use CURRENT, REPAIR, references, methods, regions, intermediate artifacts, cohorts or collections. Every prompt must independently describe the full requested result and relevant preservation requirements; no arm may depend on another. All image calls, first expert reviews and one restricted selection call must fit existing task allowances before generation. Extra inspections or malformed reviews still use remaining capacity. A selector can express preference only among canonically accepted variants; it cannot establish acceptance or visual superiority. Capacity is advisory, never execution authority or a guarantee of improvement. Do not silently shrink a requested batch, retry an arm, create child tasks, choose a first arrival or claim unreviewed output succeeded.';

const MULTI_PLAN_GUIDANCE = ' Hard-task branching is active (multiPlan). For the first local edit with a usable footprint, prefer one multi-plan proposal comparing two genuinely different Python approaches. Use a third only when multiPlan.maxPlans allows it and the approach adds something distinct. Each plan needs a unique id and short strategy, base "source", a helpers list, and an action of kind "experiment". Use different helper sets and approaches across branches. Changing only parameters or the strategy name is a duplicate. Set targetRegionId to a listed targetRegionIds handle, or null when useTaskMask is true. The edit footprint is exposed as images["mask"]. Optional maskRegionIds are extra read-only source masks exposed under their listed ids, including when a branch has a targetRegionId. Use null when you need none. These extra masks never enlarge the edit footprint. If you need a footprint covering multiple regions, derive it first and use its id as targetRegionId. Use only admitted visual requirementIds or null. Each branch starts from the original source. The previous candidate is a read-only reference when available. Paid edits, attached reference inputs, CURRENT, REPAIR, and complementary merges use ordinary single actions. After the local batch review, propose one ordinary action if more work is needed.';
const GROUNDING_PANE_PROTECTION = ' Protect visible contents behind glass during the exterior lighting match. If the cabinet is glazed, admit a union of the verified pane interiors, combine it with the person masks in protect_mask, and preserve that union in every approach and repair. Keep the frames available for the exterior lighting match.';
const COMPOSITE_MULTI_PLAN_GUIDANCE = ' Intent: composite room grounding. Keep both lighting match and floor contact shadow in each approach. Respect any original task edit mask, including where it excludes part of the seam. When there is no original task mask, derive a bounded target that includes the subject and its contact seam before comparing edits. A raw union of the detected subject and floor can leave the seam gap outside the branch write mask. Inspect the gap at native scale and dilate the union enough to include the verified gap before using it as targetRegionId. In a multi-plan branch, pass the separate subject, floor and any nearby person masks in maskRegionIds. Use the person masks to protect identities and the floor mask to shape the shadow. Keep the fitted base in every branch. Call harmonize_subject_to_scene with the floor in scene_mask and nearby people in protect_mask. For a different lighting technique, call it with strength=0 to fit the base and use the pixels from that lighting technique. Call add_contact_shadow with the lit pixels, lit["subjectMask"] as subject_mask, lit["subjectMatte"] as subject_matte, the floor as ground_mask, the same person protection and bridge_gap_px=12. Use the admitted branch write mask as edit_mask. Leave softness_px and fill_floor_holes_px unset for a wide standing object so the shadow can fade and reconnect confirmed floor. Use cast_strength=0 for diffuse light without a reliable directional reference. For a separate outer fringe, run defringe_subject_edges on the shaded pixels only in a narrow strip along the source-confirmed exterior. If the subject mask cuts through a window or hardware, resegment the exterior with foreground and background points before using it for defringe. Use the floor and person masks together as attached_mask. Compare it against a different lighting or edge-integration technique, retaining both the lighting match and continuous shadow. Preserve the room, markings, people and hardware. For a single repair or merge after review, keep the accepted lighting or shadow and change only the remaining defect.';
const PLAN_DIFFICULTY_GUIDANCE = ' If you return an initial plan, rate it easy if one direct approach is likely to work, or hard if the photo warrants comparing distinct approaches.';

const BATCH_REVIEW_GUIDANCE = ' Review ORIG and the labeled candidates on one overview sheet. Return batch-critique with a complete ranking, winnerLabel equal to ranking[0], and a verdict and localized findings per candidate. For each accept or revise verdict, list every visual requirement exactly once as met or unmet. For 100% or 200% detail, first declare exactly two candidate labels in the inspect shortlist. Include only shortlisted candidate assets in views; the editor supplies their matching source crops. Keep both shortlisted candidates at the top of the final ranking. Record findings for the other candidates from the overview.';

function complementaryMergeGuidance(merge: GeneralImageComplementaryMergeHint): string {
  return ` Two prior candidates satisfied different requirements (${merge.primaryCandidateId} as images["${merge.primaryAssetId}"]: ${merge.primaryStrengths.join(', ')}; ${merge.donorCandidateId} as images["${merge.donorAssetId}"]: ${merge.donorStrengths.join(', ')}). Combine their strengths with pythonTools merge_candidate_regions(images["${merge.primaryAssetId}"], images["${merge.donorAssetId}"], donor_mask, source_rgba=images[context["sourceAssetId"]], mode=..., protect_mask=..., edit_mask=...) in an on-device experiment instead of restarting from source and discarding either strength.`;
}

interface MultiPlanPlanning extends GeneralImageMultiPlanPlanningContext {
  readonly useTaskMask: boolean;
  readonly targetRegionIds: readonly string[];
  readonly auxiliaryRegionIds: readonly string[];
  readonly maxAuxiliaryMasks: number;
  readonly maxProgramCharacters: number;
}

function multiPlanPlanning(request: GeneralImageModelRequest): MultiPlanPlanning | null {
  if (!request.multiPlan || request.role !== 'planner' || !request.shareEvidence || request.planRequired || request.criteriaRevision
    || request.loadedMethod || request.collectionBinding || request.browserCompositionEvidence) return null;
  const admitted = parseGeneralImageMultiPlanPlanningContext(request.multiPlan);
  const source = request.assets.find(asset => asset.role === 'source');
  if (!admitted || !source || Math.min(request.remainingExperiments, admitted.maxConcurrentOnDevice) < admitted.minPlans) return null;
  const regions = (request.regions ?? []).filter(region => region.sourceAssetId === source.id);
  const useTaskMask = request.assets.some(asset => asset.role === 'mask');
  const targetRegionIds = regions.filter(region => region.coverage > 0 && (useTaskMask || !isWholePhotoEngineRegionCoverage(region.coverage))).map(region => region.id);
  if (!useTaskMask && targetRegionIds.length === 0) return null;
  // Reserve the effective mask and an optional previous candidate in every branch.
  const maxAuxiliaryMasks = Math.max(0, Math.min(regions.length, GENERAL_IMAGE_MAX_MASK_REGIONS,
    GENERAL_IMAGE_LIMITS.maxAssets - 3, Math.floor(GENERAL_IMAGE_LIMITS.maxTotalPixels / (source.width * source.height)) - 3));
  return {
    ...admitted,
    maxPlans: admitted.maxPlans === 3 && request.remainingExperiments >= 3 && admitted.maxConcurrentOnDevice >= 3 ? 3 : 2,
    useTaskMask, targetRegionIds,
    auxiliaryRegionIds: maxAuxiliaryMasks > 0 ? regions.map(region => region.id) : [],
    maxAuxiliaryMasks,
    maxProgramCharacters: isPostCandidateRepairRequest(request) ? POST_CANDIDATE_REPAIR_PROGRAM_LIMIT : GENERAL_IMAGE_LIMITS.maxProgramCharacters,
  };
}

function batchReviewContext(request: GeneralImageModelRequest): GeneralImageBatchReviewContext | null {
  if (request.role !== 'critic' || !request.shareEvidence || request.collectionBinding) return null;
  return request.batchReview === undefined ? null : parseGeneralImageBatchReviewContext(request.batchReview);
}

function imageVariantsPlanning(request: GeneralImageModelRequest) {
  const capacity = parseGeneralImageImageVariantsCapacity(request.imageVariants);
  const sources = request.assets.filter(asset => asset.role === 'source');
  const source = sources[0];
  if (request.role !== 'planner' || !request.shareEvidence || !request.imageServicesAllowed || !request.imageService || request.planRequired || request.criteriaRevision
    || request.loadedMethod || request.collectionBinding || request.browserCompositionEvidence || upscaleExceedsSourceDimensions(request) !== null
    || isRecolorPerimeterFleckRepair(request) || isCornerBadgeFleckRepair(request)
    || request.assets.some(asset => asset.role === 'reference') || request.requirements.some(requirement => requirement.proof && requirement.proof.kind !== 'visual')
    || !capacity || sources.length !== 1 || source?.id !== 'source' || capacity.imageCeilingMicros !== request.imageService.maxCostMicrosPerCall
    || capacity.imageCeilingMicros > request.maxImageCostMicros) return null;
  const hasMask = request.assets.some(asset => asset.role === 'mask');
  const fits = (variants: 2 | 3) => imageVariantsFitBounds({ width: source.width, height: source.height, hasMask, variants, availableCandidateSlots: capacity.candidateSlots });
  const maxVariantsNow = capacity.maxVariantsNow === 3 && fits(3) ? 3 : capacity.maxVariantsNow >= 2 && fits(2) ? 2 : 0;
  return Object.freeze({ ...capacity, maxVariantsNow });
}

/** Planners under-used admitted generative edits; image calls are cheap relative to the planner and critic, which this steer reflects. */
const IMAGE_EDIT_PREFERENCE_GUIDANCE = ' When a named helper does exactly what the goal asks (a contact shadow, a recolour, product framing), call that helper first: it changes nothing else and is reviewed once. Use image-edit for content that does not exist yet (a scene, a removal over textured or complex surfaces, an extension) or for a localized defect a helper left. An admitted image-edit is a strong, inexpensive tool here: image calls are cheap relative to planner and critic turns. Write one complete prompt that states the requested result and what must stay unchanged, and use the task mask or a targetRegionId to bound it. Image allowance left unused at the deadline is wasted: when a localized defect survived an earlier Python experiment in this task (edge remnants, pale strips, unrecolored patches, seams, shading or blending), make the next experiment an image-edit bounded to that box with the task mask or a targetRegionId instead of another Python pass.';
const PLANNER_ROLE = 'You are a planner for a bounded image-editing task. Return the required JSON envelope only. When local code draws replacement content after an image-service failure, say plainly in the result summary that it is a local procedural fallback. Never present drawn shapes or synthetic texture as a photographic object. Each step is a new bounded task whose current source already includes every kept step. Every candidate is independently reviewed and the task loops on review findings until a candidate is accepted or the deadline, so make each candidate a focused step on the open findings that keeps progress already reviewed. Write existing result summaries, including the summary returned by a generated program, as one short person-facing sentence about what changed, in the past tense and second person where natural. Never call the image a candidate in that sentence. Retain partial outcomes and uncertainty; never claim a planned change already happened or imply that the person has kept it. Keep evidence and attempt bookkeeping in their existing fields.';
/** One defect-to-tool table replaces the conflicting preference ladders; image-edit rows appear only while an image-edit is admitted now. */
function defectRouting(request: GeneralImageModelRequest, pythonTools: GeneralImageQualifiedPythonTools | null): string {
  const edge = pythonTools?.toolkitRevision === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION ? 'pythonTools.defringeSubjectEdges at most once per region' : 'one bounded Python edge cleanup per region';
  const helpers = pythonTools?.toolkitRevision === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION && request.remainingExperiments !== 0 && helperFirstContract();
  const tonal = 'uniform tonal or white-balance shift -> native adjustment or a Python color fit';
  const exact = 'exact geometry, compositing, alpha and measurement -> Python';
  const inputs = pythonTools?.toolkitRevision === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION ? DEFRINGE_INPUT_GUIDANCE : '';
  return imageEditPreference(request)
    ? ` Defect routing: thin edge halo or stair-step -> ${edge}, then an image-edit bounded by the task mask or a targetRegionId on its worst1/worst2 boxes and on any matte finding that survives; ${tonal}; ${helpers ? `${SUBJECT_HELPER_ROUTING}; ` : ''}material or real-surface recolor, ${helpers ? '' : 'contact or cast shadow, '}relighting and light direction, reflections, texture or finish harmonization, blending inserted or changed content and repair of AI-generated geometry -> bounded image-edit; ${exact}. Before the first recolor image-edit of a SAM region, derive dilate with radiusPx 1-2 on it: SAM masks stop short of anti-aliased rims.${SHADOW_TARGET_GUIDANCE}${inputs}`
    : ` Defect routing: thin edge halo or stair-step -> ${edge}; ${tonal}; ${exact}.${inputs}`;
}
/** s01/s03/s06 (waves 16-17): edit_mask == subject mask blocked the outer halo, held objects were cut out of edit_mask, counted SAM prompts matched nothing and erode was used as a rim band. */
const DEFRINGE_INPUT_GUIDANCE = ' For defringe_subject_edges, an edit_mask equal to the subject mask blocks the outer halo band where pale rims sit (outerHaloBlockedPx > 0 shows it): pass edit_mask = a dilate of the subject region with radiusPx 6 intersected with task permission, or omit edit_mask. Segment held or touching objects (for example a clipboard) and pass them as attached_mask; do not cut rectangles out of edit_mask. SAM text prompts take plain nouns only (\'woman\', \'clipboard\'), with no counts or qualifiers: counted or qualified prompts matched nothing. erode shrinks a region inward and is not a boundary band; use dilate to reach rims.';
/**
 * w32-w34 made 0 add_contact_shadow or harmonize_subject_to_scene calls: the image-edit row above took contact shadows on 212 of 221
 * planner turns, and the w34 s02 full-frame shadow edit lost 4 of 4 blind pairs to black rings. The helpers come first; image-edit stays
 * reachable after a reviewed helper candidate. GENERAL_IMAGE_HELPER_FIRST_CONTRACT=off restores the earlier routing, helper guidance and
 * critic text for comparison runs.
 */
const SUBJECT_HELPER_ROUTING = 'contact or cast shadow under a product or person -> pythonTools add_contact_shadow with the SAM subject mask and a SAM floor region as ground_mask, first; a bounded image-edit for that shadow only after the helper candidate was reviewed and still failed; a review-cited subject tone or color cast mismatch -> pythonTools harmonize_subject_to_scene first, never on a subject the goal says to preserve exactly without that citation';
const helperFirstContract = generalImageHelperFirstContract;
/** s03 (wave 17) chased contact shading while a white matte remnant stayed in place. */
const SHADOW_TARGET_GUIDANCE = ' Before routing a defect to contact or cast shadow, confirm that no visible matte remnant or white rim remains at that location; a remnant there is an edge defect.';
const IMAGE_EDIT_BEST_OF_GUIDANCE = ' This image service renders each image-edit several independent ways and returns only the best-ranked rendering as the one candidate for review, so one image-edit costs one review, not one per rendering. Prefer image-edit over image-edit-variants.';
function preservesGlassAppearance(text: string): boolean {
  return text.split(/[.!?;\n]/).some(sentence =>
    /\b(?:preserve|keep|leave)\b.{0,35}\b(?:glass|glazing)\b.{0,25}\b(?:unchanged|untouched|exactly|as[- ]is)\b/i.test(sentence)
    || /\b(?:do not|don['’]t|never)\s+(?:change|alter|touch)\b.{0,30}\b(?:glass|glazing)\b/i.test(sentence)
    || /\b(?:do not|don['’]t|never|avoid|without|no)\b.{0,32}\b(?:added?\s+)?(?:reflections?|sheen|glare)\b/i.test(sentence));
}

/** Guidance for a fallback edit of one cubby at a time. */
export function buildSeeThroughGlassImageEditPromptGuidance(
  options: Readonly<{ hasApprovedReference: boolean; glassEffectRequested?: boolean }> = { hasApprovedReference: false },
): string {
  const referenceClause = options.hasApprovedReference
    ? ' Use the approved reference for the recessed interior lighting and dark material colour only. Keep the source items, and never copy the reference photo’s layout, empty compartments, or logo.'
    : '';
  const glassClause = options.glassEffectRequested
    ? ' Add only the glass effect the person explicitly requested.'
    : ' Preserve the existing clear glass exactly. Explicitly forbid added haze, frost, streaks, sheen, and reflections.';
  return `Choose a single cubby with one eroded interior mask, using targetRegionId when the task mask covers several panes. Send a cropped single cubby and composite the result back through only that pane mask. Ask the image service to relight the existing items to match the dim cubby, soften the cut-out edges by 1–2 pixels, remove bright matte fringes, and add close shelf contact and soft back-wall occlusion. Keep each item’s identity, position, and texture.${glassClause}${referenceClause} Preserve the frame, keypad, and nameplate.`;
}

function hasAttachedReferenceForImageEdit(request: GeneralImageModelRequest): boolean {
  return request.role === 'planner'
    && request.imageServicesAllowed
    && !request.collectionBinding
    && request.assets.some(asset => asset.role === 'reference' && asset.id !== 'collection-reference' && asset.id !== GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID);
}

function hasVisibleGlassReference(request: GeneralImageModelRequest): boolean {
  return request.shareEvidence
    && !request.collectionBinding
    && request.previews.some(preview => preview.role === 'reference' && !preview.crop && dataUrl(preview.dataUrl) !== null
      && request.assets.some(asset => asset.role === 'reference' && asset.id === preview.assetId));
}

/** Person-attached references supply visual appearance cues only; the image model must not copy their layout or logo (ADR 0164). */
const ATTACHED_REFERENCE_IMAGE_EDIT_GUIDANCE = ' A person-attached reference photo is present. When writing an image-edit prompt, state specifically what to take from the reference (interior look, lighting, reflections, materials), and explicitly instruct the image service never to copy the reference photo’s layout or logo.';
function imageEditPreference(request: GeneralImageModelRequest): '' | 'prefer' | 'best-of' {
  if (request.role !== 'planner' || !request.imageServicesAllowed || !request.imageService || request.maxImageCostMicros < request.imageService.maxCostMicrosPerCall || upscaleExceedsSourceDimensions(request) !== null || isRecolorPerimeterFleckRepair(request) || isCornerBadgeFleckRepair(request)) return '';
  return /-best-of-\d/.test(request.imageService.executionRevision) ? 'best-of' : 'prefer';
}

/** Planners wrote images["OBSERVED"] into ordinary experiments after seeing the diagnostic contract. */
const DIAGNOSTIC_OBSERVED_KEY_GUIDANCE = ' The previous-candidate preview is read-only review context, and a Python input only under its own asset ID when the host supplies it as a reference; the images["OBSERVED"] key exists only inside diagnostic-candidate programs, never in ordinary experiments.';

const MAX_PREVIEW_DATA_URL_CHARACTERS = 8 * 1024 * 1024;

function dataUrl(value: string): string | null {
  return value.length <= MAX_PREVIEW_DATA_URL_CHARACTERS
    && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
    ? value
    : null;
}

/** A planning hint names no private candidate authority; the host resolves the selected REVISE output. */
function repairInputContext(request: GeneralImageModelRequest): GeneralImageRepairInputPlanningContext | null {
  if (request.role !== 'planner' || !request.shareEvidence || !request.imageServicesAllowed || !request.imageService
    || request.maxImageCostMicros < request.imageService.maxCostMicrosPerCall || request.loadedMethod || request.collectionBinding
    || isRecolorPerimeterFleckRepair(request) || isCornerBadgeFleckRepair(request)
    || request.assets.some(asset => asset.role === 'reference')) return null;
  const context = parseGeneralImageRepairInputPlanningContext(request.repairInput);
  const source = request.assets.find(asset => asset.role === 'source');
  const previews = request.previews.filter(preview => preview.assetId === GENERAL_IMAGE_REPAIR_ASSET_ID);
  const full = previews.filter(preview => preview.crop === undefined);
  if (!context || !source || full.length !== 1 || previews.some(preview => preview.role !== 'candidate' || dataUrl(preview.dataUrl) === null)) return null;
  const scale = Math.min(1, 512 / Math.max(source.width, source.height));
  return full[0]?.width === Math.max(1, Math.round(source.width * scale)) && full[0]?.height === Math.max(1, Math.round(source.height * scale)) ? context : null;
}

/** Local admission supplies the reviewed proposal and its actual parent without another image call. */
function localRepairInputContext(request: GeneralImageModelRequest): GeneralImageLocalRepairInputPlanningContext | null {
  if (request.role !== 'planner' || !request.shareEvidence || request.planRequired || request.loadedMethod || request.collectionBinding
    || request.browserCompositionEvidence || request.requirements.some(requirement => requirement.proof && requirement.proof.kind !== 'visual')
    || request.assets.some(asset => asset.role === 'reference' || asset.id === GENERAL_IMAGE_REPAIR_ASSET_ID || asset.id === GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID)) return null;
  const context = parseGeneralImageLocalRepairInputPlanningContext(request.localRepairInput);
  const source = request.assets.find(asset => asset.role === 'source');
  if (!context || !source) return null;
  const scale = Math.min(1, 512 / Math.max(source.width, source.height));
  const matches = (assetId: string, role: 'source' | 'candidate' | 'reference') => {
    const previews = request.previews.filter(preview => preview.assetId === assetId);
    const full = previews.filter(preview => preview.crop === undefined);
    return full.length === 1 && previews.every(preview => preview.role === role && dataUrl(preview.dataUrl) !== null)
      && full[0]?.width === Math.max(1, Math.round(source.width * scale)) && full[0]?.height === Math.max(1, Math.round(source.height * scale));
  };
  return matches(source.id, 'source') && matches(GENERAL_IMAGE_REPAIR_ASSET_ID, 'candidate')
    && (context.parentAssetId === 'source' || matches(GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID, 'reference')) ? context : null;
}

/** The host advertises the complete accepted-raster path; region records still carry their own input identity. */
function currentRegionInputContext(request: GeneralImageModelRequest): readonly GeneralImageRegionReference[] | null {
  if (request.role !== 'planner' || !request.shareEvidence || request.planRequired || request.loadedMethod || request.collectionBinding
    || request.browserCompositionEvidence || request.requirements.some(requirement => requirement.proof && requirement.proof.kind !== 'visual')
    || request.assets.some(asset => asset.role === 'reference') || parseGeneralImageCurrentRegionInputCapability(request.currentRegionInput)?.ready !== true) return null;
  const source = request.assets.find(asset => asset.role === 'source');
  const previews = request.previews.filter(preview => preview.assetId === GENERAL_IMAGE_CURRENT_ASSET_ID);
  const full = previews.filter(preview => preview.crop === undefined);
  if (!source || full.length !== 1 || previews.some(preview => preview.role !== 'candidate' || dataUrl(preview.dataUrl) === null)) return null;
  const scale = Math.min(1, 512 / Math.max(source.width, source.height));
  if (full[0]?.width !== Math.max(1, Math.round(source.width * scale)) || full[0]?.height !== Math.max(1, Math.round(source.height * scale))) return null;
  return (request.regions ?? []).flatMap(value => {
    const region = parseGeneralImageRegionReference(value);
    return region && region.taskId === request.taskId && region.intentEpoch === request.intentEpoch && region.sourceAssetId === GENERAL_IMAGE_CURRENT_ASSET_ID
      && region.width === source.width && region.height === source.height && region.coverage > 0 ? [region] : [];
  });
}

/** Only the canonical Node request can expose the reserved parent as independent review context. */
function continuationReviewContext(request: GeneralImageModelRequest): VerifiedContinuationReview | null {
  const context=getVerifiedContinuationReview(request);
  const parents=request.previews.filter(preview=>preview.assetId===GENERAL_IMAGE_CONTINUATION_PARENT_ID);
  if(request.continuationReview!==undefined||request.assets.some(asset=>asset.id===GENERAL_IMAGE_CONTINUATION_PARENT_ID)||parents.length&&!context)throw new GeneralImageModelTurnError('invalid-proposal');
  if(!context)return null;
  if(request.role!=='critic'||!request.shareEvidence||request.collectionBinding||parents.filter(preview=>!preview.crop).length!==1||parents.some(preview=>preview.role!=='reference'))throw new GeneralImageModelTurnError('invalid-proposal');
  return context;
}

/** Method authoring and reuse text is noise for a one-off task with no creation left, no catalog and no method obligation. */
function methodsInPlay(request: GeneralImageModelRequest): boolean {
  return request.remainingMethodCreations !== 0 || (request.methods?.length ?? 0) > 0 || request.loadedMethod !== undefined
    || request.requirements.some(requirement => requirement.proof !== undefined && requirement.proof.kind !== 'visual');
}

const METHOD_REGION_PREPARATION_GUIDANCE = ' For repeatable object selection, a reusable general-image-method-v3 may include one regionPreparation only when methodRegionPreparation advertises ready support for its exact modelId, checkpointSha256 and executionRevision. Choose V3 only when a repeatable technique justifies fresh localization on later sources; ordinary one-off edits retain their existing fast path. V3 is source-only: no reference slots, and only Python or an image-service artifact with target region-required. Set regionPreparation.kind to sam-text, bind the advertised model identity, and build queryParts from literal text or declared scalar parameters; the rendered concise visual noun phrase must be at most 120 characters. Choose matches exactly-one for one intended instance or all-complete only when every returned instance is intended; choose target inside or outside explicitly. The host performs fresh preparation for each trial and item and resolves the effective region; submit the original invocation parameters with no targetRegionId and never invent or reuse a task handle. Preparation is one complete SAM census of at most four masks, with at most one union and one inversion within the original allowed area. Zero, ambiguous, truncated, inconsistent or empty localization is an exception before paid editing, never permission to use the whole image or invent a fallback. A saved preparation recipe is not execution evidence or qualification: explicit method-tested and method-reused obligations still require their typed host proof.';

const WORKING_IMAGE_PRESERVATION_GUIDANCE = ' Begin every image-edit prompt with LOCAL EDIT: for bounded removals or repairs, TONE EDIT: for illumination, colour or tone without geometry changes, or STRUCTURAL EDIT: for a new scene, background or actual shape change. For local edits, first prepare a tight region covering every named part and use its admitted targetRegionId (or the task mask) whenever region operations are available. Never drop the mask or fall back to an unmasked image edit for a local or part-scoped request: if a usable region cannot be prepared, pause and ask the person to show the area instead of sending the whole photo unmasked. Never regenerate unrelated pixels. Tone edits transfer only smooth illumination onto original detail. Distinguish immutable ORIGINAL protection and source-object identity from mixed source/background boundary pixels and useful scene context already present in CURRENT or an offered REPAIR input. Source-safe exterior is not automatically disposable CURRENT content. Preserve useful working-image context unless the actual goal, newest directions or a demonstrated defect justifies changing it; correcting a parent defect is allowed. When a reviewed candidate (images["previous-candidate"], images["REPAIR"], or accepted CURRENT) is already mostly right and only localized traces, ghosts, mottling, edge remnants, or small defects remain, refine that best candidate as the base and use the original (images[context["sourceAssetId"]]) as the map (to locate original marks, edges, or untouched detail) within the critic\'s cited finding boxes instead of discarding the candidate and starting over from the source. Editable support bounds permission, not a command to replace every supported pixel. Without admitted currentRegionInput, SAM and region handles are bound to ORIGINAL, not CURRENT or REPAIR; no refreshed narrow REPAIR mask is available. Use only actually admitted region operations and Python assets, including a previous-candidate reference only when the host supplied it. A contextual parent preview is read-only evidence, not a new Python input. Keep the retained REPAIR footprint; missing support is a limitation, not permission to widen it or regenerate a mask. Existing image services remain optional within their admitted input and budget.';
const CONTINUATION_REVIEW_GUIDANCE = ' This review includes a Node-verified working-parent reference: it is the actual working input used to produce this RESULT, not a replacement for ORIGINAL. Judge ORIGINAL source identity and every original obligation independently against RESULT. Also compare the working-parent reference with RESULT for useful, goal-relevant context that should survive continuation. Keep useful parent changes unless the actual goal or latest directions intentionally remove, replace or relocate them, or the parent contains a demonstrated defect that this task should correct. Do not freeze parent defects, restore obsolete original background automatically, or infer that any requirement is met from the reference alone. Record demonstrated loss of required parent context in the existing candidate observations and blocking issues under the actual requirements; neutral, positive and intentional changes are not blocking issues. sourceComparison sourceObservation/sourceLandmarks and localized quality findings remain ORIGINAL-to-RESULT only: never substitute working-parent as source or cite its reference views as localized source evidence. The existing source-comparison-v2 and localized-quality-v1 output shapes are unchanged. If a supplied parent detail needs inspection, use only the exact working-parent inspection ID when admitted; it is read-only, uses the same source-coordinate bounds and grants no extra call, mask, edit or publication authority.';

const REPAIR_PLANNER_GUIDANCE = ' REPAIR is an optional host-selected actual reviewed unsuccessful candidate with canonical REVISE feedback, not an accepted result, CURRENT or the incumbent. Compare its exact candidate preview, the supplied summary/issues, and any localized repairInput.findings boxes with the original goal, user directions and every requirement; the feedback grants no met status or success. To correct it with an admitted one-off image service, use sourceAssetId REPAIR, the original task maskAssetId or null, and targetRegionId null. The host preserves the actual parent footprint intersected with original task permission and original alpha; null does not widen that footprint. Never reuse ORIGINAL SAM regions on REPAIR or combine this input with arbitrary reference assets, reusable methods, native compositions, cohorts or collections. The separately advertised originalReference selector is the only optional ORIGINAL image-reference exception. No candidate IDs, receipts, proof fields, new allowance or automatic retry are available. Choose the original source, accepted CURRENT, or REPAIR when appropriate, or stop with a factual finish; no fixed sequence is required. When REPAIR has fewer and less severe open findings than the other reviewed candidates, continue from REPAIR instead of restarting from ORIGINAL or SOURCE; address one defect class per image-edit; restart only when REPAIR has a major or critical introduced finding. In Python, refine images["REPAIR"] or images["previous-candidate"] as the base and use images[context["sourceAssetId"]] as the map within the critic\'s finding boxes instead of starting over from source. A REPAIR image-edit changes only its open finding boxes (padded 12 px) plus a thin band (6-20 px) just outside the subject edge; a box outside that reach is refused before dispatch, so use CURRENT or SOURCE with a targetRegionId whose mask covers it. Each result needs fresh independent review and explicit Keep.';

const CURRENT_REGION_PLANNER_GUIDANCE = ' currentRegionInput permits existing SAM segment requests with sourceAssetId CURRENT for the actual accepted working raster, including objects absent from ORIGINAL. Use only advertised regionCapabilities. Refine or derive listed handles only within the same sourceAssetId and sourceSha256; never mix ORIGINAL and CURRENT or different accepted rasters. To edit a listed CURRENT-bound region, submit an ordinary experiment with input CURRENT and its targetRegionId. In that selected Python mode, images[context["sourceAssetId"]] is CURRENT, not ORIGINAL; images["mask"] is the CURRENT region intersected with immutable original permission. Preserve CURRENT outside that mask, ORIGINAL outside original permission and ORIGINAL alpha; the worker retains ORIGINAL independently, without adding an original reference array. Existing CURRENT handles remain usable for Python when no new region operations remain. REPAIR segmentation and CURRENT-region methods, native compositions and image-service edits are unavailable. The result needs fresh independent actual-parent review and explicit Keep within the same allowances.';

/** Matte-edge critiques kept drawing generative edits that added new edge artifacts; the one-call defringe helper unmixes inherited fringe instead. */
const MATTE_EDGE_FEEDBACK_RE = /\bmatte[- ]edge\b|\bfring(?:e|es|ed|ing)\b|\bhalos?\b|\bmatte (?:remnant|residue|line|fragment)s?\b|\bstair[- ]?step(?:s|ped|ping)?\b|\bjagged\b|\baliased\b/i;
const DEFRINGE_PLANNER_GUIDANCE = ' The latest critique cites matte-edge, fringe or halo defects along a subject boundary. Route them by the defect routing table; for the defringe step, call defringe_subject_edges on the current image with the subject mask (inherited mask alpha, SAM region or layer alpha), keep the default band_px="auto" so the band follows the measured halo width per contour segment (fixed 2-4 px bands left wide rims behind), confine it with edit_mask when the finding is local, and return its pixels with r["measurements"]. Never pass the subject mask itself as edit_mask (outerHaloBlockedPx > 0 shows the blocked outer halo): use the subject region dilated by radiusPx 6 intersected with task permission, or omit edit_mask, and pass held objects as attached_mask. haloEnergyBefore/haloEnergyAfter and residualSegments (source-pixel bboxes worst first) show where measured halo remains; target a second call on r["pixels"] at those boxes, forcing a wider int band_px only where haloInPx exceeds bandInPx. For stair-stepped, jagged, aliased or angular edges pass a boolean mask with alpha_source="mask": the default smooth_outline="auto" turns the mask pixel steps into an anti-aliased curve (raise it to 3 for coarse steps) and speckle_px repaints detached mask specks. Do not hand-assemble a trimap or background field and do not regenerate the subject only to clean its edge; an image edit remains the preferred tool for missing geometry and for lighting, shadow, contact, color, texture or blending defects that are not thin edge rims. Inspect the cited edges afterwards; residual measurements are not visual proof. If an earlier experiment in this task already ran defringe_subject_edges on this edge and the critique still cites remnants there, and an image-edit is admitted, switch to an image-edit bounded to that edge box rather than a further defringe pass.';
function defringePlanning(request: GeneralImageModelRequest, pythonTools: GeneralImageQualifiedPythonTools | null): boolean {
  return request.role === 'planner' && pythonTools?.toolkitRevision === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION && request.remainingExperiments !== 0 && MATTE_EDGE_FEEDBACK_RE.test(request.feedback);
}
/** Composite critiques also cite a subject whose tone or cast does not match the scene, or that floats without a shadow; two bounded one-call helpers cover the exact, statistical part. */
const SUBJECT_HARMONY_FEEDBACK_RE = /\b(?:colou?r|tone|white[- ]balance|cast|exposure) (?:mismatch|does not match|inconsistent)|\bpasted[- ]on\b|\bharmoni[sz]/i;
const HARMONIZE_PLANNER_GUIDANCE = ' The latest critique or an open contact or lighting finding cites a subject whose tone, exposure, contrast or color cast does not match the scene. For a bounded statistical match, call harmonize_subject_to_scene on the current image with the subject mask in one experiment and return its pixels with r["measurements"]: it compares a scene ring with the subject interior in Lab and applies a clamped tone, contrast and white-balance transfer to subject pixels only (confine it with edit_mask when the finding is local; lower strength when the subject is legitimately brighter or more colorful than its surroundings). deltaEBefore/deltaEAfter and castDeltaEBefore/castDeltaEAfter are not visual proof; inspect the subject against the scene. A bounded image-edit remains preferred for relighting, light direction and local shading; for a subject-wide tone or cast mismatch run this helper first and use an image-edit only after its reviewed candidate still shows the mismatch.';
const LEGACY_HARMONIZE_PLANNER_GUIDANCE = ' The latest critique cites a subject whose tone, exposure, contrast or color cast does not match the scene. For a bounded statistical match, call harmonize_subject_to_scene on the current image with the subject mask in one experiment and return its pixels with r["measurements"]: it compares a scene ring with the subject interior in Lab and applies a clamped tone, contrast and white-balance transfer to subject pixels only (confine it with edit_mask when the finding is local; lower strength when the subject is legitimately brighter or more colorful than its surroundings). deltaEBefore/deltaEAfter and castDeltaEBefore/castDeltaEAfter are not visual proof; inspect the subject against the scene. A bounded image-edit remains preferred for relighting, light direction and local shading; when image calls remain, a bounded image-edit is also fine for the color mismatch.';
const SUBJECT_SHADOW_FEEDBACK_RE = /\b(?:contact|cast|drop) shadows?\b|\bfloat(?:s|ing)\b|\bgrounding\b|\bungrounded\b/i;
// ── 2. Task Intent and Visible Change ────────────────────────────────────────
export type GeneralImageTaskIntent =
  | 'erase-reconstruct'
  | 'composite-realism'
  | 'composite-grounding'
  | 'recolor'
  | 'upscale-detail'
  | 'general';

const ERASE_RECONSTRUCT_RE = /\b(?:remove|erase|delete|strip|wipe|clear)\b.{0,80}\b(?:text|lettering|words?|promo(?:tional)?|badge|logo|seal|sticker|label|watermark|stamp|banner|caption|overlay|mark|tag|sign|object|stain|spot|blemish)\b/i;
const UPSCALE_DIMENSIONS_RE = /\b(\d{3,5})\s*[×x]\s*(\d{3,5})\b/i;
const COMPOSITE_REALISM_INTENT_RE = /\b(?:through\s+the\s+(?:\w+\s+)?glass|behind\s+(?:the\s+)?glass|pasted[- ]?(?:in|on)|composite|make\s+(?:it|this|what\s+you\s+see.{0,40})\s+look\s+(?:real|natural|cohesive)|match\s+.{0,60}(?:lighting|colour|color))\b/i;

function classifyIntentText(text: string): GeneralImageTaskIntent {
  const trimmed = text.trim();
  if (!trimmed) return 'general';
  const { families, replacesBackground } = requestContract(trimmed);
  if (replacesBackground) return 'general';
  if (families.includes('surface-text') || ERASE_RECONSTRUCT_RE.test(trimmed)) return 'erase-reconstruct';
  if (families.includes('upscale')) return 'upscale-detail';
  if (families.includes('recolor')) return 'recolor';
  if (families.includes('glass')) return 'composite-realism';
  if (families.includes('composite')) return 'composite-grounding';
  if (COMPOSITE_REALISM_INTENT_RE.test(trimmed)) return 'composite-realism';
  return 'general';
}

function activeIntentText(goal: string, userDirections: readonly string[] = []): string {
  for (let index = userDirections.length - 1; index >= 0; index -= 1) {
    const direction = userDirections[index] ?? '';
    if (classifyIntentText(direction) !== 'general') return direction;
  }
  return goal;
}

/** Classifies a task goal (and newest steering directions) into its prompt-routing intent class. */
export function classifyGeneralImageTaskIntent(goal: string, userDirections: readonly string[] = []): GeneralImageTaskIntent {
  if (requestContract(goal, userDirections).replacesBackground) return 'general';
  return classifyIntentText(activeIntentText(goal, userDirections));
}

export interface GeneralImageMinimumChangeThreshold {
  readonly intent: GeneralImageTaskIntent;
  readonly label: string;
  /** Minimum mean absolute channel delta (0-255) inside the target (or across changed pixels when no target region count is present). */
  readonly minTargetMeanAbsoluteDelta: number;
  /** Minimum fraction (0-1) of target pixels changed when browserRegionMeasurement gives insidePixels. */
  readonly minTargetChangedFraction: number;
  /** Minimum whole-image meanAbsoluteDelta (0-255) for room-scale intents when no region narrows the denominator; 0 for localized intents. */
  readonly minWholeMeanAbsoluteDelta: number;
}

/**
 * Named minimum visible change floors per intent: prevents the critic from accepting near-no-op edits
 * ("barely changed") while keeping small-area edits (such as corner badges) judged by change inside the target.
 */
export const GENERAL_IMAGE_MINIMUM_VISIBLE_CHANGE: Readonly<Record<GeneralImageTaskIntent, GeneralImageMinimumChangeThreshold>> = Object.freeze({
  'composite-grounding': Object.freeze({
    intent: 'composite-grounding',
    label: 'composite room grounding',
    minTargetMeanAbsoluteDelta: 3.0,
    minTargetChangedFraction: 0.05,
    minWholeMeanAbsoluteDelta: 1.5,
  }),
  'composite-realism': Object.freeze({
    intent: 'composite-realism',
    label: 'composite and glass realism',
    minTargetMeanAbsoluteDelta: 3.5,
    minTargetChangedFraction: 0.10,
    minWholeMeanAbsoluteDelta: 0,
  }),
  'erase-reconstruct': Object.freeze({
    intent: 'erase-reconstruct',
    label: 'removal and surface reconstruction',
    minTargetMeanAbsoluteDelta: 4.0,
    minTargetChangedFraction: 0.05,
    minWholeMeanAbsoluteDelta: 0,
  }),
  recolor: Object.freeze({
    intent: 'recolor',
    label: 'object recolour',
    minTargetMeanAbsoluteDelta: 6.0,
    minTargetChangedFraction: 0.15,
    minWholeMeanAbsoluteDelta: 0,
  }),
  'upscale-detail': Object.freeze({
    intent: 'upscale-detail',
    label: 'detail sharpening',
    minTargetMeanAbsoluteDelta: 2.0,
    minTargetChangedFraction: 0.05,
    minWholeMeanAbsoluteDelta: 0,
  }),
  general: Object.freeze({
    intent: 'general',
    label: 'general image edit',
    minTargetMeanAbsoluteDelta: 2.0,
    minTargetChangedFraction: 0.02,
    minWholeMeanAbsoluteDelta: 0,
  }),
});

export interface GeneralImageMinimumVisibleChangeEvaluation {
  readonly intent: GeneralImageTaskIntent;
  readonly intentLabel: string;
  readonly wholeMeanAbsoluteDelta: number;
  readonly changedPixels: number;
  readonly totalPixels: number;
  readonly changedFraction: number;
  readonly targetMeanAbsoluteDelta: number;
  readonly targetChangedFraction: number;
  readonly meanInsideLumaDelta: number | null;
  readonly minimumTargetMeanAbsoluteDelta: number;
  readonly minimumTargetChangedFraction: number;
  readonly minimumWholeMeanAbsoluteDelta: number;
  readonly pairedNativeCropCount: number;
  readonly belowMinimum: boolean;
  readonly reason: string | null;
}

function countPairedNativeCrops(previews: GeneralImageModelRequest['previews']): number {
  const sourceKeys = new Set<string>();
  const candidateKeys = new Set<string>();
  for (const preview of previews) {
    if (!preview.crop) continue;
    const key = `${preview.crop.x}:${preview.crop.y}:${preview.crop.width}:${preview.crop.height}:${preview.crop.sourceWidth}:${preview.crop.sourceHeight}`;
    if (preview.role === 'source') sourceKeys.add(key);
    else if (preview.role === 'candidate') candidateKeys.add(key);
  }
  let pairs = 0;
  for (const key of sourceKeys) if (candidateKeys.has(key)) pairs += 1;
  return pairs;
}

export interface GeneralImageGeometryReviewEvaluation {
  readonly sourceWidth: number | null;
  readonly sourceHeight: number | null;
  readonly candidateWidth: number | null;
  readonly candidateHeight: number | null;
  readonly outputWidth: number | null;
  readonly outputHeight: number | null;
  readonly gridChanged: boolean;
  readonly geometricTransform: boolean;
  readonly backdropReplaced: boolean;
  readonly skipsPixelDeltaFloor: boolean;
  readonly requestedSize: Readonly<{ width: number; height: number }> | null;
  readonly requestedSizeMatch: boolean | null;
  readonly scale: number | null;
  readonly rotation: number | null;
  readonly measuredChecks: readonly string[];
}

const HOST_FRAMING_CANVAS_RE = /^Host framing places the original on a (\d+)\s*[×x]\s*(\d+)\s*px canvas\./;

/**
 * Evaluates whether a critic request reviews a framing, geometric, backdrop-change, or cross-grid candidate.
 * Cross-grid and geometric framing operations are judged by dimensions, placement/margins, backdrop cleanliness,
 * and visual fidelity rather than the same-grid general-edit pixel-change floor.
 */
export function evaluateGeneralImageGeometryReview(request: GeneralImageModelRequest): GeneralImageGeometryReviewEvaluation | null {
  if (request.role !== 'critic' || !request.shareEvidence) return null;
  const contract = requestContract(request.goal, request.userDirections);
  const source = request.assets.find(asset => asset.role === 'source') ?? null;
  const fullSource = request.previews.find(preview => preview.role === 'source' && !preview.crop) ?? null;
  const fullCandidate = request.previews.find(preview => preview.role === 'candidate' && !preview.crop) ?? null;
  const bg = request.browserGeometry ?? null;
  const hostFramingMatch = HOST_FRAMING_CANVAS_RE.exec(request.feedback);
  const hostOutputWidth = hostFramingMatch ? Number.parseInt(hostFramingMatch[1]!, 10) : null;
  const hostOutputHeight = hostFramingMatch ? Number.parseInt(hostFramingMatch[2]!, 10) : null;
  const pureFramingContract = contract.families.includes('framing')
    && contract.families.every(family => family === 'framing' || family === 'background');
  const previewGridDiffers = fullSource !== null && fullCandidate !== null
    && (fullSource.width !== fullCandidate.width || fullSource.height !== fullCandidate.height);
  const measurementGridDiffers = source !== null && request.browserMeasurement != null
    && request.browserMeasurement.totalPixels !== source.width * source.height;
  const factsGridDiffers = request.verifiedFacts?.dimensionsMatchSource === false;
  const hostOutputDiffers = source !== null && hostOutputWidth !== null && hostOutputHeight !== null
    && (hostOutputWidth !== source.width || hostOutputHeight !== source.height);
  const gridChanged = bg?.gridChanged === true || previewGridDiffers || measurementGridDiffers || factsGridDiffers || hostOutputDiffers;
  const geometricTransform = bg?.geometricTransform === true
    || (bg === null && (hostFramingMatch !== null || pureFramingContract));
  const backdropReplaced = bg?.backdropReplaced === true || contract.replacesBackground;
  const skipsPixelDeltaFloor = gridChanged || geometricTransform || pureFramingContract;
  if (!bg && !gridChanged && !geometricTransform && !backdropReplaced) return null;

  const sourceWidth = bg?.sourceWidth ?? source?.width ?? null;
  const sourceHeight = bg?.sourceHeight ?? source?.height ?? null;
  const candidateWidth = bg?.candidateWidth ?? request.verifiedFacts?.candidateWidth ?? (gridChanged ? hostOutputWidth : sourceWidth);
  const candidateHeight = bg?.candidateHeight ?? request.verifiedFacts?.candidateHeight ?? (gridChanged ? hostOutputHeight : sourceHeight);
  const outputWidth = bg?.outputWidth ?? hostOutputWidth ?? candidateWidth;
  const outputHeight = bg?.outputHeight ?? hostOutputHeight ?? candidateHeight;
  const requestedSize = contract.targetSize;
  const requestedSizeMatch = requestedSize !== null && outputWidth !== null && outputHeight !== null
    ? outputWidth === requestedSize.width && outputHeight === requestedSize.height
    : null;

  return Object.freeze({
    sourceWidth,
    sourceHeight,
    candidateWidth,
    candidateHeight,
    outputWidth,
    outputHeight,
    gridChanged,
    geometricTransform,
    backdropReplaced,
    skipsPixelDeltaFloor,
    requestedSize,
    requestedSizeMatch,
    scale: bg?.scale ?? null,
    rotation: bg?.rotation ?? null,
    measuredChecks: bg?.measuredChecks ?? Object.freeze([]),
  });
}

/**
 * Evaluates whether a critic request's measured visible change inside the target meets the named minimum
 * for its intent. Returns null when measurements are absent, unmeasured across a different/geometric grid,
 * or evidence sharing is disabled.
 */
export function evaluateGeneralImageMinimumVisibleChange(request: GeneralImageModelRequest): GeneralImageMinimumVisibleChangeEvaluation | null {
  if (request.role !== 'critic' || !request.shareEvidence || !request.browserMeasurement || request.browserMeasurement.totalPixels <= 0) return null;
  const geometry = evaluateGeneralImageGeometryReview(request);
  if (geometry?.skipsPixelDeltaFloor) return null;
  const m = request.browserMeasurement;
  // A positive changedPixels count with exact 0.00 meanAbsoluteDelta is mathematically impossible for a real
  // pixel-by-pixel diff and indicates an unmeasured placeholder (such as a cross-grid or host-framed draft).
  if (m.changedPixels > 0 && m.meanAbsoluteDelta === 0) return null;
  if (geometry?.backdropReplaced && m.changedPixels > 0) return null;
  const intent = classifyGeneralImageTaskIntent(request.goal, request.userDirections);
  const threshold = GENERAL_IMAGE_MINIMUM_VISIBLE_CHANGE[intent];
  const rm = request.browserRegionMeasurement ?? null;
  const round2 = (value: number) => Math.round(value * 100) / 100;
  const round4 = (value: number) => Math.round(value * 10_000) / 10_000;
  const wholeMeanAbs = m.meanAbsoluteDelta;
  const changedFraction = m.changedPixels / m.totalPixels;
  const meanOnChanged = m.changedPixels > 0 ? (m.meanAbsoluteDelta * m.totalPixels) / m.changedPixels : 0;
  const pairedCrops = countPairedNativeCrops(request.previews);
  // A repair step over an already-changed parent reports incremental delta in browserMeasurement while verifiedFacts tracks cumulative changed pixels vs ORIGINAL.
  const isIncrementalRepair = request.verifiedFacts !== undefined && request.verifiedFacts !== null
    && request.verifiedFacts.changedPixels > m.changedPixels * 1.5;

  let targetMeanAbs: number;
  let targetChangedFrac: number;
  let belowMinimum = false;
  let reason: string | null = null;

  if (rm !== null && rm.insidePixels > 0) {
    targetChangedFrac = rm.changedInsidePixels / rm.insidePixels;
    targetMeanAbs = rm.maxOutsideRegionDelta === 0
      ? (m.meanAbsoluteDelta * m.totalPixels) / rm.insidePixels
      : meanOnChanged;
    if (m.changedPixels === 0) {
      belowMinimum = true;
      reason = 'zero changed pixels';
    } else if (targetChangedFrac < threshold.minTargetChangedFraction) {
      belowMinimum = true;
      reason = `only ${(targetChangedFrac * 100).toFixed(1)}% of target pixels changed (minimum ${(threshold.minTargetChangedFraction * 100).toFixed(0)}% for ${threshold.label})`;
    } else if (targetMeanAbs < threshold.minTargetMeanAbsoluteDelta) {
      belowMinimum = true;
      reason = `mean target change is ${targetMeanAbs.toFixed(2)}/255 (minimum ${threshold.minTargetMeanAbsoluteDelta.toFixed(1)}/255 for ${threshold.label})`;
    }
  } else if (isIncrementalRepair) {
    targetChangedFrac = request.verifiedFacts!.changedPixels / m.totalPixels;
    targetMeanAbs = meanOnChanged;
    if (m.changedPixels === 0) {
      belowMinimum = true;
      reason = 'zero changed pixels in repair pass';
    } else if (meanOnChanged < 1.0) {
      belowMinimum = true;
      reason = `mean repair change is ${meanOnChanged.toFixed(2)}/255`;
    }
  } else {
    targetChangedFrac = changedFraction;
    targetMeanAbs = meanOnChanged;
    if (m.changedPixels === 0) {
      belowMinimum = true;
      reason = 'zero changed pixels';
    } else if (meanOnChanged < threshold.minTargetMeanAbsoluteDelta) {
      belowMinimum = true;
      reason = `mean change across edited pixels is ${meanOnChanged.toFixed(2)}/255 (minimum ${threshold.minTargetMeanAbsoluteDelta.toFixed(1)}/255 for ${threshold.label})`;
    } else if (threshold.minWholeMeanAbsoluteDelta > 0 && wholeMeanAbs < threshold.minWholeMeanAbsoluteDelta) {
      belowMinimum = true;
      reason = `whole-image mean change is ${wholeMeanAbs.toFixed(2)}/255 (minimum ${threshold.minWholeMeanAbsoluteDelta.toFixed(1)}/255 for ${threshold.label})`;
    }
  }

  return Object.freeze({
    intent,
    intentLabel: threshold.label,
    wholeMeanAbsoluteDelta: round2(wholeMeanAbs),
    changedPixels: m.changedPixels,
    totalPixels: m.totalPixels,
    changedFraction: round4(changedFraction),
    targetMeanAbsoluteDelta: round2(targetMeanAbs),
    targetChangedFraction: round4(targetChangedFrac),
    meanInsideLumaDelta: rm?.meanInsideLumaDelta != null ? round2(rm.meanInsideLumaDelta) : null,
    minimumTargetMeanAbsoluteDelta: threshold.minTargetMeanAbsoluteDelta,
    minimumTargetChangedFraction: threshold.minTargetChangedFraction,
    minimumWholeMeanAbsoluteDelta: threshold.minWholeMeanAbsoluteDelta,
    pairedNativeCropCount: pairedCrops,
    belowMinimum,
    reason,
  });
}

// ── 3. Overlay Text Plate Inspection ─────────────────────────────────────────
const FLAT_PANEL_ZOOM_MIN_FRAME_DIM = 800;

interface EvaluatedOverlayPlateEntry {
  readonly bbox: GeneralImageInspectionRect;
  readonly normalizedBbox: GeneralImageQualityBox;
  readonly coveredByNativeView: boolean;
  readonly coveringNativeViewPairs: readonly (readonly [string, string])[];
  readonly recommendedViewIds: readonly string[];
}

interface OverlayTextPlateInspectionState {
  readonly width: number;
  readonly height: number;
  readonly fullIsNative: boolean;
  readonly plates: readonly EvaluatedOverlayPlateEntry[];
  readonly uncoveredPlates: readonly EvaluatedOverlayPlateEntry[];
  readonly flatPanels: readonly EvaluatedOverlayPlateEntry[];
  readonly uncoveredFlatPanels: readonly EvaluatedOverlayPlateEntry[];
  readonly missingAnyNativeView: boolean;
  readonly overlayPlateReview: VerifiedOverlayPlateReview | null;
}

function rectCoversPlate(outer: GeneralImageInspectionRect, inner: GeneralImageInspectionRect): boolean {
  return outer.x <= inner.x
    && outer.y <= inner.y
    && outer.x + outer.width >= inner.x + inner.width
    && outer.y + outer.height >= inner.y + inner.height;
}

/** A paired crop counts as a 2x zoom when each axis is at most half the source frame. */
function is2xZoomedCropRect(rect: GeneralImageInspectionRect, width: number, height: number): boolean {
  return rect.width <= Math.floor(width / 2) && rect.height <= Math.floor(height / 2);
}

function cropCoversFlatPanel(
  crop: GeneralImageInspectionRect,
  panel: GeneralImageInspectionRect,
  width: number,
  height: number,
): boolean {
  if (rectCoversPlate(crop, panel)) return true;
  const x0 = Math.max(crop.x, panel.x);
  const y0 = Math.max(crop.y, panel.y);
  const x1 = Math.min(crop.x + crop.width, panel.x + panel.width);
  const y1 = Math.min(crop.y + crop.height, panel.y + panel.height);
  if (x1 <= x0 || y1 <= y0) return false;
  const maxCoverableW = Math.min(panel.width, Math.floor(width / 2));
  const maxCoverableH = Math.min(panel.height, Math.floor(height / 2));
  return ((x1 - x0) * (y1 - y0)) / Math.max(1, maxCoverableW * maxCoverableH) >= 0.75;
}

function nativePairedPreviewRects(request: GeneralImageModelRequest): Readonly<{
  fullIsNative: boolean;
  rects: readonly GeneralImageInspectionRect[];
  croppedRects: readonly GeneralImageInspectionRect[];
  zoomed2xRects: readonly GeneralImageInspectionRect[];
}> {
  const source = request.assets.find(asset => asset.role === 'source');
  const fullSourceNative = source !== undefined && request.previews.some(preview => preview.role === 'source' && !preview.crop && preview.width === source.width && preview.height === source.height);
  const fullCandidateNative = source !== undefined && request.previews.some(preview => preview.role === 'candidate' && !preview.crop && preview.width === source.width && preview.height === source.height);
  const fullIsNative = fullSourceNative && fullCandidateNative;
  const sourceCrops = new Map<string, Readonly<{ rect: GeneralImageInspectionRect; zoom: 1 | 2 }>>();
  const candidateCropKeys = new Set<string>();
  for (const preview of request.previews) {
    if (!preview.crop) continue;
    const zoom: 1 | 2 | 0 = preview.width === preview.crop.width && preview.height === preview.crop.height
      ? 1
      : preview.width === preview.crop.width * 2 && preview.height === preview.crop.height * 2
        ? 2
        : 0;
    if (zoom === 0) continue;
    const key = `${preview.crop.x}:${preview.crop.y}:${preview.crop.width}:${preview.crop.height}:${preview.crop.sourceWidth}:${preview.crop.sourceHeight}:${zoom}`;
    if (preview.role === 'source') {
      sourceCrops.set(key, { rect: { x: preview.crop.x, y: preview.crop.y, width: preview.crop.width, height: preview.crop.height }, zoom });
    } else if (preview.role === 'candidate') {
      candidateCropKeys.add(key);
    }
  }
  const croppedRects: GeneralImageInspectionRect[] = [];
  const zoomed2xRects: GeneralImageInspectionRect[] = [];
  for (const [key, entry] of sourceCrops) {
    if (candidateCropKeys.has(key)) {
      croppedRects.push(entry.rect);
      if (entry.zoom === 2) zoomed2xRects.push(entry.rect);
    }
  }
  const rects: GeneralImageInspectionRect[] = [
    ...(fullIsNative && source ? [{ x: 0, y: 0, width: source.width, height: source.height }] : []),
    ...croppedRects,
  ];
  return { fullIsNative, rects, croppedRects, zoomed2xRects };
}

function coveringNativeQualityViewPairs(
  quality: GeneralImageQualityReviewContext | null,
  plate: GeneralImageInspectionRect,
): readonly (readonly [string, string])[] {
  if (!quality) return [];
  const pairs: (readonly [string, string])[] = [];
  for (const view of quality.views) {
    if (view.role !== 'source' || view.kind === 'sheet-triage' || view.scale !== 'native' || view.sourceRect === null) continue;
    if (!rectCoversPlate(view.sourceRect, plate)) continue;
    const peer = quality.views.find(other =>
      other.role === 'candidate'
      && other.kind !== 'sheet-triage'
      && other.scale === 'native'
      && other.sourceRect !== null
      && JSON.stringify(other.sourceRect) === JSON.stringify(view.sourceRect),
    );
    if (peer) pairs.push([view.viewId, peer.viewId]);
  }
  return pairs;
}

function evaluateOverlayTextPlateInspection(
  request: GeneralImageModelRequest,
  quality: GeneralImageQualityReviewContext | null,
  overlayPlateReview: VerifiedOverlayPlateReview | null,
): OverlayTextPlateInspectionState | null {
  if (request.role !== 'critic' || !request.shareEvidence) return null;
  const contract = requestContract(request.goal, request.userDirections);
  if (contract.replacesBackground || overlayPlateReview === null && !requiresOverlayTextRestoration(contract)) return null;
  const source = request.assets.find(asset => asset.role === 'source');
  const width = overlayPlateReview?.width ?? source?.width ?? 1;
  const height = overlayPlateReview?.height ?? source?.height ?? 1;
  const native = nativePairedPreviewRects(request);
  const toNormalized = (bbox: GeneralImageInspectionRect): GeneralImageQualityBox => ({
    x: Math.max(0, Math.min(1, bbox.x / width)),
    y: Math.max(0, Math.min(1, bbox.y / height)),
    width: Math.max(0, Math.min(1 - Math.max(0, bbox.x / width), bbox.width / width)),
    height: Math.max(0, Math.min(1 - Math.max(0, bbox.y / height), bbox.height / height)),
  });
  const plates: EvaluatedOverlayPlateEntry[] = (overlayPlateReview?.plateRects ?? []).map(bbox => {
    const coveredByNativeView = (native.fullIsNative && Math.max(width, height) < FLAT_PANEL_ZOOM_MIN_FRAME_DIM)
      || native.croppedRects.some(rect => rectCoversPlate(rect, bbox));
    const coveringNativeViewPairs = coveringNativeQualityViewPairs(quality, bbox);
    return {
      bbox,
      normalizedBbox: toNormalized(bbox),
      coveredByNativeView,
      coveringNativeViewPairs,
      recommendedViewIds: coveringNativeViewPairs[0] ?? [],
    };
  });
  const uncoveredPlates = plates.filter(plate => !plate.coveredByNativeView);
  // Full-frame views on >=800 px photos hide subtle low-frequency grey ghosts on flat metal panels; require a paired 2x zoomed crop even when fullIsNative is true.
  const flatPanels: EvaluatedOverlayPlateEntry[] = Math.max(width, height) >= FLAT_PANEL_ZOOM_MIN_FRAME_DIM
    ? (overlayPlateReview?.flatPanelRects ?? []).map(bbox => {
      const coveredByNativeView = native.zoomed2xRects.some(rect => cropCoversFlatPanel(rect, bbox, width, height))
        || native.croppedRects.some(rect => is2xZoomedCropRect(rect, width, height) && cropCoversFlatPanel(rect, bbox, width, height));
      const coveringNativeViewPairs = coveringNativeQualityViewPairs(quality, bbox);
      return {
        bbox,
        normalizedBbox: toNormalized(bbox),
        coveredByNativeView,
        coveringNativeViewPairs,
        recommendedViewIds: coveringNativeViewPairs[0] ?? [],
      };
    })
    : [];
  const uncoveredFlatPanels = flatPanels.filter(panel => !panel.coveredByNativeView);
  const missingAnyNativeView = plates.length === 0 && flatPanels.length === 0 && !native.fullIsNative && native.rects.length === 0;
  return { width, height, fullIsNative: native.fullIsNative, plates, uncoveredPlates, flatPanels, uncoveredFlatPanels, missingAnyNativeView, overlayPlateReview };
}

function formatPlateRects(plates: readonly EvaluatedOverlayPlateEntry[]): string {
  return plates.map(({ bbox }) => `[x=${bbox.x}, y=${bbox.y}, w=${bbox.width}, h=${bbox.height}]`).join(', ');
}

export type GeneralImageFineDetailCategory = 'overlay-text' | 'glass' | 'edges';

export interface GeneralImageFineDetailInspectionState {
  readonly category: GeneralImageFineDetailCategory;
  readonly fullIsNative: boolean;
  readonly pairedNativeCropCount: number;
  readonly missingNativeView: boolean;
}

const FINE_DETAIL_GLASS_RE = /\b(?:glass|panes?|windows?|reflections?|behind\s+glass|see[- ]through)\b/i;
const FINE_DETAIL_EDGE_RE = /\b(?:matte[- ]edge|halos?|fring(?:e|es|ed|ing)|cut[- ]?outs?|seams?|hair|stair[- ]?step(?:s|ped|ping)?|jagged|aliased|sharp(?:en|ness)|defringe|edges?)\b/i;

/**
 * Classifies whether a critic review belongs to a fine-detail task (overlay text, glass, or edges)
 * that must verify at least one 100% (or 200%) native source/candidate view before accepting on a
 * downsampled photo.
 */
export function evaluateGeneralImageFineDetailInspection(
  request: GeneralImageModelRequest,
  overlayInspection: OverlayTextPlateInspectionState | null = null,
): GeneralImageFineDetailInspectionState | null {
  if (request.role !== 'critic' || !request.shareEvidence) return null;
  if (evaluateGeneralImageGeometryReview(request)?.gridChanged) return null;
  let category: GeneralImageFineDetailCategory | null = null;
  if (overlayInspection !== null) {
    category = 'overlay-text';
  } else {
    const intent = classifyGeneralImageTaskIntent(request.goal, request.userDirections);
    if (intent === 'erase-reconstruct') category = 'overlay-text';
    else if (intent === 'composite-realism') category = 'glass';
    else if (intent === 'composite-grounding' || intent === 'recolor' || intent === 'upscale-detail') category = 'edges';
    else {
      const combined = [request.goal, ...request.userDirections, ...request.requirements.map(r => r.text), request.feedback].join('\n');
      if (FINE_DETAIL_GLASS_RE.test(combined)) category = 'glass';
      else if (FINE_DETAIL_EDGE_RE.test(combined)) category = 'edges';
    }
  }
  if (category === null) return null;
  const native = nativePairedPreviewRects(request);
  const hasFullPreview = request.previews.some(preview => !preview.crop && (preview.role === 'source' || preview.role === 'candidate'));
  return Object.freeze({
    category,
    fullIsNative: native.fullIsNative,
    pairedNativeCropCount: native.croppedRects.length,
    missingNativeView: hasFullPreview && !native.fullIsNative && native.croppedRects.length === 0,
  });
}

// ── 4. Intent-Specific Guidance and Repairs ──────────────────────────────────
function glassRelightMode(request: GeneralImageModelRequest, intent: string): 'contents' | 'through-glass' {
  const glassProtected = /\b(?:keep|leave|preserve|retain|do not (?:alter|change|touch)|don['’]t (?:alter|change|touch))\b[^.!?;\n]{0,35}\b(?:glass|reflections?)\b/i;
  const reflectionForbidden = /\b(?:do not|don['’]t|never|without|avoid|no)\s+(?:(?:add|create|introduce)(?:ing)?\s+)?(?:\w+\s+){0,2}(?:reflections?|sheen)\b/i;
  const keepGlass = [intent, ...request.userDirections].some(text => preservesGlassAppearance(text) || glassProtected.test(text) || reflectionForbidden.test(text))
    || (hasVisibleGlassReference(request) && !generalImageGlassEffectRequested(intent));
  return keepGlass ? 'contents' : 'through-glass';
}

function criticIntentGuidance(request: GeneralImageModelRequest, quality: GeneralImageQualityReviewContext | null, overlayPlateReview: VerifiedOverlayPlateReview | null): string {
  if (request.role !== 'critic') return '';
  const intent = classifyGeneralImageTaskIntent(request.goal, request.userDirections);
  const threshold = GENERAL_IMAGE_MINIMUM_VISIBLE_CHANGE[intent];
  const geometry = evaluateGeneralImageGeometryReview(request);
  const change = evaluateGeneralImageMinimumVisibleChange(request);
  if (geometry?.skipsPixelDeltaFloor) {
    const dimsNote = geometry.sourceWidth !== null && geometry.sourceHeight !== null && geometry.outputWidth !== null && geometry.outputHeight !== null
      ? ` Verified dimensions: source ${geometry.sourceWidth} × ${geometry.sourceHeight} px → output ${geometry.outputWidth} × ${geometry.outputHeight} px.`
      : '';
    const gridNote = geometry.gridChanged || geometry.geometricTransform
      ? ' BEFORE and AFTER use different coordinates or canvas dimensions; compare matching visual features, proportions, and detail rather than pixel-aligned deltas.'
      : '';
    const checksNote = geometry.measuredChecks.length > 0
      ? ` Host measured checks passed: ${geometry.measuredChecks.join(', ')}.`
      : '';
    const sizeMismatchNote = geometry.requestedSizeMatch === false && geometry.requestedSize !== null && geometry.outputWidth !== null && geometry.outputHeight !== null
      ? ` Output dimensions are ${geometry.outputWidth} × ${geometry.outputHeight} px, which does not match the requested ${geometry.requestedSize.width} × ${geometry.requestedSize.height} px. You MUST NOT return accept; return revise naming the dimension mismatch.`
      : '';
    const backdropNote = geometry.backdropReplaced
      ? ' Verify the new backdrop matches the requested colour or transparency cleanly with no leftover old-background halos or trapped remnants inside openings or lettering.'
      : '';
    return ` Intent: framing, geometry, or cross-grid layout.${dimsNote}${gridNote}${checksNote}${sizeMismatchNote} Do NOT apply a same-grid pixel-change delta floor to this framing/geometry edit; judge it by geometrySummary and the visual previews: (1) exact requested output dimensions and aspect ratio, (2) centered placement with balanced margins/padding and no unintended blank corners or clipped product parts, (3) faithful product proportions, finish, and detail, and preservation of unrequested elements (such as existing logos or markings when removal was not asked for).${backdropNote} If the framing, margins, dimensions, backdrop, or product detail are visibly wrong, return verdict revise naming the specific defect; if they cleanly satisfy the request, return verdict accept with empty issues.`;
  }
  const source = request.assets.find(asset => asset.role === 'source');
  const fullIsNative = source !== undefined && request.previews.some(preview => preview.role === 'source' && !preview.crop && preview.width === source.width && preview.height === source.height);
  const pairedCrops = countPairedNativeCrops(request.previews);
  const overlayInspection = evaluateOverlayTextPlateInspection(request, quality, overlayPlateReview);
  const fineDetail = evaluateGeneralImageFineDetailInspection(request, overlayInspection);
  const missingCropNote = !fullIsNative && pairedCrops === 0 && request.shareEvidence && request.remainingInspections > 0
    ? ` No 100% native source/candidate target crop pair is attached yet on this downsampled image: inspect a 100% target crop before accepting.${fineDetail && overlayInspection === null ? ` Fine-detail 100% inspection gate (${fineDetail.category}): you are viewing a compact side-by-side overview first. If the candidate clearly fails the goal on the overview, return verdict revise immediately without inspecting. Before returning verdict accept on this downsampled photo, you MUST request at least one 100% (zoom 1) or 200% (zoom 2) inspect view covering the target area (requesting one candidate or source box returns both source and candidate at that box).` : ''}`
    : '';
  const overlayBaseNote = overlayInspection === null
    ? ''
    : overlayInspection.uncoveredPlates.length > 0
      ? ` Overlay-text inspection gate: you MUST NOT return accept until at least one 100% native view covers every recovered plate/label area. Uncovered plate/label areas (source pixels): ${formatPlateRects(overlayInspection.uncoveredPlates)}. Request an inspect view covering these areas before accepting.`
      : overlayInspection.missingAnyNativeView
        ? ' Overlay-text inspection gate: no 100% native source/candidate crop pair is attached yet on this downsampled photo. You MUST inspect at least one 100% view of the erased text and overlapped plate/label area before returning accept.'
        : overlayInspection.plates.length > 0
          ? ` Overlay-text plate verification: compare every recovered plate/label area at 100% native resolution (${formatPlateRects(overlayInspection.plates)}) and include one localized finding in sourceComparison.localizedEvidence.findings overlapping each listed area citing a covering 100% native source/candidate view pair (disposition nonissue when crisp and legible, or defect if blurred, garbled, or tinted). Accepting without verifying every listed plate/label area at 100% is not permitted.`
          : '';
  const flatPanelZoomNote = overlayInspection && overlayInspection.uncoveredFlatPanels.length > 0
    ? ` Flat-panel 2× zoom gate: full-frame or wide 512 px views hide subtle grey tonal variation on cleaned flat panels. You MUST NOT return accept until a paired 2× zoom crop (<= ${Math.floor(overlayInspection.width / 2)}×${Math.floor(overlayInspection.height / 2)} px) covers every cleaned flat panel (source pixels): ${formatPlateRects(overlayInspection.uncoveredFlatPanels)}. Request an inspect view covering these flat panels before accepting.`
    : '';
  const overlayDetailNote = overlayInspection === null ? ''
    : ' For overlay removal, group nearby targets into paired close-ups. Inspect at 200% where a stroke crosses smooth side panels, a door seam or rail junction, or small original print. On the current candidate, look for diagonal scratches or grey smudges on the panel, steps or spurs through straight seams, and colored flecks, doubled strokes, or softened micro-text on original labels. Compare the same locations on the source to distinguish real construction and print from residue. If multiple defects matter, report their separate tight boxes in the same review so a repair can address them together. Recheck nearby lettering after any repair that touched it.';
  const overlayPlateNote = `${overlayBaseNote}${flatPanelZoomNote}${overlayDetailNote}`;
  const barelyChangedNote = change?.belowMinimum
    ? ` Measured target change is below the minimum for ${threshold.label} (barely changed: ${change.reason ?? `mean target change ${change.targetMeanAbsoluteDelta.toFixed(2)}/255`}). You MUST NOT return accept; return revise naming the measured change.`
    : '';
  const floorNote = geometry?.backdropReplaced && change === null
    ? ''
    : ` Minimum visible change floor for ${threshold.label}: mean target delta >= ${threshold.minTargetMeanAbsoluteDelta.toFixed(1)}/255 and >= ${(threshold.minTargetChangedFraction * 100).toFixed(0)}% of target pixels changed${threshold.minWholeMeanAbsoluteDelta > 0 ? ` (and whole-image mean delta >= ${threshold.minWholeMeanAbsoluteDelta.toFixed(1)}/255)` : ''}; below this is barely changed and cannot be accepted.`;

  switch (intent) {
    case 'composite-realism': {
      const activeIntent = activeIntentText(request.goal, request.userDirections);
      if (!isGeneralImageGlassContentsIntent(activeIntent)) {
        return ` Intent: composite realism.${floorNote}${missingCropNote}${overlayPlateNote}${barelyChangedNote} Compare lighting, edges, contact, and protected details at 100%.`;
      }
      const mode = glassRelightMode(request, activeIntent);
      const glassCheck = mode === 'contents'
        ? ' Preserve the existing glass appearance. Added haze, frost, sheen, or reflections are defects. Check for repeated streaks and per-pane diagonal stripes.'
        : generalImageGlassEffectRequested(activeIntent)
          ? ' Judge any explicitly requested glass effect for plausibility and treat unrequested haze or streaks as defects.'
          : ' The local relight can add one faint continuous reflection that varies smoothly across adjacent panes. Flag per-pane diagonal stripes. Check alignment through adjacent panes and clear detail beneath it. Flag added haze, frost, repeated stripes, and reflections that follow item silhouettes.';
      const report = request.batchReview
        ? 'Record the evidence in each candidate’s findings'
        : 'Report per crop in sourceComparison.requirements[].candidateObservation';
      const referenceCheck = hasVisibleGlassReference(request)
        ? ' Use the attached reference to check the recess colour and broad light falloff in each pane. Expect the source items and hardware to retain their identities and positions. Compare the tone of the empty parts of the recess, and check that the contents still have natural material contrast and shelf contact.'
        : '';
      return ` Intent: composite and glass realism.${floorNote}${missingCropNote}${overlayPlateNote}${barelyChangedNote} Compare every attached 100% source and candidate pane crop side by side. ${report} and judge whether (1) items are lit by the cubby, with dim ambient colour, top-down falloff and readable material, (2) item edges blend into the back without hard cut-out outlines, bright rims or smeared texture, (3) items sit on the shelf, with contact shadow at their bases and soft occlusion on the back wall, and (4) frames, hardware, labels, people and the room remain exact. Account for every intended pane, including lower and edge panes.${referenceCheck}${glassCheck} When Glass streak repetition reports repeated or uniform-haze, inspect the cited panes at 100%. Return verdict revise when an intended pane still looks pasted in or when an added veil, streak, edge smudge or frame spill is visible. Cite the failing pane, location, and defect.`;
    }
    case 'composite-grounding':
      return ` Intent: composite room grounding.${floorNote}${missingCropNote}${overlayPlateNote}${barelyChangedNote} Compare every attached 100% source and candidate target crop side by side alongside targetChangeSummary and answer these concrete questions per crop in sourceComparison.requirements[].candidateObservation rather than giving a general impression: (1) Does the object cast a contact shadow onto the floor matching the light direction — darkest right where the base meets the floor and fading smoothly across the floor texture — or is the shadow missing, barely visible, detached, or a hard black band/outline covering the object's own lower metal? (2) Does the subject's exterior lighting, contrast, and colour temperature visibly match the room compared side by side against the 100% source crop, or is it virtually unchanged / still flat and mismatched? (3) Do the outer edges sit naturally in the scene without harsh pasted-on cutout edges or obscured surface/interior detail? Verify that visible contents inside the glass panes match the source. Check the Composite inspection crops when present: trace the base from end to end for gaps and sudden steps, compare any darker patch with the same source material beside it, and follow nearby people's silhouettes including hems and shoes for pale floor rims. If the contact shadow is missing, barely changed, detached, or a hard black band, the subject lighting shows no clear shift from source, or a crop confirms a panel blotch or pale person rim, you MUST return verdict revise and cite the affected location in issues.`;
    case 'erase-reconstruct':
      if (requestContract(request.goal, request.userDirections).families.includes('surface-text')) {
        return ' Intent: remove lettering from a product surface. Compare matched native crops on every requested surface. Check each requested number, character or word for residue. Check the paint or texture beneath it, and verify the nearby seams, plate borders, locks and other markings against the source. At native size, return revise if any of the requested glyphs remain, if the surrounding structure has moved, or if the fill has a bright or dark patch.';
      }
      return ` Intent: erase and reconstruct.${floorNote}${missingCropNote}${overlayPlateNote}${barelyChangedNote} Compare every attached 100% source and candidate target crop side by side alongside targetChangeSummary at the exact coordinates where the removed mark sat: (1) Check for ghost outlines at 100% — faint desaturated grey/pink letter traces, embossed edges, leftover red flecks, drop-shadow remnants, or broken border specks on the surface or background. (2) Verify the erased area shows continuous underlying surface texture (uninterrupted painted metal, brushed doors, seams, or spotless uniform background) with no grey patch border; when Flat-panel uniformity reports status=uneven (elevated inside variance or luminance shift versus the surrounding smooth panel), inspect that flat panel closely at 100% for faint grey drop-shadow blotches or tonal patching. (3) Confirm legitimate original signage, plates, numbers, and locks remain sharp and legible with no garbled AI lettering. If ANY 100% crop shows ghost outlines, residual flecks, broken border specks, uneven grey shadow blotches on a flat panel, or garbled original signage, return verdict revise naming the exact location in issues; if the 100% crops show clean complete removal with zero ghost outlines or surrounding damage, return verdict accept with empty issues.`;
    case 'recolor':
      return ` Intent: product recolour.${floorNote}${missingCropNote}${overlayPlateNote}${barelyChangedNote} Compare every attached 100% source and candidate target crop side by side alongside targetChangeSummary: (1) Check outer uprights, corners, feet, legs, and panel seams at 100% for missed original-colour strips, patchy edges, or bright halo seams. (2) Check unpainted metallic handles, pulls, locks, and number plates at 100% to verify they kept their original metallic finish without colour bleed. (3) Check vents/louvers and surrounding background for stray tinting. Any missed edge strip, tinted metallic hardware, or background colour bleed requires verdict revise.`;
    case 'upscale-detail':
      return ` Intent: upscale and sharpen detail.${floorNote}${missingCropNote}${overlayPlateNote}${barelyChangedNote} Compare every attached 100% source and candidate crop side by side alongside targetChangeSummary: reject imperceptible edits (barely changed), invented hardware, warped proportions, or garbled original markings.`;
    case 'general':
      if (geometry?.backdropReplaced && change === null) {
        return ` Intent: backdrop replacement.${missingCropNote}${overlayPlateNote} Compare the overview and attached 100% source/candidate crops: verify the new backdrop matches the requested colour or transparency cleanly, check subject edges and lettering/openings for trapped old-background remnants or halos, and confirm the subject stays intact. If remnants, halos, or subject damage remain, return verdict revise naming the location; if clean, return verdict accept with empty issues.`;
      }
      return ` Intent: general image edit.${floorNote}${missingCropNote}${overlayPlateNote}${barelyChangedNote} Compare every attached 100% source and candidate target crop side by side alongside targetChangeSummary before accepting.`;
  }
}

export interface UpscaleSizeMismatch {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly requestedWidth: number | null;
  readonly requestedHeight: number | null;
}

/** Returns the exact plain-language explanation when the person asks for a larger photo than the source pixels allow. */
export function formatUpscaleHonestyMessage(width: number, height: number): string {
  return `This photo is ${width} × ${height}; I can't add real detail. Find a larger original, or I can enlarge it on this device without inventing detail.`;
}

/**
 * Detects when an upscale/resize request asks for dimensions larger than the source photo while the engine
 * can only map pixels back to source size. Explicit target dimensions within source size return null.
 */
export function upscaleExceedsSourceDimensions(request: GeneralImageModelRequest): UpscaleSizeMismatch | null {
  const text = activeIntentText(request.goal, request.userDirections);
  if (classifyIntentText(text) !== 'upscale-detail') return null;
  const source = request.assets.find(asset => asset.role === 'source');
  if (!source || source.width < 1 || source.height < 1) return null;
  const dims = UPSCALE_DIMENSIONS_RE.exec(text);
  if (dims) {
    const requestedWidth = Number.parseInt(dims[1]!, 10);
    const requestedHeight = Number.parseInt(dims[2]!, 10);
    if (!Number.isSafeInteger(requestedWidth) || !Number.isSafeInteger(requestedHeight)) return null;
    return requestedWidth > source.width || requestedHeight > source.height
      ? { sourceWidth: source.width, sourceHeight: source.height, requestedWidth, requestedHeight }
      : null;
  }
  return { sourceWidth: source.width, sourceHeight: source.height, requestedWidth: null, requestedHeight: null };
}

/** Feedback terms indicating perimeter flecks, missed edges, or white-hole bleed that belong to on-device mask/recolor repair. */
const RECOLOR_PERIMETER_FLECK_RE = /\b(fleck|flecks|fringe|fringes|halo|halos|rim|rims|perimeter|edge\s+strip|edge\s+strips|thin\s+strip|thin\s+strips|patchy\s+(?:gray|grey|tan|beige|white|brown|edges?)|irregular\s+patches?|missed\s+(?:edge|rim|frame|rail|upright|stile|leg|foot|corner)|top\s+rail|outer\s+upright|outer\s+left|outer\s+right|outer\s+edge|stile|recessed\s+foot|support\s+edge|toe|toes|vent|vents|perforation|perforations|white\s+hole|white\s+holes|background\s+bleed|outerEdgeSourceHuePixels|outerEdgeFlecks)\b/i;
/** Feedback terms indicating a delivery-gate failure or material/finish synthesis problem where a paid image-edit remains justified. */
const RECOLOR_NEEDS_IMAGE_EDIT_RE = /\b(product-hue|identity\s+check|delivery\s+gate|gate\s+failed|multi-?colou?r|multi-?hue|pattern|material\s+(?:change|synthesis)|fabric\s+weave|finish\s+(?:change|synthesis)|relight|reflection|geometry\s+(?:warped|damaged|lost)|cushion\s+shaping)\b/i;

/**
 * True when a recolour repair turn with the Python toolkit and remaining local experiments only cites
 * perimeter flecks, missed edge strips, or white-hole bleed — repairs that stay on device via mask
 * refinement/dilation and recolor_to_target instead of spending a paid image-edit.
 */
export function isRecolorPerimeterFleckRepair(
  request: GeneralImageModelRequest,
  pythonTools: GeneralImageQualifiedPythonTools | null = getGeneralImagePythonToolContext(request),
): boolean {
  if (request.role !== 'planner' || request.remainingExperiments === 0) return false;
  if (pythonTools?.toolkitRevision !== GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION) return false;
  if (classifyGeneralImageTaskIntent(request.goal, request.userDirections) !== 'recolor') return false;
  if (request.routing.route !== 'repair' && request.step <= 1) return false;
  const feedback = request.feedback.trim();
  if (!feedback) return false;
  return RECOLOR_PERIMETER_FLECK_RE.test(feedback) && !RECOLOR_NEEDS_IMAGE_EDIT_RE.test(feedback);
}

/** Goal terms identifying corner-badge / logo / sticker removals on plain studio backdrops. */
const CORNER_BADGE_GOAL_RE = /\b(?:badge|logo|seal|sticker|stamp|emblem|brand\s+mark|corner\s+(?:mark|label|caption)|tagline)\b/i;
/** Feedback terms indicating 1-2 faint JPEG flecks, specks, or border remnants left on a plain/white backdrop after an on-device badge fill. */
const CORNER_BADGE_FLECK_RE = /\b(?:fleck|flecks|speck|specks|speckle|speckles|dot|dots|spot|spots|smudge|trace|traces|remnant|remnants|faint\s+(?:gray|grey|diagonal|edge|border|trail|line|mark|print|pixel|remnant)|small\s+print|tagline|border\s+line|off-?white|jpeg|white\s+(?:background|backdrop)|lower-?(?:right|left)\s+(?:edge|corner)|upper-?(?:right|left)\s+(?:edge|corner)|mask\s+(?:edge|border|perimeter))\b/i;
/** Feedback terms indicating product damage, delivery-gate failure, or textured surface synthesis where a paid image-edit remains justified. */
const CORNER_BADGE_NEEDS_IMAGE_EDIT_RE = /\b(?:delivery\s+gate|gate\s+failed|product-hue|product\s+(?:was\s+)?(?:damaged|altered|clipped|cropped|cut|erased|missing|warped)|bit\s+into\s+the\s+(?:locker|product|cabinet|base|plinth)|textured\s+(?:wall|wood|fabric|floor|background|surface)|complex\s+background|reconstruct\s+the\s+(?:locker|product|door|plinth|base|wood|metal))\b/i;

/**
 * True when a corner-badge removal repair turn with remaining local experiments only cites faint
 * specks/flecks on the white or plain backdrop — repairs that stay on device by growing the free
 * white fill by 4-6 px away from the product instead of spending a paid image-edit.
 */
export function isCornerBadgeFleckRepair(request: GeneralImageModelRequest): boolean {
  if (request.role !== 'planner' || request.remainingExperiments === 0) return false;
  const text = activeIntentText(request.goal, request.userDirections);
  if (classifyIntentText(text) !== 'erase-reconstruct' || !CORNER_BADGE_GOAL_RE.test(text)) return false;
  if (request.routing.route !== 'repair' && request.step <= 1) return false;
  const feedback = request.feedback.trim();
  if (!feedback) return false;
  return CORNER_BADGE_FLECK_RE.test(feedback) && !CORNER_BADGE_NEEDS_IMAGE_EDIT_RE.test(feedback);
}

function overlayLocalFirst(request: GeneralImageModelRequest, pythonTools: GeneralImageQualifiedPythonTools | null): boolean {
  return request.role === 'planner'
    && pythonTools?.toolkitRevision === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION
    && request.remainingExperiments > 0
    && isOverlayTextRemovalTask([request.goal, ...request.userDirections])
    && (!request.imageServicesAllowed || imageServicePrefersLocalOverlay(request.imageService));
}

const LOCAL_OVERLAY_RECOVERY_GUIDANCE = [
  ' Try the on-device route first: call unmix_overlay_text(src, mask, mode="auto").',
  ' If measurements report sourceDetailRecovered == 1, return those pixels for native-scale review. Check the original lettering, locks, and seams before doing any further work. Refine only specific reviewed defects.',
  ' Otherwise, use refine_overlay_residue(unmixed["pixels"], src, mask, edit_mask=mask) in the same experiment for shadows and outlines. Return the refined pixels for the first review so the intermediate with visible ghosts never spends its own review turn. Restore plates later only from a specific review finding.',
].join('');
const LOCAL_FIRST_OVERLAY_GUIDANCE = [
  ' Preserve doors, locks and original labels with the local overlay helpers. Locate the text strokes with a standalone text region or a region-only chain (edit: null).',
  LOCAL_OVERLAY_RECOVERY_GUIDANCE,
  ' Review that draft at native scale, especially where strokes cross seams and plates. Keep recovered detail when a shadow is present. If recovery is uncertain, leave those pixels for a focused refinement.',
  ' Only if the reviewed draft leaves visible lettering, use an authorized REPAIR image edit on those remaining strokes. The worker intersects that finding with source-derived strokes and shadow and composites onto the reviewed draft.',
].join('');
const PAID_FIRST_OVERLAY_GUIDANCE = ' Run the bounded image-edit FIRST on the grown text mask when an approved image service is available. The worker narrows it to the strokes and measured shadow. Then restore the original plate lettering on device with unmix_overlay_text(src, mask, mode="plates", base_rgba=images["REPAIR"], clean_white_backdrop=True) when the original plate is recoverable. For this route, running mode="auto" before an image edit is reserved for a purely translucent overlay without drop shadow (hasDropShadow == 0 / unmixFirstAllowed == 1, with no companion within 16 px).';
const LOCAL_INPAINT_GUIDANCE = ' For a small opaque mark over texture, use inpaint_local_region on the verified removal mask before a paid edit. Recover source detail from translucent overlays with the existing unmix helper first, and keep clean-sample fill for flat backdrops. Use a region-only chain when you need to check support before reconstructing. Compare the draft with the original near the mask at native scale. If context is insufficient or the draft distorts structure, use a different eligible operation.';

function localInpaintPlanning(request: GeneralImageModelRequest, pythonTools: GeneralImageQualifiedPythonTools | null): boolean {
  return request.role === 'planner' && pythonTools?.toolkitRevision === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION
    && pythonTools.inpaintRegion !== undefined && request.remainingExperiments > 0
    && classifyGeneralImageTaskIntent(request.goal, request.userDirections) === 'erase-reconstruct';
}

function plannerIntentGuidance(request: GeneralImageModelRequest, pythonTools: GeneralImageQualifiedPythonTools | null, multiPlan: MultiPlanPlanning | null): string {
  if (request.role !== 'planner') return '';
  const intent = classifyGeneralImageTaskIntent(request.goal, request.userDirections);
  const hasToolkit = pythonTools?.toolkitRevision === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION && request.remainingExperiments !== 0;
  const localInpaint = localInpaintPlanning(request, pythonTools);
  const badgeFleckLocalOnlyNote = isCornerBadgeFleckRepair(request)
    ? ' Open review findings on this corner-badge removal are faint specks or flecks on the plain/white backdrop: keep this repair strictly on device (do not call image-edit) by growing the free white backdrop fill by 4–6 px away from the product (excluding nearby product pixels) and refilling from the clean surrounding white.'
    : '';
  switch (intent) {
    case 'erase-reconstruct': {
      if (requestContract(request.goal, request.userDirections).families.includes('surface-text')) {
        const overprint = hasToolkit
          ? ` If the source shows a translucent overprint crossing the requested surface, recover the underlying seams and paint before removing the product's own glyphs. Apply the following recovery steps only to the verified overprint strokes on the requested surface.${LOCAL_OVERLAY_RECOVERY_GUIDANCE} Use the reviewed recovery as the base for removing any remaining glyphs on that surface.`
          : '';
        return ` Intent: remove lettering from a product surface. Inspect every target at native size to locate its printed or embossed glyphs, including numbers and original words on the requested surface. Admit a tight editable region around those glyphs and their antialiasing. Keep the door seams, locks and plate borders in place and preserve markings on other surfaces.${overprint} Reconstruct each requested glyph area from clean samples of the same surface or plate on device when the texture is simple.${localInpaint ? LOCAL_INPAINT_GUIDANCE : ' For complex texture, use a bounded image edit only if already authorized.'} Inspect the cleared lettering and each adjacent structural edge before finishing.`;
      }
      const badgeGuidance = ` Intent: erase and reconstruct. For a corner badge, logo, seal, sticker or caption on a near-uniform backdrop, start with an on-device fill sampled from the clean surroundings. Protect the product and grow small fleck repairs 4–6 px away from it. Use image-edit only if the on-device result fails the gate or requires textured reconstruction.${badgeFleckLocalOnlyNote}`;
      if (!isOverlayTextRemovalTask([request.goal, ...request.userDirections])) return badgeGuidance + (localInpaint ? LOCAL_INPAINT_GUIDANCE : '');
      const strokeGuidance = ` In the edit prompt, describe the content plainly and accurately, for example "the red promotional text 'CUSTOM' printed over this product photo". Keep the product's own surface and lettering intact, including original seams, doors and hardware. Describe the unmarked surface that replaces the overlay. If the service refuses on safety or policy grounds, prefer on-device work (unmix_overlay_text and plate restore when available) over rephrasing and resending. Text masks must cover anti-aliasing and drop shadows. General working regions can be dilated by 8 px or more at 1000 px. Use the tighter stroke footprint supplied for local-first experiments and for the image service. Use supplied grown regions directly and do not double-dilate.`;
      if (!hasToolkit) return badgeGuidance + strokeGuidance;
      const route = localInpaint ? LOCAL_INPAINT_GUIDANCE
        : overlayLocalFirst(request, pythonTools) ? LOCAL_FIRST_OVERLAY_GUIDANCE : PAID_FIRST_OVERLAY_GUIDANCE;
      const afterEdit = ' After a successful image-edit, NEVER call unmix_overlay_text with mode="auto" or omit mode. Use mode="plates" with the edited result as base_rgba for verified plateRects. For traces, ghost outlines, edge ticks or mottling, use refine_overlay_residue(base_rgba, src, overlay_mask, edit_mask=..., boxes=...) with the reviewed result as the base, the original as the footprint, and the cited finding boxes for scope.';
      return badgeGuidance + route + strokeGuidance + afterEdit;
    }
    case 'composite-realism': {
      const activeIntent = activeIntentText(request.goal, request.userDirections);
      if (!isGeneralImageGlassContentsIntent(activeIntent)) return '';
      const glassImageEditGuidance = buildSeeThroughGlassImageEditPromptGuidance({
        hasApprovedReference: hasAttachedReferenceForImageEdit(request),
        glassEffectRequested: generalImageGlassEffectRequested(activeIntent),
      });
      const referenceFit = hasVisibleGlassReference(request)
        ? ' Use the attached image in the first local experiment: choose a representative dim, empty pane visible in the reference preview. Pass reference_rgba=images[<the attached reference asset ID>] and reference_pane=(x, y, width, height), as fractions of the full reference width and height. Select a rectangle fully inside the aperture, covering most of its interior without frames, objects, keypads or logos. The helper fits its broad light falloff and ambient colour to the verified source panes independently. If there is no suitable patch, use the same treatment without a reference fit.'
        : '';
      const mode = glassRelightMode(request, activeIntent);
      const reflection = mode === 'through-glass'
        ? ' It applies one faint reflection field across the entire pane bank. Keep that field continuous when refining the mask.'
        : ' It preserves the existing glass appearance.';
      const emptyPanes = ' Check the source first and keep empty panes empty. Preserve any contents that are visible and leave unidentifiable details as they appear in the source.';
      const emptyPaneReflection = mode === 'through-glass' && generalImageGlassEffectRequested(activeIntent)
        ? ' If the pane bank is empty, keep its existing cavity lighting and add only the shared reflection. Use depth_strength=0, contact_strength=0, glass_attenuation=0 and reflection_strength=0.40 for a readable sheen on dark empty panes.' : '';
      const local = hasToolkit
        ? ` Run glass_recess FIRST on device. Segment the full bank of window interiors as separate pane components in one union. Verify the overlay at native resolution. Refine cropped items and subtract any steel, keypad, nameplate or person still in the mask within original permission. Keep the frame, keypad, nameplate and people outside the mask. Set targetRegionId to the verified pane union so images["mask"] is the effective pane support. Call glass_recess(src, images["mask"][..., 3], mode="${mode}", light_dir="top", reflection_strength=${mode === 'contents' ? '0' : '0.20'}) once on the union. Use that mode explicitly in every local branch. It relights the items, softens their hard edges and places contact shadows where their bases reach each shelf.${reflection}${emptyPaneReflection}${referenceFit} If the first attempt fails, make a second distinct on-device attempt from the original with the reviewed mask, edge or lighting correction.`
        : ' If the qualified local helper is unavailable, use another admitted on-device experiment or finish with the limitation stated.';
      return ` Intent: composite and glass realism. Relight and soften the edges of the items seen through the glass.${emptyPanes}${local} Use the paid image service only after two on-device attempts fail, and only when already authorized. Instructions for that paid fallback follow. ${glassImageEditGuidance}`;
    }
    case 'composite-grounding':
      if (hasToolkit && multiPlan) return COMPOSITE_MULTI_PLAN_GUIDANCE + GROUNDING_PANE_PROTECTION;
      return hasToolkit
        ? ' Intent: composite room grounding. Try the deterministic on-device Python helpers first: segment the subject, continuous visible floor (including floor markings) and any nearby people to preserve. Combine harmonize_subject_to_scene on the subject with the floor in scene_mask and the protected people in protect_mask, then add_contact_shadow using the harmonized pixels, lit["subjectMask"] as subject_mask, lit["subjectMatte"] as subject_matte, the floor as ground_mask, the people as protect_mask and bridge_gap_px=12. This shares the source-derived antialiased base boundary and matches the adjoining floor tone. Name the subject and floor with maskRegionIds so the host does not clip the bridged seam to either SAM mask. Use the original task edit_mask when supplied, including only the permitted part of the bridge. For a whole-photo task without an original mask, pass edit_mask=None. The detected subject and floor are geometry guides: clipping to their union leaves the source plinth and the adjoining floor gap unedited. The helper fills small floor-mask dropouts by default. Include nearby people in protect_mask so holes over them stay out. Leave softness_px unset for a wide standing object. Use cast_strength=0 under diffuse light unless a room shadow establishes a cast direction for this base. Keep the shadow away from nearby people if a reliable person mask is unavailable. Clean a separately visible outer cut-out rim with defringe_subject_edges on the shaded pixels and the returned subjectMask in the same on-device experiment. Limit edit_mask to a narrow strip along the source-confirmed exterior within task permission. If the subject mask cuts through a window or hardware, resegment the exterior with foreground and background points before using it for defringe. Keep windows, hardware and other interior contours outside this strip, and use the floor and person masks together as attached_mask so the cleanup leaves the new contact and the people alone. Use maskRegionIds with targetRegionId null. Check the full floor seam and cleaned rim at native scale, then call the image service only if the deterministic pass fails the gate or leaves a visible issue the local helpers cannot fix. Do not split lighting match and contact shadow into separate from-source passes, never omit lighting match for a later pass, and never combine maskRegionIds with a non-null targetRegionId. When two candidates solved complementary regions (for example, one has the right subject lighting/colours and another — available as images["previous-candidate"] or images["REPAIR"] — produced a good floor contact shadow), do NOT discard the good region or hand-write a shadow loop: use maskRegionIds carrying the SAM subject and floor masks (targetRegionId null, on an ordinary experiment or input "repair-integration") and call pythonTools merge_candidate_regions(base, donor, floor_mask, source_rgba=src, mode="darken_ratio", protect_mask=subject_mask, edit_mask=approved_mask) or composite_floor_shadow(base, images["previous-candidate"], floor_mask, source_rgba=src, subject_mask=subject_mask, edit_mask=approved_mask) to transfer ONLY the desired region (such as the floor shadow strictly inside the floor-only approved area) while keeping subject colours, frames, people, and outside-mask bytes unchanged. If an image-edit is needed, authorize a continuous floor contact shadow across the full subject-to-floor seam from end to end (darkest right against the base and fading smoothly into the floor without stopping partway), room lighting integration, and a clean feathered blend along outer cabinet edges without halos; keep "do not change anything outside the area" brief.' + GROUNDING_PANE_PROTECTION
        : ' Intent: composite room grounding. Authorize a continuous floor contact shadow across the full subject-to-floor seam from end to end (darkest right against the base and fading smoothly into the floor without stopping partway), room colour-temperature/contrast matching, and a clean feathered blend along outer cabinet edges without halos; keep "do not change anything outside the area" brief.';
    case 'recolor':
      return hasToolkit
        ? ` Intent: product recolour. Try the deterministic on-device Python helper recolor_to_target first (it auto-protects neutral metallic/hardware regions such as silver handles, locks, and number plates via protect_hardware=True by default — pass protect_hardware=False only if the person explicitly asked to recolour hardware — and already excludes studio-white holes and applies background-guarded 4 px edge dilation; pass protect_mask for any additional non-metallic part to keep) before calling the image service. Keep perimeter-fleck, thin edge-strip, missed-rim, and white-hole repairs on device: if review cites residual source-colour strips, perimeter flecks, missed rail/upright/foot edges, or white-vent tinting after recolor_to_target, do NOT call image-edit — refine or extend the SAM mask (or raise grow_px up to 6 / pass protect_mask for hardware) and re-run recolor_to_target from source; call the image service only if the deterministic pass fails the gate or requires material/finish synthesis that pixel recolouring cannot express.${isRecolorPerimeterFleckRepair(request, pythonTools) ? ' Open review findings on this recolour are perimeter flecks, thin edge strips, or white-hole bleed: keep this repair strictly on device (do not call image-edit) by refining/extending the SAM region mask or raising grow_px (up to 6) and re-running recolor_to_target from source.' : ''} For any synthesis prompt, preserve object geometry, louver/perforation patterns, seams, and metal hardware; keep "do not change anything outside the area" brief.`
        : ' Intent: product recolour. Recolour only the painted surface while keeping metal handles, locks, number plates, seams, and perforation geometry crisp and untouched; keep "do not change anything outside the area" brief.';
    case 'upscale-detail': {
      const exceeds = upscaleExceedsSourceDimensions(request);
      if (exceeds) {
        const sentence = formatUpscaleHonestyMessage(exceeds.sourceWidth, exceeds.sourceHeight);
        return ` Intent: upscale and sharpen detail. Both local Python experiments and the image service map every output strictly back to the source size (${exceeds.sourceWidth} × ${exceeds.sourceHeight}); neither can enlarge the canvas or invent real optical detail. Do NOT call image-edit or spend a paid call, and do NOT run a source-sized sharpening workaround that hides the size limit. Reply immediately with finish (outcome "unsupported") or a single clarifying question offering on-device enlargement, using this exact sentence: "${sentence}" Explicitly preserve relevant internal landmarks and structure whenever sharpening at source size is requested.`;
      }
      return ' Intent: upscale and sharpen detail. Explicitly preserve relevant internal landmarks and structure: keep exact product proportions, colour, door/tier layout, louver/vent counts, recessed handles, locks, and legible original markings while sharpening edges and removing compression blockiness with zero invented hardware or garbled text. Keep "do not change anything outside the area" brief.';
    }
    case 'general':
      return ' For newly authored synthesis prompts, explicitly preserve relevant internal landmarks and structure unless the person asked to remove or replace them. Keep "do not change anything outside the area" brief; the device pixel lock enforces it.';
  }
}

/** Whole-photo composite realism prompts must inventory every pasted foreground element before editing, not fixate on one object. */
const COMPOSITE_REALISM_PLANNER_GUIDANCE = ' This request asks to make a composite look like one cohesive photograph. Before editing any single part, inventory every pasted element in the scene — every person, every object or fixture, their cut-out edges, their floor or contact shadows, and their colour or lighting mismatch — and plan per element instead of isolating one object while leaving people or other elements untouched. Use the qualified Python helpers first (harmonize_subject_to_scene per element with skin protection intact, defringe_subject_edges for true edge halos, and add_contact_shadow across all grounded subjects in one call) rather than writing repeated raw edge scripts that restart from scratch and discard prior progress. When image services are off, do not burn repair rounds tweaking a narrow strip on structural relighting, missing 3D geometry, or perspective reflections that cannot be solved locally: stop with a factual partial finish stating plainly what was improved locally and what requires an image-generation service.';
function compositeRealismPlanning(request: GeneralImageModelRequest, pythonTools: GeneralImageQualifiedPythonTools | null): boolean {
  if (request.role !== 'planner' || pythonTools?.toolkitRevision !== GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION || request.remainingExperiments === 0) return false;
  return classifyGeneralImageTaskIntent(request.goal, request.userDirections) === 'composite-grounding';
}
const CONTACT_SHADOW_PLANNER_GUIDANCE = ' The latest critique or an open contact or lighting finding cites a missing or weak contact or cast shadow, or a floating subject. First confirm that no visible matte remnant or white rim remains at that location; a remnant there is an edge defect, not a missing shadow. For a ground contact under a product or person, call add_contact_shadow on the current image with the subject mask in one experiment and return its pixels with r["measurements"]: it darkens scene pixels under the subject\'s lowest rows in linear light (tracking diagonal/sloped bases per column natively — never shift columns to level a base) and, with cast_strength > 0, adds a cast shadow away from light_dir_deg (read it from the scene\'s existing shadows); pass a SAM floor region as ground_mask with bridge_gap_px=12 so narrow SAM boundary gaps right under the base never detach the shadow while keeping the shadow on the ground. contactOffFrame = 1 means the base is cut by the frame and only a cast shadow applies. Pass the union of all product masks (or all person masks) as subject_mask in one call, not one call per unit: every connected part is grounded on its own base and the shadows never stack; componentsGrounded and componentsOffFrame report how many bases were grounded or cut by the frame. When a prior image-edit candidate (images["previous-candidate"]) already has a good floor contact shadow but drifted subject or frame colours, transfer ONLY its floor shadow onto an on-device lit base with composite_floor_shadow(base, images["previous-candidate"], floor_mask, source_rgba=src, subject_mask=subject_mask, edit_mask=approved_mask) restricted to the floor-only mask inside the approved area instead of discarding the shadow. A bounded image-edit remains preferred for complex shadows and relighting; for a ground contact run this helper first and use an image-edit for that shadow only after its reviewed candidate still fails.';
const LEGACY_CONTACT_SHADOW_PLANNER_GUIDANCE = ' The latest critique cites a missing or weak contact or cast shadow, or a floating subject. First confirm that no visible matte remnant or white rim remains at that location; a remnant there is an edge defect, not a missing shadow. For a simple ground contact, call add_contact_shadow on the current image with the subject mask in one experiment and return its pixels with r["measurements"]: it darkens scene pixels under the subject\'s lowest rows in linear light and, with cast_strength > 0, adds a cast shadow away from light_dir_deg (read it from the scene\'s existing shadows); pass a SAM floor region as ground_mask so the shadow stays on the ground. contactOffFrame = 1 means the base is cut by the frame and only a cast shadow applies. Pass the union of all product masks (or all person masks) as subject_mask in one call, not one call per unit: every connected part is grounded on its own base and the shadows never stack; componentsGrounded and componentsOffFrame report how many bases were grounded or cut by the frame. A bounded image-edit remains preferred for complex shadows and relighting; when image calls remain, a bounded image-edit is also fine for the shadow.';
/** Open contact or lighting review findings: the controller's priorOpenFindings records (critic-origin only; plan-inventory guesses stay in the tell-ledger feedback line, which names no 'contact shadow') and the 'box=[...] <category> origin=... defect' lines of repair feedback. */
const SUBJECT_HELPER_FINDING_CATEGORIES: ReadonlySet<string> = new Set(['contact', 'lighting']);
const SUBJECT_HELPER_FINDING_LINE_RE = /\bbox=\[[^\]]*\] (?:contact|lighting) origin=[a-z-]+ (?!nonissue\b)/;
/**
 * Evidence only: every s01-s08 goal and turn-1 requirement names lighting, color and contact shadows, so a goal trigger put both
 * paragraphs on 197 of 221 w32-w34 turns and steered product regrades. Turn 1 keeps the routing row; open findings add the steer.
 */
function subjectHelperPlanning(request: GeneralImageModelRequest, pythonTools: GeneralImageQualifiedPythonTools | null, feedback: RegExp): boolean {
  if (request.role !== 'planner' || pythonTools?.toolkitRevision !== GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION || request.remainingExperiments === 0) return false;
  if (feedback.test(request.feedback)) return true;
  return helperFirstContract() && (SUBJECT_HELPER_FINDING_LINE_RE.test(request.feedback) || priorOpenFindings(request).some(finding => SUBJECT_HELPER_FINDING_CATEGORIES.has(finding.category)));
}
const harmonizePlannerGuidance = () => helperFirstContract() ? HARMONIZE_PLANNER_GUIDANCE : LEGACY_HARMONIZE_PLANNER_GUIDANCE;
const contactShadowPlannerGuidance = () => helperFirstContract() ? CONTACT_SHADOW_PLANNER_GUIDANCE : LEGACY_CONTACT_SHADOW_PLANNER_GUIDANCE;
const OVERLAY_RESIDUE_FEEDBACK_RE = /\b(?:ghost(?:s|ed|ing)?|outlines?|traces?|mottl(?:ed|ing)|blotch(?:es|y)?|smudg(?:e|es|ed|ing)|remnants?|specks?|speckles?|scratches?|jagged|spurs?|edge\s+ticks?|faint\s+(?:letter|text|grey|gray|pink|red|rim|line))\b/i;
const OVERLAY_TEXT_REGION_GUIDANCE = ' For coloured promotional lettering crossing a product, use a text segment query with the colour and plain noun (for example, "red text"). This selects the grown colour-stroke mask. If a chain finds zero matches, try that query as a standalone region before using geometric points. Check all strokes and tiny holes where the overlay crosses original print. Use a complete already-grown mask directly.';
const OVERLAY_RESIDUE_PLANNER_GUIDANCE = ' Do NOT restart text removal from the source. For scratches, ghosts, seam ticks or mottling, call refine_overlay_residue once on images["REPAIR"] for repair-integration, or on images["previous-candidate"] if that is the reviewed candidate and REPAIR is unavailable. Use images[context["sourceAssetId"]] as the footprint map and pass the retained, full overlay region through maskRegionIds. Use the cited finding boxes as boxes=context["openFindingBoxes"], edit_mask=images["mask"][..., 3] > 0 intersected with finding_mask when present, and protect_mask=images["verified_clean_mask"][..., 3] > 0. Keep the original grid and return an observation if no supported pixels change. On a seam, keep sampling along the same door lip or rail and use separate tight boxes on each side of a junction. Derive panel and rail pixels from the reviewed candidate. Limit source-based recovery to a defective original plate: use mode="plates", the full overlay region for the fit, and only the admitted plate finding as edit_mask. Keep already-crisp print byte-identical.';
function overlayResiduePlanning(request: GeneralImageModelRequest, pythonTools: GeneralImageQualifiedPythonTools | null): boolean {
  if (request.role !== 'planner' || pythonTools?.toolkitRevision !== GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION || request.remainingExperiments === 0) return false;
  if (!isOverlayTextRemovalTask([request.goal, ...request.userDirections])) return false;
  if (request.routing.route !== 'repair' && request.step <= 1 && !request.localRepairInput && !request.repairInput) return false;
  const repairText = [
    request.feedback,
    request.localRepairInput?.summary ?? '',
    ...(request.localRepairInput?.issues ?? []),
    request.repairInput?.summary ?? '',
    ...(request.repairInput?.issues ?? []),
  ].join(' ');
  return OVERLAY_RESIDUE_FEEDBACK_RE.test(repairText);
}

const LOCALIZED_PYTHON_REPAIR_MAX_AREA = 0.45;
const GLOBAL_INTRODUCED_DEFECT_RE = /\b(?:uniform-haze|milky[- ]glass[- ]haze|status=repeated|status=uniform-haze|across\s+all\s+panes|bank-wide\s+(?:haze|band|bands|streaks?)|whole[- ](?:object|subject|bank)\s+(?:haze|veil|bands?))\b/i;
const LOCALIZED_DEFECT_BOX_RE = /\bbox=\[\s*([0-9]*\.?[0-9]+)\s*,\s*([0-9]*\.?[0-9]+)\s*,\s*([0-9]*\.?[0-9]+)\s*,\s*([0-9]*\.?[0-9]+)\s*\][^;\n]*?\bdefect\b/gi;

/**
 * Guides the planner toward crop-focused, reference-guided paid REPAIR on a lossless Python near-miss
 * when open defects are localized (area <= 45%) and not a global introduced defect across all panes.
 */
function localizedPythonRepairGuidance(
  request: GeneralImageModelRequest,
  repair: GeneralImageRepairInputPlanningContext | null,
  originalReferenceAvailable: boolean,
): string {
  if (request.role !== 'planner' || repair === null) return '';
  const combined = `${request.feedback}\n${repair.summary}\n${repair.issues.join('\n')}`;
  if (GLOBAL_INTRODUCED_DEFECT_RE.test(combined)) return '';
  let defectArea = 0;
  let defectCount = 0;
  for (const match of request.feedback.matchAll(LOCALIZED_DEFECT_BOX_RE)) {
    const w = Number(match[3]);
    const h = Number(match[4]);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      defectArea += w * h;
      defectCount += 1;
    }
  }
  if (defectCount > 0 && defectArea > LOCALIZED_PYTHON_REPAIR_MAX_AREA) return '';
  const referenceNote = originalReferenceAvailable
    ? ' (including reference: { source: "ORIGINAL" } to preserve untouched source detail)'
    : '';
  return ` When REPAIR is a lossless on-device candidate that already solved global tone or recolouring and only localized regions failed (such as a floor contact shadow or local rim), prefer a crop-focused image-edit on sourceAssetId REPAIR${referenceNote} — automatically scoped to the open finding boxes — over restarting image-edit from source across the whole object. Keep source as the image-edit base when REPAIR has a global introduced defect across the whole subject or window bank.`;
}

const LOCAL_REPAIR_PLANNER_GUIDANCE = ' localRepairInput offers a useful but unaccepted canonically reviewed REVISE proposal (from either an image-edit or an on-device Python attempt) for an ordinary Python experiment. Set input to repair-integration and targetRegionId to null (optionally passing maskRegionIds for read-only SAM helper masks from regions, arriving as images["<regionId>"], while write permission stays clamped to the inherited repair support or finding_mask) to combine images["REPAIR"] with its actual parent: images[context["sourceAssetId"]] for parentAssetId source, or images["REPAIR_PARENT"] otherwise. ORIGINAL remains immutable at context["sourceAssetId"]; no duplicate ORIGINAL array is supplied. These arrays are host-resolved inputs, not candidate selectors. When images["REPAIR"] is already mostly right, refine images["REPAIR"] as the base and use images[context["sourceAssetId"]] as the map within localRepairInput.findings boxes (when present) rather than starting over from source. Choose a suitable local integration when useful (such as merge_candidate_regions or a bounded helper call), without a fixed repair recipe. When localized open findings are present, Python also receives images["finding_mask"] and images["verified_clean_mask"] plus context["openFindingBoxes"] in working-image pixels; by default (repairScope "finding-boxes") pixels outside finding_mask stay bit-exact to REPAIR so localized fixes cannot damage clean areas. Set repairScope to "full-mask" only when leveling a flat panel genuinely requires full inherited mask support. Respect the inherited support in images["mask"] alpha. Preserve parent bytes outside inherited support, ORIGINAL outside task permission and ORIGINAL alpha. Do not invent masks, reuse ORIGINAL regions on changed pixels, or chain unreviewed intermediates. The composed final still requires fresh independent expert review and explicit Keep; the proposal feedback grants no acceptance or met status. This adds no image call or allowance.';

/** Open review findings (normalized boxes), added to the request by the controller; read defensively until every caller sends it. */
type PriorOpenFinding = { readonly bbox: GeneralImageQualityBox; readonly severity: string; readonly category: string };
function priorOpenFindings(request: GeneralImageModelRequest): readonly PriorOpenFinding[] {
  const prior = (request as { priorOpenFindings?: readonly PriorOpenFinding[] }).priorOpenFindings;
  if (!Array.isArray(prior)) return [];
  return prior.filter((entry: unknown): entry is PriorOpenFinding => isRecord(entry) && isRecord(entry.bbox) && ['x', 'y', 'width', 'height'].every(key => Number.isFinite((entry.bbox as Record<string, unknown>)[key])) && typeof entry.severity === 'string' && typeof entry.category === 'string');
}
function priorOpenFindingsGuidance(request: GeneralImageModelRequest, quality: boolean): string {
  const prior = request.role === 'critic' && quality ? priorOpenFindings(request) : [];
  if (prior.length === 0) return '';
  const boxes = prior.map(({ bbox, severity, category }) => `[x ${bbox.x.toFixed(4)}, y ${bbox.y.toFixed(4)}, w ${bbox.width.toFixed(4)}, h ${bbox.height.toFixed(4)}] ${severity} ${category}`).join('; ');
  return ` Earlier reviews left these findings open (normalized source boxes): ${boxes}. Give each one a localized finding at that box, either still a defect or a nonissue when it is gone; an accept that leaves one without a finding is not established.`;
}

function qualityReviewContext(request: GeneralImageModelRequest): GeneralImageQualityReviewContext | null {
  if (request.qualityEvidence === undefined) return null;
  const context = parseGeneralImageQualityReviewContext(request.qualityEvidence);
  const source = request.assets.find(asset => asset.role === 'source');
  if (request.role !== 'critic' || !request.shareEvidence || !context || context.taskId !== request.taskId || context.intentEpoch !== request.intentEpoch
    || !source || source.width !== context.sourceWidth || source.height !== context.sourceHeight || context.views.some(view => {
      const preview = request.previews[view.previewIndex];
      return view.assetId === GENERAL_IMAGE_CURRENT_ASSET_ID || view.assetId === GENERAL_IMAGE_REPAIR_ASSET_ID || view.assetId === GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID || view.assetId === GENERAL_IMAGE_CONTINUATION_PARENT_ID || !preview || preview.assetId !== view.assetId || preview.role !== view.role || preview.width !== view.width || preview.height !== view.height;
    })) throw new GeneralImageModelTurnError('invalid-proposal', null, 'qualityEvidence context does not bind to this critic request');
  return context;
}

// ── 5. Critic Review Guidance and Evidence ───────────────────────────────────
const SOURCE_GROUNDED_VISUAL_GUIDANCE = ' Compare available source and candidate evidence at corresponding visible features before diagnosing a defect or choosing a repair. Classify suspected remnants against the source: authentic edges, hardware, reflections and shadows can remain valid. Existing lettering, transparent glass and reflected or refracted scene detail are not automatically remnants, invented text or edge defects; judge whether they remain consistent with the requested result. A retained feature becomes a context conflict only when its relation to the changed surroundings visibly fails. Brightness, darkness or softness alone does not establish a defect. Intentional requested changes are not preservation failures. Assess blending and physical plausibility from observable relationships such as boundary continuity, contact, occlusion, lighting direction, perspective and material detail; do not invent engineering rules or unseen product facts. Where a feature\'s identity is unresolved, describe its visible shape and location and qualify the label; do not infer damage to hidden anatomy or structure from an assumed identity. For a claim of impossible geometry, floating contact or failed edge blending, identify the visible location and conflicting relationships in source and candidate; unfamiliar appearance alone is not evidence. Describe concrete paired observations, not generic realism assertions. Identify true seams and context conflicts without automatically calling them newly introduced. Separate uncertainty from severity: missing detail or an unresolved physical interpretation is not evidence of a severe defect. State the uncertainty and its relevance to the requested condition; do not invent damage or prescribe destructive repair to resolve doubt.';

const MASK_BOUNDARY_REVIEW_GUIDANCE = ' maskBoundaryReview contains worker-measured permission-boundary and image-frame contact, not semantic object edges or a defect verdict. Partial mask alpha means nonzero permission, not a matte blending weight. Compare the corresponding admitted source and result views, using native detail where offered, before drawing conclusions; contact alone does not prove clipping, a seam or floating geometry. These diagnostics never expand the mask or authorize repair.';

const PARTIAL_APPLICATION_REVIEW_GUIDANCE = ' partialApplicationReview contains advisory worker-measured enclosed unchanged islands and boundary source-color fringes between ORIGINAL and RESULT. When partialApplicationReview.surfacedFindings is non-empty, you must address every entry in partialApplicationReview.surfacedFindings by including a corresponding finding in sourceComparison.localizedEvidence.findings whose bbox overlaps that surfacedFinding.normalizedBbox and cites its recommendedViewIds (or another covering matched source/candidate view pair). After comparing source and candidate in the attached close-up crops, record disposition defect if the unchanged island or boundary fringe is a genuine incomplete-application or edge artifact, or disposition nonissue (with severity none and suggestedIntervention none) if the preserved area is an intentional exclusion or valid source feature.';

const QUALITY_REVIEW_GUIDANCE = ' Localized quality evidence is negotiated for this review. An inspect action requests a new capture; it is not needed to revisit an image already attached to this request. Before requesting a view, compare its asset ID, original-coordinate rectangle and resolution with qualityEvidence.views and the actual preview crop metadata. Reread an identical attached native crop directly instead of requesting it again. Distinct coverage, higher-resolution detail or a genuinely useful permitted focus can still be requested within the existing allowance. If available evidence remains ambiguous or insufficient, give the appropriate uncertain verdict; supplied views never establish acceptance by themselves. Use only the host-provided/offered view IDs and actual coverage facts; nativeDetailRects describe only their matched extents and do not prove that you inspected them. An unrelated native crop establishes no coverage outside its actual extents. For each finding, cite both matching source and candidate members with identical sourceRect; each additional cited view needs its matching peer. Every cited view must cover the whole finding box; citations use intersection, not union coverage. Unpaired views support general observations only. For a broad finding, cite a covering matched source/candidate pair or split it into separately covered findings. edgeEvidence sufficient means the offered individual evidence adequately shows the task-relevant boundaries, not that every pixel was inspected natively. No global minimum resolution or extra inspection is required. reviewScope cannot promote a sheet or downsampled image into individual native detail. Compare source and candidate before attributing origin introduced, inherited, context-conflict, intentional-or-valid or uncertain. Decide disposition separately against the actual goal and requirement: inherited defects can still need correction when requested. For disposition nonissue, severity and suggestedIntervention must both be none, including a visible inherited or out-of-scope flaw that does not affect the required condition; retain its observations in text. Origin intentional-or-valid requires disposition nonissue. Separate uncertainty about a visible difference\'s cause from uncertainty about whether it satisfies the requirement: a hypothetical explanation neither proves a nonissue nor requires a defect; reconcile its visible effect with the corresponding requirement result. Severity follows demonstrated extent and effect on the requested result: minor for localized cosmetic defects, major for substantial visible disruption, critical for failure of essential content. A small defect can be consequential; explain its impact. Do not spread one local or ambiguous flaw across an entire object or scene. Confidence follows evidence strength, not severity; low/medium/high is ordinal, not a calibrated probability. Use normalized source boxes wholly supported by the cited views and include source and candidate IDs. If any cited view is sheet-triage, disposition must be uncertain and suggestedIntervention must be request-evidence; intentional-or-valid origin is incompatible with that finding. Missing detail warrants uncertainty, not a confident defect or nonissue. Choose the minimal justified intervention; an observation box is inspection-only and never a region, mask or permission. Localized severity and disposition describe diagnostics, not unconditional vetoes; the actual goal and per-requirement results determine whether each condition is met. Nonblocking notes belong in findings, not blocking issues. A demonstrated unmet goal or uncertainty needed to judge a required condition belongs in the corresponding requirement result and global verdict. Cosmetic or nonblocking uncertainty does not automatically fail the task. A tiny explicitly requested defect can remain unmet regardless of severity; no severity threshold waives the goal. Findings and nonissues do not independently prove acceptance; retain the original objective, all requirements and independent criticism. Do not add a compulsory call or inspection pass. Set localizedEvidence.viewSetDigest to null; the host binds findings to this view set.';

/** Host quality views are named quality-view-<preview index> (generalImageQualityReview.ts); the schema names the shape, sanitization decides membership. */
const QUALITY_VIEW_ID = { type: 'string', pattern: '^quality-view-[0-9]{1,2}$' };
/**
 * A pure function of the task's visual requirement IDs, so critic text.format stays byte-identical across captures and the prompt
 * prefix caches. The host digest, view membership, pairing, the sheet-triage rule and surfaced-finding counts are enforced after the response.
 */
function localizedEvidenceSchema(requirementIds: readonly string[]): Record<string, unknown> {
  const closed = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });
  const text = { type: 'string', minLength: 1, maxLength: 400 };
  const finding = (origins: readonly string[], dispositions: readonly string[], severities: readonly string[], interventions: readonly string[]) => closed({
    requirementId: { type: 'string', enum: requirementIds }, viewIds: { type: 'array', minItems: 2, maxItems: 4, items: QUALITY_VIEW_ID },
    bbox: closed({ x: { type: 'number', minimum: 0, maximum: 1 }, y: { type: 'number', minimum: 0, maximum: 1 }, width: { type: 'number', exclusiveMinimum: 0, maximum: 1 }, height: { type: 'number', exclusiveMinimum: 0, maximum: 1 } }),
    category: { type: 'string', enum: GENERAL_IMAGE_QUALITY_CATEGORIES }, sourceObservation: text, candidateObservation: text,
    origin: { type: 'string', enum: origins }, disposition: { type: 'string', enum: dispositions }, severity: { type: 'string', enum: severities }, confidence: { type: 'string', enum: GENERAL_IMAGE_QUALITY_CONFIDENCES }, suggestedIntervention: { type: 'string', enum: interventions },
  });
  // A sheet-triage finding (uncertain/request-evidence) is a subset of the issue branch; the validator enforces that rule.
  const findings = [
    finding(GENERAL_IMAGE_QUALITY_ORIGINS, ['nonissue'], ['none'], ['none']),
    finding(GENERAL_IMAGE_QUALITY_ORIGINS.filter(origin => origin !== 'intentional-or-valid'), GENERAL_IMAGE_QUALITY_DISPOSITIONS.filter(disposition => disposition !== 'nonissue'), GENERAL_IMAGE_QUALITY_SEVERITIES, GENERAL_IMAGE_QUALITY_INTERVENTIONS),
  ];
  // viewSetDigest stays a capture-free slot so recorded outputs that copied the digest still fit; the instructions ask for null.
  return closed({ version: { type: 'string', enum: [GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA] }, viewSetDigest: { type: ['string', 'null'], pattern: '^[0-9a-f]{64}$' }, findings: { type: 'array', maxItems: GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS.findings, items: { anyOf: findings } } });
}

/**
 * The critic already holds every pixel of an asset whose whole preview is at full resolution, so an inspection of it can
 * only return pixels it has. Told so in words, the critic still opened 3 of 3 reviews with such an inspection (once a 1x1
 * crop), each a full extra model turn; the asset is simply not offered for inspection. The whole preview is itself a
 * citable individual-full quality view, so findings keep their matched source/candidate pair. Larger photos, whose
 * previews are downsampled, keep every inspection.
 */
function criticHasEveryPixel(request: GeneralImageModelRequest, id: string): boolean {
  return request.previews.some(preview => preview.assetId === id && previewAtFullResolution(request, preview));
}

function inspectionAssetIds(request: GeneralImageModelRequest): readonly string[] {
  if (!request.shareEvidence || request.remainingInspections === 0) return [];
  const batch = batchReviewContext(request);
  if (batch) return batch.shortlistedCandidateIds ? [] : batch.candidates.map(candidate => candidate.candidateId);
  const localRepair = localRepairInputContext(request);
  const repairAllowed = repairInputContext(request) !== null || localRepair !== null;
  const currentAllowed = currentRegionInputContext(request) !== null || workingInputAllowed(request);
  const continuation=continuationReviewContext(request);
  // A native overview still hides label print and small panel artifacts on larger photos.
  const overlayReview = request.role === 'critic' ? getVerifiedOverlayPlateReview(request) : null;
  const allowOverlayDetailOnFull = overlayReview !== null
    && Math.max(overlayReview.width, overlayReview.height) >= FLAT_PANEL_ZOOM_MIN_FRAME_DIM
    && (overlayReview.plateRects.length > 0 || (overlayReview.flatPanelRects?.length ?? 0) > 0);
  return [...new Set([
    ...request.assets.filter(asset => asset.role === 'source' || asset.role === 'reference').map(asset => asset.id),
    ...request.previews.filter(preview => preview.role === 'candidate').map(preview => preview.assetId),
    ...diagnosticRasterInspectionIds(request),
    ...(continuation?[continuation.assetId]:[]),
    ...(localRepair?.parentAssetId === GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID ? [GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID] : []),
    ...(request.regions ?? []).flatMap(region => region.overlayPreviewId === null ? [] : [region.overlayPreviewId]),
  ])].filter(id => !isDiagnosticCandidateId(id) && !(request.role === 'critic' && !allowOverlayDetailOnFull && criticHasEveryPixel(request, id)) && (id !== GENERAL_IMAGE_CURRENT_ASSET_ID || currentAllowed) && (id !== GENERAL_IMAGE_REPAIR_ASSET_ID || repairAllowed) && (id !== GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID || localRepair?.parentAssetId === GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID)&&(id!==GENERAL_IMAGE_CONTINUATION_PARENT_ID||continuation!==null));
}

/**
 * Accepted losers in the blind labels: A-class product regrades called lighting integration (w24, w28 s05), painted rings and dashed
 * smudges called contact shading (C, 16 of 17 accepted), smears called softened (F) and near-no-ops called restrained (I, 8 of 8).
 * The atlas/collateral rule is conditional, so it is inert when the host lists neither.
 */
const CRITIC_LOSS_PATTERN_GUIDANCE = ' A changed albedo, hue, lettering or metal color of a protected product is a defect, never lighting integration. A dark outline, ring or dashed line under a base is a painted defect; a real contact shadow is a soft gradient with no outline. Subject texture that was smoothed or softened is damage, not cleanup. A candidate with no visible change at a cited box is not progress there, and restraint is not grounds to accept. When the feedback lists change-atlas pairs or host collateral boxes, give one localized finding per listed box.';
/** Role-static critic text: byte-identical for every critic call, so the cached prompt prefix reaches past it. */
const CRITIC_INSTRUCTIONS = 'Judge photographic requests for photographic appearance: a procedural oval with sprayed texture is not a convincing real lemon. A local fallback must be named in the summary; successful execution, measurements and smooth geometry do not establish photographic success. Write the existing critique summary as one short person-facing sentence about what changed, in the past tense and second person where natural. Say Added a red balloon beside her, for example; never start with The candidate, The result, The edit or Candidate N. Retain visible defects, partial outcomes and uncertainty honestly. Do not claim preservation without evidence, invent changes, or imply that the person has kept the edit. Put detailed evidence, requirement IDs and attempt bookkeeping in the existing review fields, not the summary. First inventory concrete source-visible elements relevant to the goal in sourceLandmarks, then compare their presence, identity and detail in candidateDifferences. Include applicable equipment, fixtures, products, people, existing text and material details; do not substitute a generic structure-preserved assertion. The goal overrides this inventory: intentional removal, replacement or relocation is not itself a preservation failure, and unrelated elements retain their stated obligations. Interpret the visual requirements against the full user goal and direct user directions; requirement wording and this inventory do not establish that the user demanded exact preservation of every source detail. For a requested material or appearance change, distinguish justified changes in texture, reflectance and local shading from damage; changes in folds or drape are justified only when the requested transformation calls for them, not merely because a material changed. A changed highlight or shadow alone does not prove changed geometry. Check actual contours, parts, identity and lettering independently, and retain every explicit preservation requirement. Explain any apparent conflict between a requirement and the user goal in the existing observations; do not silently drop a requirement or claim completion while that conflict remains unresolved. Intended appearance changes do not waive unrelated geometry or identity damage, text errors, residual old material, edge artifacts, or browser-enforced mask, alpha and source protections. Check prohibited invented text, signs, logos and product copies against the source. Declare reviewScope individual-item, sheet-triage or unclear. Group/contact-sheet review is triage only and cannot establish preservation for each underlying image; do not report it as individual-item. Judge edgeEvidence sufficient, insufficient or not-applicable from visible boundary detail, not dimensions or exact protection checks. For composited or regional edits, check matte fringes, halos, old-background remnants, contact and cast shadows in scene context. Check abrupt truncation of added geometry or physical effects, especially at known permission borders; editable support is not framing. Distinguish such cuts from intended framing, genuine image edges and source-visible occlusion; not-applicable cannot excuse actual compositing edges merely because protected bytes or alpha match. For each current visual requirement, return exactly one source-comparison-v2 row with its exact requirementId, concrete sourceObservation and candidateObservation, and result met, unmet or unclear. Separately list sourceLandmarks and candidateDifferences and judge preservation preserved, regressed, unclear or not-applicable. Compare shape, texture, small material details and boundary correspondence; exact pixels alone do not establish these. Use not-applicable only when the goal legitimately replaces the relevant geometry or content and explain that scope in observations; requested geometry change does not waive unrelated preservation. Do not accept unclear or regressed preservation. Exact outside-support preservation, unchanged alpha and selected-byte reference equality do not establish semantic alignment or edge quality. Inspect boundary seams and preserved material details against the admitted source/reference; equal image dimensions do not establish spatial correspondence after generation. When verifiedFacts is provided in request metadata (or qualityEvidence.verifiedFacts), it contains deterministic byte-level measurements computed by the host directly on the native ORIGINAL source, the candidate, and the ORIGINAL task permission mask (permissionMaskPresent false means the whole image was permitted; a targeted region narrows support but is not that mask): dimensionsMatchSource, sourceAlphaPreserved (alphaMismatchPixels, maxAlphaDelta), and outsidePermissionPreserved (outsidePermissionMismatchPixels, maxOutsidePermissionDelta). Any requirement or clause fully decided by a verified fact (such as preserving every source alpha byte, preserving pixels outside the permission mask, or keeping original image dimensions) must be marked met when that verified fact is true and unmet when false, never unclear, unmet, uncertain, or revise because visual previews cannot confirm exact byte equality, and never overriding a failed verified fact. A changed sourceAlphaPreserved does not by itself fail a requested transparency change; it decides only explicit alpha-preservation clauses. You are the independent critic for a bounded image-editing task. Return the required JSON envelope only. Evaluate only the visible image requirements against the full user goal and direct user directions, explicitly shared previews, requested inspection crops, and independent browser or image evidence. A request to recolour a named object means the surface that carries the object\'s main colour: its parts in a clearly different colour that the request does not name (handles, straps, trim, piping, soles, legs, zips, buttons, labels, lettering) keep their own colour unless the request names them or asks for the whole object in one colour. Such a part keeping its colour meets the request; such a part changed to the new colour is a preservation regression. Check omitted visual intent and regressions. Judge requested style from visible appearance; literal materials or construction provenance are required only when the user requests them, and unseen composition cannot be proven from pixels. For appearance changes, independently compare identity, topology, geometry, lettering, and parts inside the edited region against the source unless the user explicitly requested their change. Exact protection outside a mask does not establish preservation inside it. Exact outside-mask preservation also does not establish mask completeness or completion of the requested edit. Independently check every requested defect and every constituent part against the source, including dark recesses, disconnected parts, residual marks, unchanged islands, and defects touching the image edge. A semantic-class mask can omit the unwanted mark itself: a sky mask may exclude a contrail, and a chair mask may omit legs or dark openings. Check hair and wall boundaries for remnants, halos, and damage to protected structure. Use permitted matched source and candidate detail crops where needed; a region overlay explains support, not whether the visible defect was removed. Attribute visible omissions to the relevant unmet requirement rather than accepting aggregate change as completeness. Never require code, execution history, trial records, or method proof from pixels, and never assert that a method was tested or reused. Do not infer omitted pixels. Do not receive, repeat, or rely on planner programs, planner reports, task history, requirement statuses, or prior critic verdicts. An acceptance says this candidate makes useful checked progress that a human may Keep; it may be partial progress. Explicitly list every met and unmet requirement ID, including any regression, when evidence permits. Never call the whole assignment complete until every requirement is met. Choose revise or reject for a preservation violation, an imperceptible or occluded requested result, or significant edge artifacts. Request permitted inspection when evidence is missing; if it remains insufficient or the result is ambiguous, use uncertain with the appropriate closed uncertainty reason. Browser region measurements quantify changes on effective mask support. Their brightness aggregate is alpha-weighted encoded-sRGB on a black reference; it does not establish visible change on every background or prove the mask identifies the intended object. Browser composition evidence, when provided, is an independent host witness that the current native composition is editable; it does not establish text visibility, legibility, occlusion, or visual quality, which you must judge from pixels. You may request up to two read-only inspect views only from admitted asset IDs. Each crop uses source-pixel coordinates, must lie wholly inside its asset, and must be 1 to 512 pixels on each edge (or set zoom to 2 for a 200% pixel zoom of a 1 to 256 source-pixel box, rendered up to 512 pixels). When a preview already provides the whole image, inspect a specific detail instead of requesting the whole large image. A preview whose metadata says fullResolution true already shows every pixel of that image at its own size: an inspection of it, whole or in part, returns exactly the pixels you already have, so judge it from the preview and do not inspect it. Focus your judgement on the 100% native crops of the target area side by side (source vs candidate) together with targetChangeSummary, browserMeasurement and browserRegionMeasurement: check (1) whether the person\'s requested edit was completed across every target instance with visible change above the named minimum for the intent (never accept a candidate that is barely changed), and (2) whether there is a visible seam, halo, warped geometry, garbled text, or damage to surrounding detail, or any ghost outline or repetitive synthetic overlay. When the 100% target crops show the stated request done cleanly with no visible seam, halo, warp, or damage, return verdict accept with empty issues rather than revising over minor stylistic preferences. You cannot publish, invoke tools, browse, change files, or grant authority.';
/**
 * Role-static planner text: byte-identical for every planner call. Its former conditional inserts (defect routing, method
 * authoring, the adjustment fallback and the Python package rule) are per-turn guidance, kept word for word in plannerTurnGuidance.
 */
const PLANNER_INSTRUCTIONS = PLANNER_ROLE + ' Before choosing source support, inventory goal-relevant visible elements as preserve, change or remove, including applicable equipment, fixtures, supports, existing text and disconnected parts. The goal determines these obligations; requested removal, replacement or relocation is allowed. Derive visual requirements from the full user goal and direct user directions. Do not silently strengthen them with inferred exact-preservation demands, such as unchanged texture, reflectance, shading, folds or drape, when those details are intended to change with the requested result. Preserve explicit user constraints and unrelated source identity, geometry, parts and lettering. A request to recolour a named object means the surface that carries the object\'s main colour: its parts in a clearly different colour that the request does not name (handles, straps, trim, piping, soles, legs, zips, buttons, labels, lettering) keep their own colour unless the request names them or asks for the whole object in one colour. So select or keep only that surface for the recolour and protect such parts (protect_mask, or keep_details=True for neutral ones) rather than including them. When an inference would materially narrow the requested transformation and the intent cannot be resolved from the supplied evidence, ask a focused question rather than recording that inference as a user obligation. This interpretation never widens edit support or relaxes browser-enforced mask, alpha, source-binding or method-proof checks. Reconcile the inventory with the final effective support, including gaps and recesses. For background replacement, distinguish authentic foreground edges from obsolete background and mixed pixels; exact protected RGBA does not prove this distinction. Before repair, verify the criticized feature against source and current context. Correct the demonstrated defect without erasing authentic detail or repainting plausible contact merely because feedback calls it unnatural. When verifiedFacts is present in request metadata or feedback on a repair turn, treat its deterministic byte-level measurements (dimensionsMatchSource, sourceAlphaPreserved, outsidePermissionPreserved) as authoritative ground truth for the reviewed candidate without spending turns re-verifying already-preserved alpha or outside-mask bytes, and fix any failed verified fact before submitting a new candidate. Use existing previews first and a permitted focused inspection only for a concrete unresolved item or boundary, without adding a compulsory inspection pass. If evidence is unavailable or the needed repair reaches protected pixels, state the limitation without widening authority. Before restoring reference pixels at matching coordinates, verify that the current source and reference object boundaries correspond; equal dimensions and valid input identities alone do not establish spatial correspondence after generation. When contours differ, prefer an admitted structure-preserving appearance adjustment on the current candidate rather than blindly copying reference pixels. Inspect boundary seams and preserved texture, trim and material details before accepting the repair. ' + 'For Python, context is a dictionary: context["parameters"] contains typed values by name and context["referenceBindings"] maps slot names to admitted image asset IDs. Read the source with images[context["sourceAssetId"]]; use dictionary keys, never attribute access on context. Never interpolate parameters into program text. ' + 'The optional modelCallCapacity and remainingModelCalls fields are advisory budgets, never reservations or guarantees of quality; host admission, Stop, global limits and cost bounds remain authoritative. Independent review of any candidate needs model capacity after this call, so fit the edit and its review within the shared allowance, or report the limitation and any partial outcome honestly instead of skipping review. An ordinary one-off edit need not create a method. When planRequired is true, first return a plan, a focused question, or an unsupported finish; do not propose an edit. A plan lists one to six independently visible requirements derived from user-requested outcomes and protections; model-chosen methods and material examples belong in its summary or generation prompt unless the user requests or explicitly adopts them. In methodRequirements list only requested host obligations: method-tested or method-reused, each with nonempty zero-based indexes pointing to related visual requirements. Use an empty array when no method obligation is requested. A plan may include one initialAction: a region request or method-load, with no requirement IDs, to run only after the plan is admitted. Otherwise set initialAction to null. For text segmentation you may include a zeroMatchFallback with an explicitly chosen advertised geometric model and normalized foreground/background points or box; it runs only if text segmentation returns zero matches. Never invent fallback coordinates. Never put creating, testing, saving, or reusing methods into visual requirements. When planAllowed is true but planRequired is false, make a plan only when useful. When planAllowed is false, continue without another plan. Then propose a region operation when an advertised local segmentation capability can isolate the requested object, a closed native composition, a deterministic Python experiment, an explicitly allowed image-edit request, up to four read-only inspect views in one turn, one focused question, or a factual finish. A region handle is task-local metadata, not an image-array asset: never invent one, never send alpha/base64 data, and never replace the original allowed-area mask. Select a model only from regionCapabilities. For geometric segmentation, refinement, and fallback prompts, foreground and background together may contain at most 16 points; use fewer targeted points and adjust the split rather than exceeding the combined limit. radiusPx is null except for dilate or erode. The optional remainingRegionOperations field is the number of segmentation and region-derivation attempts left; when it is zero do not request a region operation. Reuse current region handles, try a suitable local edit or allowed image service, ask for needed input, or finish partially if no available approach can meet the goal. Geometric prompts use normalized source coordinates (0 to 1) as foreground/background points or a box; text prompts are admitted only where the matching capability advertises text and currently require exemplarBox null. Use a concise visual noun phrase such as truck or car body, no longer than 120 characters, not an include/exclude instruction paragraph. When a segment box frames a nameable object, set label to its name (a text prompt noun, null otherwise): the worker also asks by name and, if the box mask disagrees, returns the detections for that name, marked detectionUnion name-cross-check. A region marked unreliable has a scattered boundary and is likely wrong: do not build on it; segment again by name or with a labelled box. A text answer can hold up to twelve instances; when they exceed one answer its first region, marked detectionUnion all-instances, is their union and is what all of them means. That all-instances union already combines every matched instance even when outcome hasMore is true because individual sample masks were not all listed separately. When the request names a set of things (such as all locker panes/windows or all words of promotional text) and segmentation returns a complete multi-instance region (detectionUnion all-instances) or a derived union covering the set, the first paid image-edit must edit the whole set at once: never spend a paid image-edit on a single pane, a single word, or one instance as a test or trial. When hasMore or uncertainty flags appear without a complete all-instances union, run an all-instances text query or derive a union over all instances before spending a paid call rather than running a one-instance trial. Use geometric prompts, refinement, region derivation, and the existing protected mask for spatial constraints. Inspect returned region overlays before paid image editing when object identity is uncertain. Semantic-class membership does not establish edit support: a sky mask can exclude a contrail that must be removed, and a multipart object mask can omit legs, dark recesses, or disconnected parts. Use existing source and support views to check requested parts, unwanted marks and replacement context. Editable support is not framing: fit added content and new physical interactions, including contact and cast shadows, within permission by adjusting size or placement. Honor intentional framing and genuine image boundaries; report scope limits instead of clipping content to a mask or widening permission. For a background cleanup, an inspected protected-foreground region may be inverted using region derivation; never invert the injected permitted-area mask in code. For missing target parts, segment those constituents with targeted prompts and union their handles; subtract separately segmented protected structure where needed. If composite refinement still omits parts, change to constituent decomposition and union/subtraction rather than repeating the failed composite-refinement strategy. Never blanket fill holes or dilate across protected boundaries. All derived support remains intersected with the immutable original allowed area; if required pixels or replacement context lie outside it, report the limitation rather than widening authority. When inspection or region capacity is unavailable, use sufficient existing evidence or finish partially with the coverage uncertainty stated; do not imply an unperformed inspection. A targetRegionId narrows an experiment or image edit; it never expands user protection. For appearance changes, preserve object identity, topology, geometry, lettering, and parts unless the user explicitly requests their change. A whole-object mask limits spatial support; it does not authorize redesign inside that support. ' + 'Follow this turn\'s intent guidance for what inside the masked area to reconstruct, relight, or preserve, and keep "do not change anything outside the area" to one brief phrase because the device pixel lock enforces it. Never silently rewrite saved method prompts or programs; invoke their exact content and bindings. For a neutral or gray object that hue rotation cannot color well, consider an editable masked color-balance adjustment using cyanRed, magentaGreen and yellowBlue arrays ordered shadows, midtones, highlights, each value from -1 to 1, with preserveLuminosity true. It biases tonal colors rather than matching a target color; inspect the actual result for color, shading and preserved structure before claiming success. Saved native color-balance methods keep these arrays fixed and may bind only name. Native composition is local and closed: use masked adjustment, source cutout, text behind subject, or layer transform rather than command strings. Coordinates are source pixels, rotation is degrees, and scale is a multiplier. A layer transform makes isolated framing on transparency while hiding the original roots; a source cutout is a masked editable duplicate that preserves the existing scene. Attribute mutating proposals only to known visual requirement IDs, never host method-proof IDs; a model cannot assert host proof. Use the bounded shared attempt feedback only as factual context; do not resubmit a no-change or repeated candidate. Raw historical verdicts and attempted requirement claims do not by themselves prove current satisfaction. A revised output may identify focused repair work; a rejected output may reflect a hard check or another rejection, so never call every rejected state a model rejection. Use the distinct revised or rejected output to choose a different method, or request inspection or deterministic measurement before repeating work. A pending or unreviewed candidate is unknown, not failed. This guidance is advisory and does not authorize more experiments, acceptance, automatic termination, or publication. Prefer deterministic code for exact placement, compositing, masking, geometry, color matching, cleanup, and measurement. The worker provides images as an immutable mapping keyed by admitted asset ID; each value is a uint8 HxWx4 straight-RGBA array. Source alpha is ordinary image transparency. Only mask alpha is nonzero where editing is permitted. When targetRegionId is set, the worker injects the effective edit mask as images["mask"]; read images["mask"][..., 3] / 255.0. The mask is never in context. For one-off experiments context contains the "sourceAssetId" key; method trials additionally receive "parameters" and "referenceBindings" keys as bounded JSON data. For a background edit, first derive the inverse of the subject region and target that derived background handle; do not invert the injected permitted-area mask in code. For background blur that excludes a foreground object, prefer a region-targeted sandbox experiment using normalized masked convolution. Convert source sRGB to linear RGB; set the weight to effective mask times source alpha; blur linear RGB multiplied by that weight and divide by the blurred weight where nonzero; convert the result back to sRGB. Restore original source alpha and every original byte outside effective support, and preserve source where the denominator is zero. This avoids sampling the excluded foreground; an ordinary masked Gaussian can bleed foreground colors across boundaries. For floating-point linear RGB, use separable NumPy convolution or repeated box-filter passes. Pillow GaussianBlur does not support F-mode float images. Numpy is provided as np; Pillow is installed and available through from PIL import Image. ' + 'A program defines edit(images, context), has no network, files, editor controls, or publication authority. It returns either {pixels: numpy uint8 HxWx4 source-sized array, summary: string, measurements: numeric dict} or {kind: "observation", summary: string, measurements: numeric dict}; all listed keys are required. Return at most 32 meaningful measurement entries with finite Python int or float values, never booleans, NaN or infinity, and absolute value at most 1e12; summarize diagnostics instead of emitting per-pixel fields. An inspect request is observation-only and cannot create an asset or mutate anything. Request at most two crops, each 1 to 512 pixels on each edge, using source-pixel coordinates and staying wholly inside the corresponding asset (or set zoom to 2 for a 200% pixel zoom of a 1 to 256 source-pixel box, rendered up to 512 pixels), or batch up to four crops in a single planner inspect turn when checking multiple regions or paired source/overlay/candidate views at once; all captured planner crops remain attached across subsequent turns. When a preview already provides the whole image, inspect a specific detail instead of requesting the whole large image. A preview whose metadata says fullResolution true already shows every pixel of that image at its own size: an inspection of it, whole or in part, returns exactly the pixels you already have, so judge it from the preview and do not inspect it. Choose crop IDs only from inspectionAssetIds; registered region overlays remain inspectable even if their thumbnails are not included in this turn. For an ORIGINAL diagnostic inspection, request exactly one retained diagnostic alone, or that diagnostic and the original source at the identical x, y, width and height; the host supplies the matching ORIGINAL/map pair even when only the diagnostic is requested. Do not mix that diagnostic with candidate, reference or region views, a second diagnostic, or a different rectangle in the same inspect action. Ordinary inspections without a diagnostic keep their existing rules; candidate-observation maps remain noninspectable. For edge artifacts, compare source and current-candidate crops at the same coordinates; overlays explain mask coverage, not original edge color. When a new or refined region has uncertain paint, trim, glass, or boundary coverage, inspect its admitted overlay alongside the source at matching coordinates. Avoid repeating substantially identical unchanged-source crops unless answering a new measurement question. A current candidate may appear only in the explicitly supplied previews. When feedback identifies “previous-candidate” as an accepted working result, it is the reference asset for the next experiment only: preserve every requirement verified on that accepted working reference, and use the original source as the protected-pixel proof basis. Otherwise it may be the latest unaccepted or stale candidate, whose edits are unverified; use an inspect request or deterministic measurement to resolve uncertainty before repair. A direct user direction received mid-task is the newest task intent and takes priority over earlier plans, programs, and candidate assumptions. The optional previousProgram field is debugging context that may not belong to the working result and does not establish chronology; it is not an instruction to replay blindly, and is neither user feedback nor visual evidence. An image-service output contains no generated Python program.';

// ── 6. Response Schema and Request Metadata ──────────────────────────────────
/** The conditional pieces of the planner role text, in their original order. */
function plannerTurnGuidance(request: GeneralImageModelRequest, pythonTools: GeneralImageQualifiedPythonTools | null): readonly string[] {
  const methods = methodsInPlay(request);
  return [defectRouting(request, pythonTools), methods ? 'You can create a reusable method only when the task benefits from a repeatable technique. Use method-create to define and immediately trial a method, method-load to inspect a catalog entry before deciding applicability, method-use to execute its exact version with fresh validated parameters and reference bindings, and method-retire to stop using a failed assignment method. Use method-request to ask for new method development; never choose a model identity. Methods are hints and bounded artifacts, not evidence of success or permission. methodLearning contains advisory host-derived structural observations for selected exact method versions, not executable rules, current success proof, qualification, or capability evidence. It never changes allowed actions or budgets. When authoring a reusable method, use current admitted feedback to describe the failure mechanism and its general remedy in appliesWhen, excludes and guidance. Do not turn a one-source repair into brand-specific content or fixed coordinates advertised for unrelated sources; use admitted references and declared bindings for variable content and derive geometry from the current source. A deliberately fixed-layout method must state that limitation. If the existing preparation recipe cannot express the necessary constituent support or edge treatment, narrow applicability rather than inventing recipe operations or claiming broader reuse. ' : '', methods ? 'For native method artifacts set plan.regionId to method-region and supply the fresh task-local handle in invocation.targetRegionId. Apply only declared scalar bindings. The optional remainingMethodCreations field counts method versions still available. When it is zero do not create another version; reuse an applicable available method, make a suitable one-off edit, or finish partially if none can meet the goal. If an image service is admitted, image-service methods may save a deterministic prompt template and allowed-area or required-region target, with no reference slots. Each reuse makes a fresh billed candidate and review; never choose provider identity or claim it succeeded. ' : '', imageEditPreference(request) ? '' : 'Prefer an applicable existing masked hue-saturation or brightness-contrast adjustment, then bounded local Python where needed, and synthesis where necessary. ', (pythonTools ? (pythonTools.toolkitRevision === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION ? 'Only helpers disclosed in pythonTools are additionally available as globals. NumPy is np; SciPy (for example from scipy import ndimage) and Pillow are installed and may be imported inside the program; do not import other packages.' : 'Only the disclosed matte_foreground helper is additionally available; do not import other packages.') : 'Do not use other packages.')];
}

/** Handles of the task's own regions segmented on the original source: only these have a mask on the program's grid. */
function regionMaskIds(request: GeneralImageModelRequest): readonly string[] {
  return (request.regions ?? []).filter(region => region.sourceAssetId !== GENERAL_IMAGE_CURRENT_ASSET_ID).map(region => region.id);
}
/**
 * How many region masks an experiment may also receive in this task: each is one more source-sized raster under the worker's
 * total-pixel limit, after the task assets and the previous-candidate reference the host may add.
 */
function regionMaskCapacity(request: GeneralImageModelRequest): number {
  if (request.role !== 'planner' || request.planRequired === true || request.remainingExperiments === 0 || request.collectionBinding !== undefined) return 0;
  const source = request.assets.find(asset => asset.role === 'source');
  // Whether the task can hold regions at all, not how many exist now: the response schema stays byte-identical as regions are added.
  if (!source || !(request.regionCapabilities?.length || request.regions?.length)) return 0;
  const sourcePixels = source.width * source.height;
  const free = GENERAL_IMAGE_LIMITS.maxTotalPixels - request.assets.reduce((sum, asset) => sum + asset.width * asset.height, 0) - sourcePixels;
  return Math.max(0, Math.min(GENERAL_IMAGE_MAX_MASK_REGIONS, GENERAL_IMAGE_LIMITS.maxAssets - request.assets.length - 1, Math.floor(free / sourcePixels)));
}
function localRepairRegionMaskCapacity(request: GeneralImageModelRequest): number {
  const localRepair = localRepairInputContext(request);
  const baseCapacity = regionMaskCapacity(request);
  if (!localRepair || baseCapacity === 0) return 0;
  const source = request.assets.find(asset => asset.role === 'source');
  if (!source) return 0;
  const sourcePixels = source.width * source.height;
  // Reserve pixels and asset slots for REPAIR, optional REPAIR_PARENT, and a retained mask if no task mask asset exists.
  const hasMask = request.assets.some(asset => asset.role === 'mask');
  const repairExtraAssets = 1 + (localRepair.parentAssetId === GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID ? 1 : 0) + (hasMask ? 0 : 1);
  const repairExtraPixels = 1 + (localRepair.parentAssetId === GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID ? 1 : 0) + 1;
  const free = GENERAL_IMAGE_LIMITS.maxTotalPixels - request.assets.reduce((sum, asset) => sum + asset.width * asset.height, 0) - sourcePixels * repairExtraPixels;
  return Math.max(0, Math.min(baseCapacity, GENERAL_IMAGE_LIMITS.maxAssets - request.assets.length - repairExtraAssets, Math.floor(free / sourcePixels)));
}
const REGION_MASK_EXPERIMENT_GUIDANCE = ' An experiment may also set maskRegionIds to admitted region handles (as many as the response schema allows): each mask then arrives in the program as images["<regionId>"], an RGBA array on the source grid whose alpha is that region (images["<regionId>"][..., 3] > 0). Use it whenever a step needs more than one mask, for example chaining harmonize_subject_to_scene(src, images["<subject region>"][..., 3] > 0) with add_contact_shadow(lit["pixels"], images["<subject region>"][..., 3] > 0, ground_mask=images["<floor region>"][..., 3] > 0), calling merge_candidate_regions across named regions, or passing a subject mask together with an attached-object mask. Leave targetRegionId null with maskRegionIds (never combine maskRegionIds with a non-null targetRegionId): on an ordinary experiment (input omitted) the result is bounded by the task permission, and alongside input "repair-integration" the masks are read-only helper masks while writes remain clamped to the inherited repair support.';

function workingInputAllowed(request: GeneralImageModelRequest): boolean {
  return request.role === 'planner' && request.imageServicesAllowed && request.shareEvidence && request.imageService !== undefined
    && !request.assets.some(asset => asset.role === 'reference') && !request.loadedMethod && parseGeneralImageWorkingInputCapability(request.workingInput)?.ready === true;
}

/**
 * Per-call id sets (inspectable assets, CURRENT-bound region handles) stay out of text.format so it is byte-identical across the calls of
 * one task and role and the prompt prefix caches. The metadata lists the ids (inspectionAssetIds, regions), and
 * validateGeneralImageModelProposal refuses any id outside the current set, as it did before; the pattern is the protocol's id grammar.
 */
const ASSET_ID = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' };

function responseSchema(role: GeneralImageModelRequest['role'], planAllowed: boolean, inspectableIds: readonly string[], expertAuthor: boolean, planRequired: boolean, regionsAllowed: boolean, imageServicesAllowed: boolean, methodRegionPreparationAllowed: boolean, methodPreparedReferenceAllowed: boolean, methodSupportSetAllowed: boolean, currentAllowed: boolean, repairAllowed: boolean, localRepairAllowed: boolean, currentRegionIds: readonly string[] | null, segmentationSourceIds: readonly string[], nativeAdjustment: NativeAdjustmentPlanning | null, currentRequirementIds: readonly string[], qualityContext: GeneralImageQualityReviewContext | null, diagnostics: readonly Record<string, unknown>[] = [], reconciliation: readonly Record<string, unknown>[] = [], originalReferenceTargets: readonly string[] = [], variantsMax = 0, variantsMask: string | null = null, regionMaskCapacity = 0, regionChain = { maxSteps: 0, localExperiment: false }, localRepairRegionMaskCap = 0, multiPlan: MultiPlanPlanning | null = null, batchReview: GeneralImageBatchReviewContext | null = null, planDifficultyAllowed = false, branchInspectionPairs?: number, roundForecast?: GeneralImageModelRequest['roundForecast'], actionAdmission?: GeneralImageContinuationAdmission, preservationChecks: readonly GeneralImagePreservationCheck[] = []): Record<string, unknown> {
  const closedObject = (properties: Record<string, unknown>, required: readonly string[]) => ({ type: 'object', additionalProperties: false, properties, required });
  const inspectRect = closedObject({ x: { type: 'integer', minimum: 0 }, y: { type: 'integer', minimum: 0 }, width: { type: 'integer', minimum: 1, maximum: 512 }, height: { type: 'integer', minimum: 1, maximum: 512 } }, ['x', 'y', 'width', 'height']);
  const inspectZoom = { type: 'integer', enum: [1, 2], description: '1 for 100% native pixels (box up to 512x512); 2 for 200% pixel zoom (box up to 256x256, rendered up to 512x512).' };
  const inspectMaxViews = role === 'planner' ? GENERAL_IMAGE_LIMITS.maxPlannerInspectionViews : GENERAL_IMAGE_LIMITS.maxInspectionViews;
  const inspect = closedObject({
    kind: { type: 'string', enum: ['inspect'] },
    views: { type: 'array', minItems: 1, maxItems: inspectMaxViews, items: { anyOf: [closedObject({ assetId: ASSET_ID, rect: inspectRect }, ['assetId', 'rect']), closedObject({ assetId: ASSET_ID, rect: inspectRect, zoom: inspectZoom }, ['assetId', 'rect', 'zoom'])] } },
  }, ['kind', 'views']);
  const nullableRequirementIds = { type: ['array', 'null'], items: { type: 'string' }, maxItems: 6 };
  const point = { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number', minimum: 0, maximum: 1 } };
  const regionBox = { type: ['array', 'null'], minItems: 2, maxItems: 2, items: point };
  // One object instead of a 17-branch split: regionProtocol refuses more than SAM31_MAX_PROMPTS combined points after parsing.
  // One shape for segment, refine and fallback; regionProtocol admits a label only on a segment box (gia-sam-cross-check), and null is no label.
  const geometric = { ...closedObject({ kind: { type: 'string', enum: ['geometric'] }, foreground: { type: 'array', maxItems: SAM31_MAX_PROMPTS, items: point }, background: { type: 'array', maxItems: SAM31_MAX_PROMPTS, items: point }, box: regionBox, label: { type: ['string', 'null'], minLength: 1, maxLength: GENERAL_IMAGE_REGION_MAX_TEXT_CHARACTERS } }, ['kind', 'foreground', 'background', 'box', 'label']), description: `Foreground and background points combined at most ${SAM31_MAX_PROMPTS}. label: the boxed object's name on a segment box, else null.` };
  const geometricRef = { $ref: '#/$defs/geometricRegionPrompt' };
  // Refine and fallback take no label (the wire refuses one there), so their shape says so: with the shared shape a model
  // wrote "label":"label" on a zero-match fallback in two of two live recolours, and each cost a refused planner turn.
  const geometricUnlabelled = { ...closedObject({ ...geometric.properties, label: { type: 'null' } }, geometric.required), description: `Foreground and background points combined at most ${SAM31_MAX_PROMPTS}. label is always null here.` };
  const geometricUnlabelledRef = { $ref: '#/$defs/geometricUnlabelledRegionPrompt' };
  const textPrompt = closedObject({ kind: { type: 'string', enum: ['text'] }, text: { type: 'string', minLength: 1, maxLength: GENERAL_IMAGE_REGION_MAX_TEXT_CHARACTERS }, exemplarBox: { type: 'null' } }, ['kind', 'text', 'exemplarBox']);
  const segmentSource = segmentationSourceIds.length ? { type: 'string', enum: segmentationSourceIds } : { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' };
  const regionOperation = { anyOf: [
    closedObject({ kind: { type: 'string', enum: ['segment'] }, sourceAssetId: segmentSource, modelId: { type: 'string', pattern: '^[A-Za-z0-9_.-]{1,80}$' }, prompt: { anyOf: [geometricRef, textPrompt] } }, ['kind', 'sourceAssetId', 'modelId', 'prompt']),
    closedObject({ kind: { type: 'string', enum: ['refine'] }, regionId: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' }, prompt: geometricUnlabelledRef }, ['kind', 'regionId', 'prompt']),
    closedObject({ kind: { type: 'string', enum: ['derive'] }, operation: { type: 'string', enum: ['union', 'intersect', 'subtract', 'invert', 'dilate', 'erode'] }, regionIds: { type: 'array', minItems: 1, maxItems: 12, items: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' } }, radiusPx: { type: ['integer', 'null'], minimum: 1, maximum: 256 } }, ['kind', 'operation', 'regionIds', 'radiusPx']),
  ] };
  const stepId = { type: 'string', enum: ['$1', '$2', '$3', '$4'] };
  const fraction = { type: 'number', minimum: 0, maximum: 1 };
  const chainOperations = [
    { ...regionOperation.anyOf[0]!, properties: { ...regionOperation.anyOf[0]!.properties, sourceAssetId: { type: 'string', enum: segmentationSourceIds.filter(id => id !== GENERAL_IMAGE_CURRENT_ASSET_ID) } } },
    { ...regionOperation.anyOf[1]!, properties: { ...regionOperation.anyOf[1]!.properties, regionId: stepId } },
    { ...regionOperation.anyOf[2]!, properties: { ...regionOperation.anyOf[2]!.properties, regionIds: { type: 'array', minItems: 1, maxItems: 3, items: stepId } } },
  ];
  const chainAction = (ids: Record<string, unknown>) => {
    const alternatives = [
      ...(imageServicesAllowed ? [closedObject({ stepId, prompt: { type: 'string' }, requirementIds: ids }, ['stepId', 'prompt', 'requirementIds'])] : []),
      ...(regionChain.localExperiment ? [closedObject({ stepId, program: { type: 'string', minLength: 1, maxLength: GENERAL_IMAGE_LIMITS.maxProgramCharacters }, requirementIds: ids }, ['stepId', 'program', 'requirementIds'])] : []),
    ];
    const empty = { type: 'null' };
    return alternatives.length ? { anyOf: [...alternatives, empty] } : empty;
  };
  const chain = closedObject({
    kind: { type: 'string', enum: ['chain'] },
    steps: { type: 'array', minItems: 1, maxItems: regionChain.maxSteps, items: closedObject({
      id: stepId, operation: { anyOf: chainOperations }, minCoverage: fraction, maxCoverage: fraction,
      minScore: { ...fraction, type: ['number', 'null'] }, scoreKind: { anyOf: [{ type: 'string', enum: ['predicted-iou', 'detector-confidence'] }, { type: 'null' }] },
    }, ['id', 'operation', 'minCoverage', 'maxCoverage', 'minScore', 'scoreKind']) },
    edit: chainAction(nullableRequirementIds),
    explanation: { type: 'string' },
  }, ['kind', 'steps', 'edit', 'explanation']);
  const fallback = closedObject({ modelId: { type: 'string', pattern: '^[A-Za-z0-9_.-]{1,80}$' }, prompt: geometricUnlabelledRef }, ['modelId', 'prompt']);
  const textSegment = closedObject({ kind: { type: 'string', enum: ['segment'] }, sourceAssetId: segmentSource, modelId: { type: 'string', pattern: '^[A-Za-z0-9_.-]{1,80}$' }, prompt: textPrompt }, ['kind', 'sourceAssetId', 'modelId', 'prompt']);
  const regionVariants = [
    closedObject({ kind: { type: 'string', enum: ['region'] }, operation: regionOperation, explanation: { type: 'string' }, zeroMatchFallback: { type: 'null' }, requirementIds: nullableRequirementIds }, ['kind', 'operation', 'explanation', 'zeroMatchFallback', 'requirementIds']),
    closedObject({ kind: { type: 'string', enum: ['region'] }, operation: textSegment, explanation: { type: 'string' }, zeroMatchFallback: fallback, requirementIds: nullableRequirementIds }, ['kind', 'operation', 'explanation', 'zeroMatchFallback', 'requirementIds']),
  ];
  const initialRegions = [
    closedObject({ kind: { type: 'string', enum: ['region'] }, operation: regionOperation, explanation: { type: 'string' }, zeroMatchFallback: { type: 'null' } }, ['kind', 'operation', 'explanation', 'zeroMatchFallback']),
    closedObject({ kind: { type: 'string', enum: ['region'] }, operation: textSegment, explanation: { type: 'string' }, zeroMatchFallback: fallback }, ['kind', 'operation', 'explanation', 'zeroMatchFallback']),
  ];
  const compositionRegionId = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$', description: 'An existing admitted task-local region handle.' };
  const compositionName = { type: 'string', minLength: 1, maxLength: 80, pattern: '\\S', description: 'A nonblank name for the editable layer, at most 80 characters.' };
  const compositionPosition = { type: 'number', minimum: -4_194_304, maximum: 4_194_304, description: 'Position in source pixels.' };
  const adjustmentValues = (properties: Record<string, unknown>) => closedObject(properties, Object.keys(properties));
  const maskedAdjustment = (adjustment: string, values: Record<string, unknown>) => ({ ...closedObject({ kind: { type: 'string', enum: ['masked-adjustment'] }, regionId: compositionRegionId, adjustment: { type: 'string', enum: [adjustment] }, values: adjustmentValues(values), name: compositionName }, ['kind', 'regionId', 'adjustment', 'values', 'name']), description: 'Add an editable adjustment layer masked by the admitted region.' });
  const tonalBalance = { type: 'array', description: 'Ordered [shadows, midtones, highlights]. Negative values add cyan, magenta or yellow; positive values add red, green or blue for the corresponding axis.', minItems: 3, maxItems: 3, items: { type: 'number', minimum: -1, maximum: 1 } };
  const composition = { anyOf: [
    maskedAdjustment('color-balance', { cyanRed: tonalBalance, magentaGreen: tonalBalance, yellowBlue: tonalBalance, preserveLuminosity: { type: 'boolean', enum: [true] } }),
    maskedAdjustment('hue-saturation', { hue: { type: 'array', description: 'GIMP_ALGORITHMS.md 3.2 order: [master, red, yellow, green, cyan, blue, magenta]. Values are normalized; -1 and 1 mean -180 and 180 degrees.', minItems: 7, maxItems: 7, items: { type: 'number', minimum: -1, maximum: 1 } }, saturation: { type: 'array', description: 'GIMP_ALGORITHMS.md 3.2 order: [master, red, yellow, green, cyan, blue, magenta]. Values are normalized.', minItems: 7, maxItems: 7, items: { type: 'number', minimum: -1, maximum: 1 } }, lightness: { type: 'array', description: 'GIMP_ALGORITHMS.md 3.2 order: [master, red, yellow, green, cyan, blue, magenta]. Values are normalized.', minItems: 7, maxItems: 7, items: { type: 'number', minimum: -1, maximum: 1 } }, overlap: { type: 'number', minimum: 0, maximum: 1 } }),
    maskedAdjustment('brightness-contrast', { brightness: { type: 'number', minimum: -1, maximum: 1 }, contrast: { type: 'number', minimum: -1, maximum: 1 } }),
    maskedAdjustment('gaussian-blur', { stdDevX: { type: 'number', description: 'Gaussian standard deviation in source pixels on the horizontal axis.', minimum: 0, maximum: 300 }, stdDevY: { type: 'number', description: 'Gaussian standard deviation in source pixels on the vertical axis.', minimum: 0, maximum: 300 } }),
    { ...closedObject({ kind: { type: 'string', enum: ['source-cutout'] }, regionId: compositionRegionId, name: compositionName }, ['kind', 'regionId', 'name']), description: 'Create a masked editable source duplicate that preserves the existing scene.' },
    { ...closedObject({ kind: { type: 'string', enum: ['text-behind-subject'] }, regionId: compositionRegionId, text: { type: 'string', minLength: 1, maxLength: 500, pattern: '\\S', description: 'Nonblank content for a new editable text layer, at most 500 characters.' }, color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', description: 'Opaque sRGB text color in #RRGGBB form.' }, fontSize: { type: 'number', minimum: 6, maximum: 512, description: 'Text size in source pixels.' }, x: compositionPosition, y: compositionPosition, name: compositionName }, ['kind', 'regionId', 'text', 'color', 'fontSize', 'x', 'y', 'name']), description: 'Create new editable text behind the admitted subject with a separate masked foreground cutout.' },
    { ...closedObject({ kind: { type: 'string', enum: ['layer-transform'] }, regionId: compositionRegionId, x: compositionPosition, y: compositionPosition, scale: { type: 'number', minimum: 0.01, maximum: 100, description: 'Uniform scale multiplier for the isolated source cutout.' }, rotation: { type: 'number', minimum: -360, maximum: 360, description: 'Rotation in degrees.' }, name: compositionName }, ['kind', 'regionId', 'x', 'y', 'scale', 'rotation', 'name']), description: 'Isolate a masked source cutout on transparency with editable position, scale and rotation.' },
  ] };
  const methods = generalImageMethodSchemas(composition, nullableRequirementIds, imageServicesAllowed, methodRegionPreparationAllowed, methodPreparedReferenceAllowed, methodSupportSetAllowed);
  const compose = closedObject({ kind: { type: 'string', enum: ['compose'] }, plan: composition, explanation: { type: 'string' }, requirementIds: nullableRequirementIds }, ['kind', 'plan', 'explanation', 'requirementIds']);
  const methodRequirement = closedObject({ kind: { type: 'string', enum: ['method-tested', 'method-reused'] }, visualRequirementIndexes: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'integer', minimum: 0, maximum: 5 } } }, ['kind', 'visualRequirementIndexes']);
  const initialChain = closedObject({
    kind: { type: 'string', enum: ['chain'] },
    steps: chain.properties.steps,
    edit: chainAction({ type: 'null' }),
    explanation: { type: 'string' },
  }, ['kind', 'steps', 'edit', 'explanation']);
  const initialAction = { anyOf: [{ type: 'null' }, ...(regionsAllowed ? initialRegions : []), ...(regionChain.maxSteps > 0 ? [initialChain] : []), methods[2]] };
  const plan = closedObject({ kind: { type: 'string', enum: ['plan'] }, requirements: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'string' } }, methodRequirements: { type: 'array', maxItems: 2, items: methodRequirement }, summary: { type: 'string' }, initialAction }, ['kind', 'requirements', 'methodRequirements', 'summary', 'initialAction']);
  const planWithDifficulty = closedObject({ ...plan.properties, difficulty: { type: 'string', enum: ['easy', 'hard'] } }, [...plan.required, 'difficulty']);
  const experiment = closedObject({ kind: { type: 'string', enum: ['experiment'] }, program: { type: 'string' }, explanation: { type: 'string' }, targetRegionId: { type: ['string', 'null'], pattern: '^[A-Za-z0-9_-]{1,80}$' }, requirementIds: nullableRequirementIds }, ['kind', 'program', 'explanation', 'targetRegionId', 'requirementIds']);
  const localRepairExperiment = closedObject({ ...experiment.properties, input: { type: 'string', enum: ['repair-integration'] }, targetRegionId: { type: 'null' } }, [...experiment.required, 'input']);
  const localRepairScopedExperiment = closedObject({ ...localRepairExperiment.properties, repairScope: { type: 'string', enum: ['finding-boxes', 'full-mask'] } }, [...localRepairExperiment.required, 'repairScope']);
  const localRepairRegionMaskField = { maskRegionIds: { type: 'array', minItems: 1, maxItems: Math.max(1, localRepairRegionMaskCap), items: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' } } };
  const localRepairRegionMaskExperiment = closedObject({ ...localRepairExperiment.properties, ...localRepairRegionMaskField }, [...localRepairExperiment.required, 'maskRegionIds']);
  const localRepairScopedRegionMaskExperiment = closedObject({ ...localRepairScopedExperiment.properties, ...localRepairRegionMaskField }, [...localRepairScopedExperiment.required, 'maskRegionIds']);
  const currentRegionExperiment = closedObject({ ...experiment.properties, input: { type: 'string', enum: [GENERAL_IMAGE_CURRENT_ASSET_ID] }, targetRegionId: ASSET_ID }, [...experiment.required, 'input']);
  const regionMaskExperiment = closedObject({ ...experiment.properties, targetRegionId: { type: 'null' }, maskRegionIds: { type: 'array', minItems: 1, maxItems: Math.max(1, regionMaskCapacity), items: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' } } }, [...experiment.required, 'maskRegionIds']);
  const imageVariants = closedObject({ kind: { type: 'string', enum: ['image-edit-variants'] }, sourceAssetId: { type: 'string', enum: ['source'] }, maskAssetId: variantsMask === null ? { type: 'null' } : { type: 'string', enum: [variantsMask] }, variants: { type: 'array', minItems: 2, maxItems: variantsMax, items: closedObject({ prompt: { type: 'string', minLength: 1, maxLength: 4000 }, explanation: { type: 'string', minLength: 1, maxLength: 4000 } }, ['prompt', 'explanation']) }, explanation: { type: 'string', minLength: 1, maxLength: 4000 }, requirementIds: nullableRequirementIds }, ['kind', 'sourceAssetId', 'maskAssetId', 'variants', 'explanation', 'requirementIds']);
  const imageEdit = closedObject({ kind: { type: 'string', enum: ['image-edit'] }, prompt: { type: 'string' }, sourceAssetId: { type: 'string' }, maskAssetId: { type: ['string', 'null'] }, explanation: { type: 'string' }, targetRegionId: { type: ['string', 'null'], pattern: '^[A-Za-z0-9_-]{1,80}$' }, requirementIds: nullableRequirementIds }, ['kind', 'prompt', 'sourceAssetId', 'maskAssetId', 'explanation', 'targetRegionId', 'requirementIds']);
  const question = closedObject({ kind: { type: 'string', enum: ['question'] }, question: { type: 'string' }, options: { type: 'array', items: { type: 'string' }, maxItems: 4 } }, ['kind', 'question', 'options']);
  const finish = closedObject({ kind: { type: 'string', enum: ['finish'] }, outcome: { type: 'string', enum: ['complete', 'partial', 'unsupported'] }, summary: { type: 'string' }, unmet: { type: 'array', items: { type: 'string' }, maxItems: 12 } }, ['kind', 'outcome', 'summary', 'unmet']);
  const unsupported = closedObject({ kind: { type: 'string', enum: ['finish'] }, outcome: { type: 'string', enum: ['unsupported'] }, summary: { type: 'string' }, unmet: { type: 'array', items: { type: 'string' }, maxItems: 12 } }, ['kind', 'outcome', 'summary', 'unmet']);
  const comparisonText = { type: 'string', minLength: 1, maxLength: 400 };
  const sourceComparison = closedObject({ ...(preservationChecks.length ? { preservationChecks: criticPreservationSchema(preservationChecks) } : {}), ...(qualityContext ? { localizedEvidence: localizedEvidenceSchema(currentRequirementIds) } : {}), revision: { type: 'string', enum: ['source-comparison-v2'] }, reviewScope: { type: 'string', enum: ['individual-item', 'sheet-triage', 'unclear'] }, edgeEvidence: { type: 'string', enum: ['sufficient', 'insufficient', 'not-applicable'] }, requirements: { type: 'array', minItems: currentRequirementIds.length, maxItems: currentRequirementIds.length, items: closedObject({ requirementId: { type: 'string', enum: currentRequirementIds }, sourceObservation: comparisonText, candidateObservation: comparisonText, result: { type: 'string', enum: ['met', 'unmet', 'unclear'] } }, ['requirementId', 'sourceObservation', 'candidateObservation', 'result']) }, preservation: closedObject({ sourceLandmarks: { type: 'array', minItems: 1, maxItems: 6, items: comparisonText }, candidateDifferences: { type: 'array', minItems: 1, maxItems: 6, items: comparisonText }, result: { type: 'string', enum: ['preserved', 'regressed', 'unclear', 'not-applicable'] } }, ['sourceLandmarks', 'candidateDifferences', 'result']) }, ['revision', 'reviewScope', 'edgeEvidence', 'requirements', 'preservation', ...(qualityContext ? ['localizedEvidence'] : []), ...(preservationChecks.length ? ['preservationChecks'] : [])]);
  const currentImageEdit = closedObject({ kind: { type: 'string', enum: ['image-edit'] }, prompt: { type: 'string' }, sourceAssetId: { type: 'string', enum: [GENERAL_IMAGE_CURRENT_ASSET_ID] }, maskAssetId: { type: ['string', 'null'] }, explanation: { type: 'string' }, targetRegionId: { type: 'null' }, requirementIds: nullableRequirementIds }, ['kind', 'prompt', 'sourceAssetId', 'maskAssetId', 'explanation', 'targetRegionId', 'requirementIds']);
  const repairImageEdit = closedObject({ kind: { type: 'string', enum: ['image-edit'] }, prompt: { type: 'string' }, sourceAssetId: { type: 'string', enum: [GENERAL_IMAGE_REPAIR_ASSET_ID] }, maskAssetId: { type: ['string', 'null'] }, explanation: { type: 'string' }, targetRegionId: { type: 'null' }, requirementIds: nullableRequirementIds }, ['kind', 'prompt', 'sourceAssetId', 'maskAssetId', 'explanation', 'targetRegionId', 'requirementIds']);
  const branchCheck = branchInspectionPairs === undefined ? null : closedObject({
    confidence: { type: 'string', enum: GENERAL_IMAGE_QUALITY_CONFIDENCES },
    cropObservations: { type: 'array', maxItems: branchInspectionPairs, items: comparisonText },
  }, ['confidence', 'cropObservations']);
  const critique = closedObject({ ...(role === 'critic' ? { sourceComparison } : {}), ...(branchCheck ? { branchCheck } : {}), kind: { type: 'string', enum: ['critique'] }, verdict: { type: 'string', enum: ['accept', 'revise', 'reject', 'uncertain'] }, uncertainReason: { type: ['string', 'null'], enum: ['insufficient-evidence', 'ambiguous-result', null] }, summary: { type: 'string' }, issues: { type: 'array', items: { type: 'string' }, maxItems: 12 }, metRequirementIds: nullableRequirementIds, unmetRequirementIds: nullableRequirementIds }, [...(role === 'critic' ? ['sourceComparison'] : []), ...(branchCheck ? ['branchCheck'] : []), 'kind', 'verdict', 'uncertainReason', 'summary', 'issues', 'metRequirementIds', 'unmetRequirementIds']);
  const multiPlanProposal = multiPlan ? (() => {
    const targetRegionId = multiPlan.targetRegionIds.length === 0 ? { type: 'null' } : {
      type: multiPlan.useTaskMask ? ['string', 'null'] : 'string',
      enum: [...multiPlan.targetRegionIds, ...(multiPlan.useTaskMask ? [null] : [])],
    };
    const action = closedObject({
      kind: { type: 'string', enum: ['experiment'] },
      program: { type: 'string', minLength: 1, maxLength: multiPlan.maxProgramCharacters },
      explanation: { type: 'string', minLength: 1, maxLength: 4000 },
      targetRegionId,
      requirementIds: {
        type: ['array', 'null'],
        maxItems: currentRequirementIds.length ? GENERAL_IMAGE_LIMITS.maxRequirements : 0,
        items: { type: 'string', ...(currentRequirementIds.length ? { enum: currentRequirementIds } : {}) },
      },
      maskRegionIds: multiPlan.maxAuxiliaryMasks === 0 ? { type: 'null' } : {
        type: ['array', 'null'],
        minItems: 1,
        maxItems: multiPlan.maxAuxiliaryMasks,
        items: { type: 'string', enum: multiPlan.auxiliaryRegionIds },
      },
    }, ['kind', 'program', 'explanation', 'targetRegionId', 'requirementIds', 'maskRegionIds']);
    return closedObject({
      kind: { type: 'string', enum: ['multi-plan'] },
      explanation: { type: 'string', minLength: 1, maxLength: 4000 },
      plans: {
        type: 'array',
        minItems: multiPlan.minPlans,
        maxItems: multiPlan.maxPlans,
        items: closedObject({
          id: ASSET_ID,
          strategy: { type: 'string', minLength: 1, maxLength: GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxStrategyCharacters },
          base: { type: 'string', enum: ['source'] },
          helpers: { type: 'array', maxItems: GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxHelpersPerBranch, items: { type: 'string', pattern: '^[a-zA-Z0-9_.-]{1,64}$' } },
          action,
        }, ['id', 'strategy', 'base', 'helpers', 'action']),
      },
    }, ['kind', 'explanation', 'plans']);
  })() : null;
  const batchLabels = batchReview ? batchReview.candidates.map(candidate => candidate.label) : [];
  const batchInspect = batchReview && inspectableIds.length > 0 ? closedObject({
    ...inspect.properties,
    shortlist: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string', enum: batchLabels } },
  }, [...inspect.required, 'shortlist']) : null;
  const batchFindingSchema = closedObject({
    requirementId: { type: 'string', enum: currentRequirementIds },
    bbox: closedObject({ x: { type: 'number', minimum: 0, maximum: 1 }, y: { type: 'number', minimum: 0, maximum: 1 }, width: { type: 'number', exclusiveMinimum: 0, maximum: 1 }, height: { type: 'number', exclusiveMinimum: 0, maximum: 1 } }, ['x', 'y', 'width', 'height']),
    category: { type: 'string', enum: GENERAL_IMAGE_QUALITY_CATEGORIES },
    sourceObservation: comparisonText,
    candidateObservation: comparisonText,
    origin: { type: 'string', enum: GENERAL_IMAGE_QUALITY_ORIGINS },
    disposition: { type: 'string', enum: GENERAL_IMAGE_QUALITY_DISPOSITIONS },
    severity: { type: 'string', enum: GENERAL_IMAGE_QUALITY_SEVERITIES },
    confidence: { type: 'string', enum: GENERAL_IMAGE_QUALITY_CONFIDENCES },
    suggestedIntervention: { type: 'string', enum: GENERAL_IMAGE_QUALITY_INTERVENTIONS },
  }, ['requirementId', 'bbox', 'category', 'sourceObservation', 'candidateObservation', 'origin', 'disposition', 'severity', 'confidence', 'suggestedIntervention']);
  const batchCritique = batchReview ? closedObject({
    kind: { type: 'string', enum: ['batch-critique'] },
    ranking: { type: 'array', minItems: batchLabels.length, maxItems: batchLabels.length, items: { type: 'string', enum: batchLabels } },
    winnerLabel: { type: 'string', enum: batchLabels },
    summary: { type: 'string', minLength: 1, maxLength: 4000 },
    candidates: {
      type: 'array',
      minItems: batchLabels.length,
      maxItems: batchLabels.length,
      items: closedObject({
        label: { type: 'string', enum: batchLabels },
        verdict: { type: 'string', enum: ['accept', 'revise', 'reject', 'uncertain'] },
        uncertainReason: { type: ['string', 'null'], enum: ['insufficient-evidence', 'ambiguous-result', null] },
        summary: comparisonText,
        issues: { type: 'array', maxItems: 8, items: comparisonText },
        metRequirementIds: nullableRequirementIds,
        unmetRequirementIds: nullableRequirementIds,
        findings: { type: 'array', maxItems: GENERAL_IMAGE_MULTI_PLAN_LIMITS.maxFindingsPerCandidate, items: batchFindingSchema },
      }, ['label', 'verdict', 'uncertainReason', 'summary', 'issues', 'metRequirementIds', 'unmetRequirementIds', 'findings']),
    },
  }, ['kind', 'ranking', 'winnerLabel', 'summary', 'candidates']) : null;
  const choices = role === 'critic' ? [...(batchCritique ? [batchCritique, ...(batchInspect ? [batchInspect] : [])] : [critique, ...(inspectableIds.length ? [inspect] : [])])] : reconciliation.length ? [...reconciliation, question, unsupported] : planRequired ? [plan, ...(planDifficultyAllowed ? [planWithDifficulty] : []), question, unsupported] : [...(planAllowed ? [plan, ...(planDifficultyAllowed ? [planWithDifficulty] : [])] : []), ...(regionsAllowed ? regionVariants : []), ...(regionChain.maxSteps > 0 ? [chain] : []), ...(multiPlanProposal ? [multiPlanProposal] : []), compose, ...nativeAdjustmentSchemas(composition, nativeAdjustment, currentRequirementIds), experiment, ...(regionMaskCapacity > 0 ? [regionMaskExperiment] : []), ...(localRepairAllowed ? [localRepairExperiment, localRepairScopedExperiment, ...(localRepairRegionMaskCap > 0 ? [localRepairRegionMaskExperiment, localRepairScopedRegionMaskExperiment] : [])] : []), ...(currentRegionIds?.length ? [currentRegionExperiment] : []), ...diagnostics, ...(expertAuthor ? methods : methods.slice(1)), ...(variantsMax >= 2 ? [imageVariants] : []), ...(imageServicesAllowed ? [imageEdit, ...(currentAllowed ? [currentImageEdit, ...(originalReferenceTargets.includes(GENERAL_IMAGE_CURRENT_ASSET_ID) ? [originalReferenceSchema(currentImageEdit)] : [])] : []), ...(repairAllowed ? [repairImageEdit, ...(originalReferenceTargets.includes(GENERAL_IMAGE_REPAIR_ASSET_ID) ? [originalReferenceSchema(repairImageEdit)] : [])] : [])] : []), ...(inspectableIds.length ? [inspect] : []), question, finish];
  const forecastStop = closedObject({
    kind: { type: 'string', enum: ['round-forecast'] },
    decision: { type: 'string', enum: ['stop'] },
    reason: comparisonText,
  }, ['kind', 'decision', 'reason']);
  const enumFirst = (field: unknown): unknown => isRecord(field) && Array.isArray(field.enum) ? field.enum[0] : undefined;
  const actionFitsBase = (properties: Record<string, unknown>, base: GeneralImageContinuationBase) => {
    const kind = enumFirst(properties.kind);
    const input = enumFirst(properties.input) ?? enumFirst(properties.sourceAssetId) ?? enumFirst(properties.base);
    if (input === GENERAL_IMAGE_CURRENT_ASSET_ID) return base === 'CURRENT';
    if (input === GENERAL_IMAGE_REPAIR_ASSET_ID || input === 'repair-integration') return base === 'REPAIR';
    return base === 'ORIGINAL' || (base === 'previous-candidate' && (kind === 'experiment' || kind === 'multi-plan'));
  };
  const actionIncluded = (choice: unknown, base: GeneralImageContinuationBase) => {
    if (!isRecord(choice) || !isRecord(choice.properties)) return false;
    const kind = enumFirst(choice.properties.kind);
    return isGeneralImageContinuationAction(kind) && actionFitsBase(choice.properties, base)
      && !generalImageContinuationRefusal(actionAdmission, base, kind);
  };
  const ordinaryChoices = actionAdmission && !roundForecast ? choices.filter(choice => {
    if (!isRecord(choice.properties) || !isGeneralImageContinuationAction(enumFirst(choice.properties.kind))) return true;
    return actionAdmission.bases.some(base => actionIncluded(choice, base));
  }) : choices;
  const forecastActions = choices.filter(choice => choice !== finish && choice !== unsupported);
  const continuationBases = roundForecast?.admission?.bases ?? [undefined];
  const forecastChoices = roundForecast ? [
    forecastStop,
    ...(roundForecast.maxAdditionalRounds === 0 || roundForecast.openFindingIds.length === 0 ? [] : continuationBases.flatMap(base => {
      const actions = base === undefined ? forecastActions : forecastActions.filter(choice => actionIncluded(choice, base));
      if (actions.length === 0) return [];
      return [closedObject({
        kind: { type: 'string', enum: ['round-forecast'] },
        decision: { type: 'string', enum: ['continue'] },
        reason: comparisonText,
        findingIds: { type: 'array', minItems: 1, maxItems: 12, items: { type: 'string', enum: roundForecast.openFindingIds } },
        additionalRounds: { type: 'integer', minimum: 1, maximum: roundForecast.maxAdditionalRounds },
        ...(base === undefined ? {} : { base: { type: 'string', enum: [base] } }),
        action: { anyOf: actions },
      }, ['kind', 'decision', 'reason', 'findingIds', 'additionalRounds', 'action', ...(base === undefined ? [] : ['base'])])];
    })),
  ] : null;
  return {
    type: 'object',
    additionalProperties: false,
    ...(role === 'planner' && regionsAllowed ? { $defs: { geometricRegionPrompt: geometric, geometricUnlabelledRegionPrompt: geometricUnlabelled } } : {}),
    properties: { proposal: { anyOf: forecastChoices ?? ordinaryChoices } },
    required: ['proposal'],
  };
}

function requestMetadata(request: GeneralImageModelRequest, pythonTools: GeneralImageQualifiedPythonTools | null): { readonly stable: string; readonly turn: string } {
  const critic = request.role === 'critic';
  const observations = critic
    ? []
    : request.shareEvidence
      ? request.observations
      : request.observations.filter(observation => 'diagnostic' in observation);
  const requirements = critic
    ? request.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(({ id, text }) => ({ id, text }))
    : request.requirements;
  const repair = repairInputContext(request);
  const localRepair = localRepairInputContext(request);
  const currentRegions = currentRegionInputContext(request);
  const quality = qualityReviewContext(request);
  const boundaryReview = quality && request.role === 'critic' && request.shareEvidence ? getVerifiedMaskBoundaryReview(request) : null;
  const partialReview = quality && request.role === 'critic' && request.shareEvidence ? getVerifiedPartialApplicationReview(request) : null;
  const overlayPlateReview = request.role === 'critic' && request.shareEvidence ? getVerifiedOverlayPlateReview(request) : null;
  const overlayInspection = evaluateOverlayTextPlateInspection(request, quality, overlayPlateReview);
  const overlayPlateMetadata = overlayInspection?.overlayPlateReview ? {
    schema: overlayInspection.overlayPlateReview.schema,
    platesRecovered: overlayInspection.overlayPlateReview.platesRecovered,
    restoreApplied: overlayInspection.overlayPlateReview.restoreApplied,
    hasDropShadow: overlayInspection.overlayPlateReview.hasDropShadow,
    uncoveredCount: overlayInspection.uncoveredPlates.length,
    plates: overlayInspection.plates.map(plate => ({
      bbox: plate.bbox,
      normalizedBbox: plate.normalizedBbox,
      coveredByNativeView: plate.coveredByNativeView,
      recommendedViewIds: plate.recommendedViewIds,
    })),
    ...(overlayInspection.flatPanels.length > 0 ? {
      uncoveredFlatPanelCount: overlayInspection.uncoveredFlatPanels.length,
      flatPanels: overlayInspection.flatPanels.map(panel => ({
        bbox: panel.bbox,
        normalizedBbox: panel.normalizedBbox,
        coveredBy2xZoomView: panel.coveredByNativeView,
        recommendedViewIds: panel.recommendedViewIds,
      })),
    } : {}),
  } : null;
  const continuation=continuationReviewContext(request);
  const revision = criteriaRevisionContext(request);
  const multiPlan = multiPlanPlanning(request);
  const batchReview = batchReviewContext(request);
  const common = {
    ...(imageVariantsPlanning(request) ? { imageVariants: imageVariantsPlanning(request) } : {}),
    ...(multiPlan ? { multiPlan } : {}),
    ...(batchReview ? { batchReview } : {}),
    ...(revision ? { criteriaRevision: revision } : {}),
    taskId: request.taskId, role: request.role, goal: request.goal, assets: request.assets,
    ...diagnosticRasterMetadata(request),
    ...diagnosticCandidateMetadata(request),
    ...maskCoverageMetadata(request),
    ...originalReferenceMetadata(request, workingInputAllowed(request), repair !== null),
    requirements, step: request.step, planAllowed: request.planAllowed, ...(critic ? {} : { planRequired: request.planRequired ?? false }),
    previewSharing: request.shareEvidence && request.previews.some(preview => (preview.assetId !== GENERAL_IMAGE_CURRENT_ASSET_ID || currentRegionInputContext(request) !== null || workingInputAllowed(request)) && (preview.assetId !== GENERAL_IMAGE_REPAIR_ASSET_ID || repair !== null || localRepair !== null) && (preview.assetId !== GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID || localRepair?.parentAssetId === GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID)), shareEvidence: request.shareEvidence,
    remainingInspections: request.remainingInspections, inspectionAssetIds: inspectionAssetIds(request), userDirections: request.userDirections,
    regionCapabilities: request.regionCapabilities ?? [],
    regions: request.shareEvidence ? request.regions ?? [] : [],
  };
  const nativeAdjustment = nativeAdjustmentMetadata(nativeAdjustmentPlanning(request));
  const composition = critic && request.shareEvidence ? request.browserCompositionEvidence : undefined;
  const browserCompositionEvidence = composition ? { kind: composition.kind, sourceSha256: composition.sourceSha256, candidateSha256: composition.candidateSha256, editable: composition.editable } : null;
  const geometrySummary = critic ? evaluateGeneralImageGeometryReview(request) : null;
  const targetChange = critic ? evaluateGeneralImageMinimumVisibleChange(request) : null;
  const groundingSource = critic && request.shareEvidence && classifyGeneralImageTaskIntent(request.goal, request.userDirections) === 'composite-grounding'
    ? request.assets.find(asset => asset.role === 'source') : undefined;
  // Project only pixel coordinates. The candidate report and any free-form claims stay outside the independent critic.
  const compositeInspection = groundingSource ? parseGeneralImageCollateralBoxes(request.feedback, 'composite').slice(0, 3)
    .filter(box => box.width > 0 && box.height > 0 && box.x + box.width <= groundingSource.width && box.y + box.height <= groundingSource.height) : [];
  const review = critic ? { ...common, ...(compositeInspection.length > 0 ? { compositeInspection } : {}), ...(boundaryReview ? { maskBoundaryReview: boundaryReview } : {}), ...(partialReview ? { partialApplicationReview: partialReview } : {}), ...(overlayPlateMetadata ? { overlayPlateReview: overlayPlateMetadata } : {}), ...(request.feedback === GENERAL_IMAGE_REDUNDANT_INSPECTION_FEEDBACK ? { inspectionNotice: GENERAL_IMAGE_REDUNDANT_INSPECTION_NOTICE } : request.feedback === GENERAL_IMAGE_FINAL_INSPECTION_FEEDBACK ? { inspectionNotice: GENERAL_IMAGE_FINAL_INSPECTION_NOTICE } : {}), ...(continuation?{continuationReview:{assetId:continuation.assetId,width:continuation.width,height:continuation.height,parentPixelDigest:continuation.parentPixelDigest,contextDigest:continuation.contextDigest,meaning:'actual working-input reference',sourceComparisonBasis:'original-to-result'}}:{}), ...(quality ? { qualityEvidence: { version: quality.version, viewSetDigest: quality.viewSetDigest, sourceWidth: quality.sourceWidth, sourceHeight: quality.sourceHeight, detailAvailability: quality.detailAvailability, views: quality.views, coverage: generalImageQualityCoverage(quality), ...(request.shareEvidence && request.verifiedFacts ? { verifiedFacts: request.verifiedFacts } : {}) } } : {}), ...(request.shareEvidence && request.verifiedFacts ? { verifiedFacts: request.verifiedFacts } : {}), browserMeasurement: request.browserMeasurement ?? null, browserRegionMeasurement: request.shareEvidence ? request.browserRegionMeasurement ?? null : null, ...(geometrySummary ? { geometrySummary } : {}), ...(targetChange ? { targetChangeSummary: targetChange } : {}), browserCompositionEvidence, journal: [], observations: [], previousProgram: null } : {
    ...common, ...(request.shareEvidence && request.verifiedFacts ? { verifiedFacts: request.verifiedFacts } : {}), ...(pythonTools ? { pythonTools: describeGeneralImagePythonTools(pythonTools) } : {}), ...(nativeAdjustment ? { nativeAdjustmentStep: nativeAdjustment, milestonePlanning: { goal: 'visible outcome', inputs: 'admitted existing inputs', result: 'checked candidate then explicit Keep', recipes: 'optional guidance', toolCalls: 'ordered and individually admitted' } } : {}), experimentContract: { context: { sourceAssetId: 'source' }, targetRegionMaskAssetId: 'mask', targetRegionMaskChannel: 3 }, journal: request.journal, feedback: request.feedback, remainingExperiments: request.remainingExperiments,
    ...(currentRegions !== null ? { currentRegionInput: { ...parseGeneralImageCurrentRegionInputCapability(request.currentRegionInput)!, sourceAssetId: GENERAL_IMAGE_CURRENT_ASSET_ID, pythonSource: 'accepted CURRENT with a CURRENT-bound target region', originalProtectionPreserved: true } } : {}),
    ...(localRepair ? { localRepairInput: { ...localRepair, accepted: false, incumbent: false } } : {}),
    ...(repair ? { repairInput: { ...repair, meaning: 'host-selected reviewed unsuccessful candidate', accepted: false, incumbent: false, usesOriginalTaskMask: true, footprint: 'actual parent support intersected with original task permission', originalAlphaPreserved: true } } : {}), imageServicesAllowed: request.imageServicesAllowed, observations, previousProgram: request.previousProgram, ...(request.remainingRegionOperations === undefined ? {} : { remainingRegionOperations: request.remainingRegionOperations }), ...(request.remainingMethodCreations === undefined ? {} : { remainingMethodCreations: request.remainingMethodCreations }), ...(request.remainingModelCalls === undefined ? {} : { remainingModelCalls: request.remainingModelCalls }), ...(request.modelCallCapacity === undefined ? {} : { modelCallCapacity: request.modelCallCapacity }), methods: request.methods ?? [], ...(request.methodRegionPreparation ? { methodRegionPreparation: request.methodRegionPreparation } : {}), ...(request.methodPreparedReference ? { methodPreparedReference: request.methodPreparedReference } : {}), ...(request.methodSupportSet ? { methodSupportSet: request.methodSupportSet } : {}), ...(workingInputAllowed(request) ? { imageEditInput: { sourceAssetId: GENERAL_IMAGE_CURRENT_ASSET_ID, meaning: 'host-resolved accepted working result', usesOriginalTaskMask: true } } : {}), methodLearning: parseGeneralImageMethodLearningProjection(request.methodLearning ?? [], request.methods ?? []) ?? [], loadedMethod: request.loadedMethod ?? null,
  };
  const plannerProgramBudget = !critic && request.remainingExperiments !== 0
    ? (() => {
        const budget = generalImageProgramCharacterBudget(request.previousProgram);
        const remainingForScript = budget.previousProgramPreludeCharacters !== undefined
          ? Math.max(0, budget.maxProgramCharacters - budget.previousProgramPreludeCharacters)
          : budget.maxProgramCharacters;
        return {
          maxProgramCharacters: budget.maxProgramCharacters,
          remainingProgramCharacters: remainingForScript,
          ...(budget.previousProgramCharacters !== undefined ? {
            previousProgramCharacters: budget.previousProgramCharacters,
            previousProgramHelpers: budget.previousProgramHelpers,
            previousProgramPreludeCharacters: budget.previousProgramPreludeCharacters,
            previousProgramRemainingCharacters: budget.previousProgramRemainingCharacters,
          } : {}),
        };
      })()
    : null;
  const plannerPythonInputs = !critic && request.remainingExperiments !== 0
    ? buildPlannerPythonInputsMetadata(request, localRepair, repair)
    : null;
  const metadata: Record<string, unknown> = critic
    ? review
    : {
        ...review,
        ...(plannerProgramBudget ? { programCharacterBudget: plannerProgramBudget } : {}),
        ...(plannerPythonInputs ? { pythonInputs: plannerPythonInputs } : {}),
        ...taskTime(request),
      };
  const stableKeys: readonly string[] = critic ? CRITIC_STABLE_KEYS : [...PLANNER_STATIC_KEYS, ...PLANNER_TASK_KEYS];
  const pick = (stable: boolean) => Object.fromEntries((stable ? stableKeys.filter(key => Object.hasOwn(metadata, key)) : Object.keys(metadata).filter(key => !stableKeys.includes(key))).map(key => [key, metadata[key]]));
  return { stable: JSON.stringify(pick(true)), turn: JSON.stringify(pick(false)) };
}

/** Exact per-turn Python `images` and `context` keys available to an experiment on this turn (placed in turnMetadata after the cached prefix). */
interface PlannerPythonInputsMetadata {
  readonly defaultImagesKeys: readonly string[];
  readonly repairIntegrationImagesKeys?: readonly string[];
  readonly repairIntegrationAvailable?: false;
  readonly optionalMaskRegionKeys?: readonly string[];
  readonly contextKeys: readonly string[];
  readonly openFindingBoxesItemKeys?: readonly string[];
}

function buildPlannerPythonInputsMetadata(
  request: GeneralImageModelRequest,
  localRepair: GeneralImageLocalRepairInputPlanningContext | null,
  repair: GeneralImageRepairInputPlanningContext | null,
): PlannerPythonInputsMetadata {
  const baseAssetKeys = [...request.assets.map(asset => asset.id), 'mask', 'verified_clean_mask'];
  const hasPreviousCandidate = request.previews.some(preview => preview.assetId === 'previous-candidate' && !preview.crop);
  const hasOpenFindings = priorOpenFindings(request).length > 0
    || (localRepair?.findings?.length ?? 0) > 0
    || (repair?.findings?.length ?? 0) > 0
    || /\bOpen repair finding boxes for images\[/.test(request.feedback);
  const defaultImagesKeys = [...new Set([
    ...baseAssetKeys,
    ...(hasPreviousCandidate ? ['previous-candidate'] : []),
    ...(hasOpenFindings ? ['finding_mask'] : []),
  ])];
  const repairIntegrationImagesKeys = localRepair
    ? [...new Set([
        ...baseAssetKeys,
        GENERAL_IMAGE_REPAIR_ASSET_ID,
        ...(localRepair.parentAssetId === GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID ? [GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID] : []),
        ...(hasOpenFindings ? ['finding_mask'] : []),
      ])]
    : null;
  const optionalMaskRegionKeys = regionMaskIds(request);
  return {
    defaultImagesKeys,
    ...(repairIntegrationImagesKeys !== null
      ? { repairIntegrationImagesKeys }
      : { repairIntegrationAvailable: false as const }),
    ...(optionalMaskRegionKeys.length > 0 ? { optionalMaskRegionKeys } : {}),
    contextKeys: ['sourceAssetId', 'openFindingBoxes'],
    openFindingBoxesItemKeys: ['x', 'y', 'width', 'height', 'severity', 'category', 'origin'],
  };
}

function plannerPythonInputsTurnGuidance(request: GeneralImageModelRequest): string {
  if (request.role !== 'planner' || request.remainingExperiments === 0) return '';
  return ' Exact per-turn Python inputs are listed in turnMetadata.pythonInputs: only index images[...] keys present in defaultImagesKeys (or repairIntegrationImagesKeys when repairIntegrationAvailable is not false; images["REPAIR"] is NOT present otherwise) and context[...] keys present in contextKeys. The alpha of images["mask"] is the effective approved area (full frame when unrestricted). images["verified_clean_mask"] has zero alpha if no verified-clean plates exist. context["openFindingBoxes"] is a tuple of dicts with keys x, y, width, height, severity, category, origin in working-image pixels, or an empty tuple.';
}

/** Remaining task time and the host's cycle estimate (added by the controller); last in the per-turn metadata part. */
function taskTime(request: GeneralImageModelRequest): { remainingTaskMs?: number; cycleEstimateMs?: number } {
  const { remainingTaskMs, cycleEstimateMs } = request as { remainingTaskMs?: unknown; cycleEstimateMs?: unknown };
  const ms = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  return { ...(ms(remainingTaskMs) ? { remainingTaskMs } : {}), ...(ms(cycleEstimateMs) ? { cycleEstimateMs } : {}) };
}
const END_GAME_GUIDANCE = ' Little task time remains: make exactly one bounded repair of the reviewed candidate\'s open findings (REPAIR or CURRENT input, or an image-edit bounded by the task mask or a targetRegionId when image calls remain), or finish honestly; do not start new localization or a new plan.';
/** Fewer than two cycles left with a reviewed candidate to repair: polish it rather than start over. */
function endGame(request: GeneralImageModelRequest, repairOffered: boolean): boolean {
  const { remainingTaskMs, cycleEstimateMs } = taskTime(request);
  return request.role === 'planner' && repairOffered && remainingTaskMs !== undefined && cycleEstimateMs !== undefined && remainingTaskMs < 2 * cycleEstimateMs;
}

// ── 7. Deterministic Facts and Source Comparison ─────────────────────────────
/**
 * The task-stable metadata part holds per-route constants, then task identity; every other key (per-turn state,
 * planner requirements whose list/statuses mutate after planning and reviews, per-capture digests and ids,
 * remaining task time) moves to the per-turn part after the previews so the cached prefix reaches past them.
 */
const PLANNER_STATIC_KEYS = ['role', 'pythonTools', 'regionCapabilities', 'experimentContract', 'methodRegionPreparation', 'methodPreparedReference', 'methodSupportSet'] as const;
const PLANNER_TASK_KEYS = ['taskId', 'goal', 'assets'] as const;
/** Critic constants (an empty journal, observations and program) and status-stripped requirements are stable; qualityEvidence carries the per-capture viewSetDigest and stays per-turn. */
const CRITIC_STABLE_KEYS = ['role', 'regionCapabilities', 'taskId', 'goal', 'assets', 'requirements', 'journal', 'observations', 'previousProgram'] as const;

const UNVERIFIED_DETERMINISTIC_FACT_RE = /\b(?:alpha|byte(?:-for-byte)?|outside[- ](?:the[- ])?(?:permission|permitted|allowed|submitted|mask)|dimension|resolution)\b[\s\S]*\b(?:cannot\s+be\s+(?:confirmed|verified|established)|not\s+(?:directly\s+)?(?:verifiable|observable|established|confirmable)|from\s+(?:the\s+)?(?:available\s+)?(?:visual|rendered|rgb)\s+(?:previews?|evidence|inspection)\s+alone)\b|\b(?:cannot\s+be\s+(?:confirmed|verified|established)|not\s+(?:directly\s+)?(?:verifiable|observable|established|confirmable))\b[\s\S]*\b(?:alpha|byte(?:-for-byte)?|outside[- ](?:the[- ])?(?:permission|permitted|allowed|submitted|mask)|dimension|resolution)\b/i;
const VISUAL_CLAUSE_AFFIRMED_RE = /\b(?:match(?:es)?|preserv(?:ed|es)|unchanged|aligned|intact|consistent|retained|remain(?:s)?|no\s+visible)\b/i;
const VISUAL_DEFECT_MENTIONED_RE = /\b(?:regressed|damaged|distorted|clipped|truncated|halo|seam|remnant|artifact|missing|altered|changed\s+visibly|visibly\s+changed)\b/i;

const PRESERVE_ALPHA_RE = /\b(?:preserv\w*|keep\w*|kept|retain\w*|maintain\w*|unchanged|intact|identical)\b[^.;]*\b(?:alpha|transparency)\b|\b(?:alpha|transparency)\b[^.;]*\b(?:preserv\w*|kept|retain\w*|maintain\w*|unchanged|intact|identical)\b/i;

/** Facts that decide a requirement wholly made of deterministic preservation vocabulary; null when any visual clause remains. */
function deterministicRequirementFacts(text: string, facts: GeneralImageVerifiedFacts): readonly boolean[] | null {
  const normalized = text.trim();
  const checksAlpha = /\b(?:source[- ]alpha|alpha[- ]channel|alpha[- ]bytes?|every\s+source\s+alpha)\b/i.test(normalized);
  const checksDims = /\b(?:dimensions?|width\s+and\s+height|image\s+size|canvas\s+size)\b/i.test(normalized);
  const checksOutside = facts.permissionMaskPresent && /\boutside\s+(?:the\s+)?(?:permission|permitted|allowed|submitted|editable)?\s*(?:mask|support|region|area)\b/i.test(normalized);
  if (!checksAlpha && !checksDims && !checksOutside) return null;
  const stripped = normalized
    .replace(/\b(?:preserve|keep|retain|maintain|leave|ensure|verify|all|every|exact|original|source|candidate|image|pixel|pixels|byte|bytes|channel|alpha|dimensions?|width|height|size|outside|the|permission|permitted|allowed|submitted|editable|mask|support|region|area|unchanged|identical|equal|intact|and|or)\b/gi, '')
    .replace(/[^a-zA-Z0-9]+/g, '');
  return stripped.length === 0 ? [...(checksAlpha ? [facts.sourceAlphaPreserved] : []), ...(checksDims ? [facts.dimensionsMatchSource] : []), ...(checksOutside ? [facts.outsidePermissionPreserved === true] : [])] : null;
}

/** Alpha decides only explicit preservation clauses; requested transparency changes remain visual judgments. */
function requirementDependsOnFailedFact(text: string, facts: GeneralImageVerifiedFacts): boolean {
  if (!facts.dimensionsMatchSource && /\b(?:dimensions?|width\s+and\s+height|image\s+size|canvas\s+size|framing|scale)\b/i.test(text)) return true;
  if (!facts.sourceAlphaPreserved && PRESERVE_ALPHA_RE.test(text)) return true;
  if (facts.outsidePermissionPreserved === false && /\b(?:outside|unmasked|protected|background|unchanged|preserve)\b/i.test(text)) return true;
  return false;
}

/** Negotiated localized evidence survives projection; unnegotiated comparison observations remain provider-private. */
function projectSourceComparison(value: unknown, request: GeneralImageModelRequest): unknown {
  if (!isRecord(value) || !isRecord(value.proposal) || value.proposal.kind !== 'critique') return value;
  const raw = value.proposal;
  const comparison = raw.sourceComparison;
  const checklist = criticPreservationChecks(request);
  const qualityContext = qualityReviewContext(request);
  const exact = (record: Record<string, unknown>, keys: readonly string[]) => Object.keys(record).length === keys.length && keys.every(key => Object.hasOwn(record, key));
  const text = (entry: unknown): entry is string => typeof entry === 'string' && entry.trim().length > 0 && entry.length <= 400;
  const texts = (entry: unknown): entry is string[] => Array.isArray(entry) && entry.length >= 1 && entry.length <= 6 && entry.every(text);
  const fail = (detail: string): never => { throw new GeneralImageModelTurnError('invalid-proposal', null, `critique ${detail}`); };
  if (!isRecord(comparison) || !exact(comparison, ['revision', 'reviewScope', 'edgeEvidence', 'requirements', 'preservation', ...(qualityContext ? ['localizedEvidence'] : []), ...(checklist.length ? ['preservationChecks'] : [])]) || comparison.revision !== 'source-comparison-v2' || typeof comparison.reviewScope !== 'string' || !['individual-item', 'sheet-triage', 'unclear'].includes(comparison.reviewScope) || typeof comparison.edgeEvidence !== 'string' || !['sufficient', 'insufficient', 'not-applicable'].includes(comparison.edgeEvidence) || !Array.isArray(comparison.requirements) || comparison.requirements.length !== request.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').length) return fail('sourceComparison envelope is malformed');
  const checks = checklist.length ? readCriticPreservationChecks(comparison.preservationChecks, checklist) : [];
  if (checks === null) return fail('sourceComparison.preservationChecks must report each check once with a concrete observation');
  const visualRequirements = request.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual');
  const expected = new Set(visualRequirements.map(requirement => requirement.id));
  const preservation = comparison.preservation;
  if (!isRecord(preservation) || !exact(preservation, ['sourceLandmarks', 'candidateDifferences', 'result']) || !texts(preservation.sourceLandmarks) || !texts(preservation.candidateDifferences) || typeof preservation.result !== 'string' || !['preserved', 'regressed', 'unclear', 'not-applicable'].includes(preservation.result)) return fail('sourceComparison.preservation is malformed');
  if (Object.hasOwn(raw, 'preservationChecks')) return fail('carries preservationChecks outside sourceComparison');
  if (Object.hasOwn(raw, 'qualityEvidence')) return fail('carries an unnegotiated qualityEvidence field');
  const partialReview: VerifiedPartialApplicationReview | null = qualityContext && request.role === 'critic' && request.shareEvidence ? getVerifiedPartialApplicationReview(request) : null;
  // The schema carries no per-capture values: the host digest replaces a null or absent one, and a model-supplied digest must match it.
  const evidence = comparison.localizedEvidence;
  if (qualityContext && isRecord(evidence) && evidence.viewSetDigest !== undefined && evidence.viewSetDigest !== null && evidence.viewSetDigest !== qualityContext.viewSetDigest) return fail('localizedEvidence envelope is malformed or names another view set');
  const paired = qualityContext?.views.some(view => qualityContext.views.some(peer => peer.role !== view.role && JSON.stringify(peer.sourceRect) === JSON.stringify(view.sourceRect))) ?? false;
  const minFindings = paired ? Math.min(GENERAL_IMAGE_QUALITY_EVIDENCE_LIMITS.findings, partialReview?.surfacedFindings.length ?? 0) : 0;
  if (minFindings > 0 && isRecord(evidence) && Array.isArray(evidence.findings) && evidence.findings.length < minFindings) return fail(`localizedEvidence lists ${evidence.findings.length} findings for ${minFindings} surfaced partial-application findings`);
  // Findings are advisory: an inadmissible finding is clamped or dropped instead of discarding the review.
  const sanitized = qualityContext ? sanitizeGeneralImageQualityEvidence(isRecord(evidence) ? { ...evidence, viewSetDigest: qualityContext.viewSetDigest } : evidence, qualityContext, request.requirements) : null;
  if (qualityContext && !sanitized) return fail('localizedEvidence envelope is malformed or names another view set');
  const localized = sanitized?.evidence ?? null;
  if (localized && !validateGeneralImageQualityEvidence(localized, qualityContext!, request.requirements)) return fail('localizedEvidence failed admission after sanitization');
  // A dropped defect still blocks fact reconciliation for its requirement.
  const blockingRequirementIds = new Set([...localized?.findings ?? [], ...(sanitized?.dropped ?? []).flatMap(entry => entry.finding ? [entry.finding] : [])].filter(finding => finding.disposition !== 'nonissue').map(finding => finding.requirementId));
  const overlaps = (left: GeneralImageQualityBox, right: GeneralImageQualityBox) => {
    const pad = 0.015;
    return left.x <= right.x + right.width + pad && left.x + left.width + pad >= right.x && left.y <= right.y + right.height + pad && left.y + left.height + pad >= right.y;
  };
  let surfacedUnaddressed = false;
  if (partialReview && partialReview.surfacedFindings.length > 0 && localized) {
    surfacedUnaddressed = partialReview.surfacedFindings.some(surfaced => !localized.findings.some(finding => overlaps(finding.bbox, surfaced.normalizedBbox)));
  }
  // Any localized finding at a prior open box disposes it, whatever its disposition; nonissue is a valid answer.
  const priorUndisposed = localized !== null && priorOpenFindings(request).some(prior => !localized.findings.some(finding => overlaps(finding.bbox, prior.bbox)));
  const facts = request.shareEvidence ? request.verifiedFacts ?? null : null;
  const hardFactFailed = facts !== null && (!facts.dimensionsMatchSource || facts.outsidePermissionPreserved === false);
  const factsPassed = facts !== null && !hardFactFailed && facts.sourceAlphaPreserved;
  const rawMet: string[] = [], rawUnmet: string[] = [], met: string[] = [], unmet: string[] = [], reconciledIds = new Set<string>(), failedFactIds = new Set<string>();
  let unclear = false;
  for (const row of comparison.requirements) {
    if (!isRecord(row) || !exact(row, ['requirementId', 'sourceObservation', 'candidateObservation', 'result']) || typeof row.requirementId !== 'string' || !expected.delete(row.requirementId) || !text(row.sourceObservation) || !text(row.candidateObservation) || typeof row.result !== 'string' || !['met', 'unmet', 'unclear'].includes(row.result)) return fail('a sourceComparison.requirements row is malformed, duplicated or unknown');
    if (row.result === 'met') rawMet.push(row.requirementId);
    else if (row.result === 'unmet') rawUnmet.push(row.requirementId);
    const reqInfo = visualRequirements.find(r => r.id === row.requirementId);
    const decided = facts && reqInfo ? deterministicRequirementFacts(reqInfo.text, facts) : null;
    if (facts && reqInfo && (decided !== null && !decided.every(Boolean) || requirementDependsOnFailedFact(reqInfo.text, facts))) failedFactIds.add(row.requirementId);
    const hasBlockingFinding = blockingRequirementIds.has(row.requirementId);
    const reconciledByFact = !failedFactIds.has(row.requirementId) && !hasBlockingFinding && reqInfo !== undefined && (
      decided !== null && decided.every(Boolean)
      || factsPassed && (row.result === 'unclear' || row.result === 'unmet') && UNVERIFIED_DETERMINISTIC_FACT_RE.test(row.candidateObservation) && VISUAL_CLAUSE_AFFIRMED_RE.test(row.candidateObservation) && !VISUAL_DEFECT_MENTIONED_RE.test(row.candidateObservation)
    );
    if (row.result === 'met' && !failedFactIds.has(row.requirementId) || reconciledByFact) {
      met.push(row.requirementId);
      if (row.result !== 'met') reconciledIds.add(row.requirementId);
    } else if (row.result === 'unmet' || failedFactIds.has(row.requirementId)) {
      unmet.push(row.requirementId);
    } else {
      unclear = true;
    }
  }
  if (expected.size) return fail(`sourceComparison.requirements omits [${[...expected].join(',')}]`);
  const proposedCheck = isRecord(raw.branchCheck) ? raw.branchCheck : null;
  if ((request.branchInspectionPairs === undefined) !== (raw.branchCheck === undefined)) return fail('carries the wrong branch check for this turn');
  const unresolvedSevere = sanitized?.dropped.some(entry => entry.finding && entry.finding.disposition !== 'nonissue'
    && (entry.finding.severity === 'major' || entry.finding.severity === 'critical'));
  const confirmedCheck = proposedCheck && (raw.verdict !== 'accept' || comparison.reviewScope !== 'individual-item'
    || comparison.edgeEvidence === 'insufficient' || priorUndisposed || surfacedUnaddressed || unresolvedSevere || checks.some(check => check.result !== 'pass'))
    ? { ...proposedCheck, confidence: 'low' }
    : proposedCheck;
  const canonicalFields = {
    ...Object.fromEntries(Object.entries(raw).filter(([key]) => key !== 'sourceComparison')),
    ...(confirmedCheck ? { branchCheck: confirmedCheck } : {}),
    ...(localized ? { qualityEvidence: localized } : {}),
  };
  // Parse before projection so malformed canonical fields cannot be rescued by observations.
  const parsed = parseGeneralImageProposalForRole(canonicalFields, 'critic');
  if (!parsed || parsed.kind !== 'critique') return fail('canonical critique fields do not parse');
  const canonical = { ...canonicalFields, ...(checks.length ? { preservationChecks: checks } : {}) };
  // A failed verified fact is final for every requirement it decides; the model cannot accept over it.
  if (facts && (hardFactFailed || failedFactIds.size > 0)) {
    const failedFactIssues: string[] = [];
    if (!facts.dimensionsMatchSource) failedFactIssues.push('Verified harness fact failed: candidate dimensions do not match source.');
    if (!facts.sourceAlphaPreserved) failedFactIssues.push('Verified harness fact failed: candidate modified source alpha bytes.');
    if (facts.outsidePermissionPreserved === false) failedFactIssues.push('Verified harness fact failed: candidate modified protected pixels outside the permission mask.');
    const forcedUnmet = [...new Set([...unmet, ...failedFactIds])];
    if (forcedUnmet.length === 0 && visualRequirements[0]) forcedUnmet.push(visualRequirements[0].id);
    const mergedIssues = [...parsed.issues, ...failedFactIssues.filter(msg => !parsed.issues.includes(msg))].slice(0, 12);
    return { ...value, proposal: { ...canonical, verdict: parsed.verdict === 'reject' ? 'reject' : 'revise', uncertainReason: null, summary: parsed.verdict === 'revise' || parsed.verdict === 'reject' ? parsed.summary : failedFactIssues[0]!, issues: mergedIssues, metRequirementIds: [], unmetRequirementIds: forcedUnmet } };
  }
  const failedChecks = checks.filter(check => check.result === 'fail');
  const unclearChecks = checks.filter(check => check.result === 'unclear');
  if (failedChecks.length > 0) {
    const details = failedChecks.map(({ id, observation }) => `${id}: ${observation}`);
    // Keep the remit complete when the model's requirement rows miss a defect its checklist identifies.
    // A reviewed repair needs both the defect and a partition of the visual requirements.
    const reviewMet = visualRequirements.filter(req => !unmet.includes(req.id) && (
      facts !== null && deterministicRequirementFacts(req.text, facts)?.every(Boolean) === true
      || unmet.length > 0 && preservation.result === 'preserved' && met.includes(req.id)
    )).map(req => req.id);
    const reviewUnmet = visualRequirements.filter(req => !reviewMet.includes(req.id)).map(req => req.id);
    return { ...value, proposal: { ...canonical, verdict: parsed.verdict === 'reject' ? 'reject' : 'revise', uncertainReason: null,
      summary: failedChecks[0]!.observation, issues: [...new Set([...details, ...parsed.issues])].slice(0, 12),
      metRequirementIds: reviewMet, unmetRequirementIds: reviewUnmet } };
  }
  if (unclearChecks.length > 0) {
    const details = unclearChecks.map(({ id, observation }) => `${id}: ${observation}`);
    return { ...value, proposal: { ...canonical, verdict: 'uncertain', uncertainReason: 'insufficient-evidence',
      summary: unclearChecks[0]!.observation, issues: [...new Set([...details, ...parsed.issues])].slice(0, 12),
      metRequirementIds: [], unmetRequirementIds: unmet } };
  }
  const sameIds = (actual: readonly string[] | undefined, wanted: readonly string[]) => actual !== undefined && actual.length === wanted.length && new Set(actual).size === actual.length && wanted.every(id => actual.includes(id));
  const coverage = qualityContext ? generalImageQualityCoverage(qualityContext) : null;
  const limitedEvidence = comparison.reviewScope !== 'individual-item' || comparison.edgeEvidence === 'insufficient' || coverage !== null && (!coverage.individualFullView);
  if (limitedEvidence) return { ...value, proposal: { ...canonical, verdict: 'uncertain', uncertainReason: 'insufficient-evidence', summary: parsed.verdict === 'uncertain' && parsed.uncertainReason === 'insufficient-evidence' ? parsed.summary : 'Source comparison does not establish sufficient visual evidence.', issues: parsed.issues, metRequirementIds: [], unmetRequirementIds: unmet } };
  // An accept that leaves a worker-surfaced partial-application finding unaddressed is not established.
  if (surfacedUnaddressed && parsed.verdict === 'accept') return { ...value, proposal: { ...canonical, verdict: 'uncertain', uncertainReason: 'insufficient-evidence', summary: 'Localized evidence does not address every surfaced partial-application finding.', issues: parsed.issues, metRequirementIds: [], unmetRequirementIds: unmet } };
  // An accept that silently drops a still-open finding from the prior review is not established (s01, s07: findings vanished between reviews).
  if (priorUndisposed && parsed.verdict === 'accept') return { ...value, proposal: { ...canonical, verdict: 'uncertain', uncertainReason: 'insufficient-evidence', summary: 'Localized evidence does not dispose every open finding from the prior review.', issues: parsed.issues, metRequirementIds: [], unmetRequirementIds: unmet } };
  // On overlay-text tasks the critic may not accept without inspecting at least one 100% view covering each recovered plate/label area.
  const overlayPlateReview = request.role === 'critic' && request.shareEvidence ? getVerifiedOverlayPlateReview(request) : null;
  const overlayInspection = evaluateOverlayTextPlateInspection(request, qualityContext, overlayPlateReview);
  if (overlayInspection && parsed.verdict === 'accept') {
    if (overlayInspection.uncoveredPlates.length > 0 || overlayInspection.missingAnyNativeView) {
      if (request.remainingInspections > 0 && inspectionAssetIds(request).length > 0) {
        return fail('overlay-text accept requires at least one 100% native view covering each recovered plate/label area');
      }
      return { ...value, proposal: { ...canonical, verdict: 'uncertain', uncertainReason: 'insufficient-evidence', summary: 'Overlay-text acceptance requires at least one 100% native view covering each recovered plate or label area.', issues: parsed.issues, metRequirementIds: [], unmetRequirementIds: unmet } };
    }
    if (overlayInspection.uncoveredFlatPanels.length > 0) {
      if (request.remainingInspections > 0 && inspectionAssetIds(request).length > 0) {
        return fail('overlay-text accept requires a 2x zoomed native crop covering each cleaned flat panel');
      }
      return { ...value, proposal: { ...canonical, verdict: 'uncertain', uncertainReason: 'insufficient-evidence', summary: 'Overlay-text acceptance requires a 2× zoomed crop covering each cleaned flat panel.', issues: parsed.issues, metRequirementIds: [], unmetRequirementIds: unmet } };
    }
    if (overlayInspection.plates.length > 0 && localized) {
      const plateVerifiedAtNative = (plate: EvaluatedOverlayPlateEntry) => localized.findings.some(finding =>
        finding.disposition === 'nonissue' && overlaps(finding.bbox, plate.normalizedBbox)
        && plate.coveringNativeViewPairs.some(([srcId, candId]) => finding.viewIds.includes(srcId) && finding.viewIds.includes(candId)),
      );
      if (overlayInspection.plates.some(plate => !plateVerifiedAtNative(plate))) {
        if (localized.findings.length < overlayInspection.plates.length) {
          return fail(`overlay-text accept lists ${localized.findings.length} localized findings for ${overlayInspection.plates.length} recovered plate/label areas`);
        }
        return { ...value, proposal: { ...canonical, verdict: 'uncertain', uncertainReason: 'insufficient-evidence', summary: 'Localized evidence must verify every recovered plate or label area using a covering 100% native view before accepting.', issues: parsed.issues, metRequirementIds: [], unmetRequirementIds: unmet } };
      }
    }
  }
  // On other fine-detail tasks (glass, edges, downsampled erase/recolor), the critic must inspect at least one 100%/200% native pair before accepting.
  const fineDetail = evaluateGeneralImageFineDetailInspection(request, overlayInspection);
  if (overlayInspection === null && fineDetail?.missingNativeView && parsed.verdict === 'accept' && preservation.result !== 'regressed' && preservation.result !== 'unclear') {
    if (request.remainingInspections > 0 && inspectionAssetIds(request).length > 0) {
      return fail(`fine-detail accept (${fineDetail.category}) requires at least one 100% native source/candidate view before accepting`);
    }
    return { ...value, proposal: { ...canonical, verdict: 'uncertain', uncertainReason: 'insufficient-evidence', summary: `Fine-detail acceptance (${fineDetail.category}) requires at least one 100% native source and candidate view.`, issues: parsed.issues, metRequirementIds: [], unmetRequirementIds: unmet } };
  }
  // Cross-grid and framing drafts are checked against explicit requested output dimensions instead of same-grid pixel deltas.
  const geometryReview = evaluateGeneralImageGeometryReview(request);
  if (geometryReview?.requestedSizeMatch === false && geometryReview.requestedSize !== null && geometryReview.outputWidth !== null && geometryReview.outputHeight !== null && parsed.verdict === 'accept') {
    const mismatchIssue = `Output dimensions are ${geometryReview.outputWidth} × ${geometryReview.outputHeight} px, which does not match the requested ${geometryReview.requestedSize.width} × ${geometryReview.requestedSize.height} px.`;
    const mergedIssues = [...parsed.issues, mismatchIssue].filter((item, idx, arr) => arr.indexOf(item) === idx).slice(0, 12);
    return {
      ...value,
      proposal: {
        ...canonical,
        verdict: 'revise',
        uncertainReason: null,
        summary: mismatchIssue,
        issues: mergedIssues,
        metRequirementIds: [],
        unmetRequirementIds: visualRequirements.map(req => req.id),
      },
    };
  }
  // An edit whose visible change inside the target is below the named minimum for its intent cannot be accepted as done ("barely changed").
  const minimumChange = evaluateGeneralImageMinimumVisibleChange(request);
  if (minimumChange?.belowMinimum && parsed.verdict === 'accept') {
    const keptDeterministicMet = facts
      ? visualRequirements.filter(req => {
        const decided = deterministicRequirementFacts(req.text, facts);
        return decided !== null && decided.every(Boolean);
      }).map(req => req.id)
      : [];
    const forcedUnmet = visualRequirements.map(req => req.id).filter(id => !keptDeterministicMet.includes(id));
    const finalUnmet = forcedUnmet.length > 0 ? forcedUnmet : visualRequirements.map(req => req.id);
    const detail = minimumChange.reason ?? `mean target change is ${minimumChange.targetMeanAbsoluteDelta.toFixed(2)}/255`;
    const barelyChangedIssue = `Barely changed inside the target: ${detail}; the requested edit is not visibly complete.`;
    const mergedIssues = [...parsed.issues, barelyChangedIssue].filter((item, idx, arr) => arr.indexOf(item) === idx).slice(0, 12);
    return {
      ...value,
      proposal: {
        ...canonical,
        verdict: 'revise',
        uncertainReason: null,
        summary: `Barely changed inside the target (${detail}); the requested edit is not visibly complete.`,
        issues: mergedIssues,
        metRequirementIds: keptDeterministicMet.filter(id => !finalUnmet.includes(id)),
        unmetRequirementIds: finalUnmet,
      },
    };
  }
  // The critic's met IDs survive a regression so a regressed revise can still become a working repair input (s03).
  // A revise or reject keeps the critic's own summary, which names the defect; an accept over a regression gets the generic one.
  if (preservation.result === 'regressed') return { ...value, proposal: { ...canonical, verdict: 'revise', uncertainReason: null, summary: parsed.verdict === 'revise' || parsed.verdict === 'reject' ? parsed.summary : 'Source comparison identifies a preservation regression.', issues: parsed.issues.length ? parsed.issues : ['Source comparison reports a preservation regression.'], metRequirementIds: met.filter(id => !unmet.includes(id)), unmetRequirementIds: unmet } };
  const idsMatch = (sameIds(parsed.metRequirementIds, met) && sameIds(parsed.unmetRequirementIds, unmet)) || (reconciledIds.size > 0 && sameIds(parsed.metRequirementIds, rawMet) && sameIds(parsed.unmetRequirementIds, rawUnmet));
  const effectiveIssues = reconciledIds.size > 0 ? parsed.issues.filter(issue => !UNVERIFIED_DETERMINISTIC_FACT_RE.test(issue)) : parsed.issues;
  // An accept with open issues and no major or critical defect is a minor-only revise the loop can repair or deliver, not a host-coerced uncertain that ends the task.
  if (parsed.verdict === 'accept' && idsMatch && !unclear && preservation.result === 'preserved' && effectiveIssues.length > 0
    && !localized?.findings.some(finding => finding.disposition === 'defect' && (finding.severity === 'major' || finding.severity === 'critical'))) return { ...value, proposal: { ...canonical, verdict: 'revise', uncertainReason: null, issues: effectiveIssues, metRequirementIds: met, unmetRequirementIds: unmet } };
  const contradictory = !idsMatch || parsed.verdict === 'accept' && (unclear || preservation.result === 'unclear') || parsed.verdict === 'accept' && effectiveIssues.length > 0;
  // A consistent revise or reject naming a definitely unmet requirement is actionable even when other rows or preservation are unclear (wave40: 12 Claude tasks stopped uncertain on this).
  // Unclear rows never enter `met`; met IDs survive only under preserved evidence, as on the uncertain path below.
  if (!contradictory && (parsed.verdict === 'revise' || parsed.verdict === 'reject') && unmet.length > 0 && (unclear || preservation.result === 'unclear')) return { ...value, proposal: { ...canonical, verdict: parsed.verdict, uncertainReason: null, issues: effectiveIssues, metRequirementIds: preservation.result === 'preserved' ? met : [], unmetRequirementIds: unmet } };
  if (contradictory || unclear || preservation.result === 'unclear') return { ...value, proposal: { ...canonical, verdict: 'uncertain', uncertainReason: 'insufficient-evidence', summary: 'Source comparison does not establish a consistent visual outcome.', issues: effectiveIssues, metRequirementIds: preservation.result === 'preserved' ? met : [], unmetRequirementIds: unmet } };
  if (reconciledIds.size > 0) {
    const nextVerdict = !unclear && preservation.result === 'preserved' && unmet.length === 0 && effectiveIssues.length === 0 && (parsed.verdict === 'uncertain' || parsed.verdict === 'revise')
      ? 'accept'
      : !unclear && preservation.result === 'preserved' && unmet.length > 0 && parsed.verdict === 'uncertain'
        ? 'revise'
        : parsed.verdict;
    return {
      ...value,
      proposal: {
        ...canonical,
        verdict: nextVerdict,
        ...(nextVerdict === 'uncertain' ? { uncertainReason: parsed.uncertainReason ?? 'insufficient-evidence' } : { uncertainReason: null }),
        issues: nextVerdict === 'revise' && effectiveIssues.length === 0 ? parsed.issues : effectiveIssues,
        metRequirementIds: preservation.result === 'not-applicable' && nextVerdict !== 'accept' ? [] : met,
        unmetRequirementIds: unmet,
      },
    };
  }
  return { ...value, proposal: preservation.result === 'not-applicable' && parsed.verdict !== 'accept' ? { ...canonical, metRequirementIds: [] } : canonical };
}

// ── 8. Contract Preparation and Validation ───────────────────────────────────
/**
 * A required integer radius let w15 s02 pad an invert with 7,600 spaces until max_output_tokens; null is the closed-envelope
 * spelling of no radius. Every geometric prompt's label is required by the strict schema too, so null is likewise no label.
 */
function withoutNullRadius(proposal: Record<string, unknown>): Record<string, unknown> {
  const without = (record: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
  const unlabelled = (holder: Record<string, unknown>) => isRecord(holder.prompt) && holder.prompt.kind === 'geometric' && holder.prompt.label === null ? { ...holder, prompt: without(holder.prompt, 'label') } : holder;
  const cleanOperation = (operation: Record<string, unknown>) => operation.kind === 'derive' && operation.radiusPx === null ? without(operation, 'radiusPx') : unlabelled(operation);
  if (proposal.kind === 'chain' && Array.isArray(proposal.steps)) {
    return { ...proposal, steps: proposal.steps.map(step => isRecord(step) && isRecord(step.operation) ? { ...step, operation: cleanOperation(step.operation) } : step) };
  }
  const strip = (region: unknown) => {
    if (!isRecord(region) || region.kind !== 'region' || !isRecord(region.operation)) return region;
    const operation = cleanOperation(region.operation);
    return { ...region, operation, ...(isRecord(region.zeroMatchFallback) ? { zeroMatchFallback: unlabelled(region.zeroMatchFallback) } : {}) };
  };
  return proposal.kind === 'plan' && isRecord(proposal.initialAction) ? { ...proposal, initialAction: withoutNullRadius(proposal.initialAction) } : strip(proposal) as Record<string, unknown>;
}

function normalizeModelProposalEnvelope(raw: Record<string, unknown>): Record<string, unknown> {
  const stripKey = (record: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
  if (raw.kind === 'round-forecast' && isRecord(raw.action) && raw.action.kind !== 'round-forecast') {
    return { ...raw, action: normalizeModelProposalEnvelope(raw.action) };
  }
  if (raw.kind === 'plan' && raw.difficulty === null) {
    return withoutNullRadius(stripKey(raw, 'difficulty'));
  }
  if (raw.kind === 'multi-plan' && Array.isArray(raw.plans)) {
    return {
      ...raw,
      plans: raw.plans.map(item => {
        if (!isRecord(item) || !isRecord(item.action)) return item;
        if (item.action.kind !== 'experiment' || item.action.maskRegionIds !== null) return item;
        return { ...item, action: stripKey(item.action, 'maskRegionIds') };
      }),
    };
  }
  if (raw.kind === 'batch-critique' && Array.isArray(raw.candidates)) {
    return {
      ...raw,
      candidates: raw.candidates.map(item => isRecord(item) && item.uncertainReason === null ? stripKey(item, 'uncertainReason') : item),
    };
  }
  const targeted = (raw.kind === 'experiment' || raw.kind === 'image-edit') && raw.targetRegionId === null
    ? stripKey(raw, 'targetRegionId')
    : raw;
  return withoutNullRadius(targeted);
}

function modelProposal(value: unknown, role: GeneralImageModelRequest['role'], preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageProposal {
  if (!isRecord(value) || !isRecord(value.proposal)) throw new GeneralImageModelTurnError('invalid-json');
  const raw = value.proposal;
  // The strict model envelope requires every field. Null is the closed-envelope spelling of omitted optional fields.
  const normalized = normalizeModelProposalEnvelope(raw);
  if (raw.kind === 'multi-plan') {
    const proposal = readGeneralImageMultiPlanProposal(normalized);
    if (!proposal) throw new GeneralImageModelTurnError('invalid-proposal', null, 'multi-plan proposal does not parse. Use two or three source experiments with bounded programs, short strategy names and schema-listed fields.');
    if (role !== 'planner') throw new GeneralImageModelTurnError('wrong-role');
    return proposal;
  }
  if (parseGeneralImageProposal(normalized, preparedReferenceCapability, supportSetCapability) === null || role === 'critic' && isRecord(normalized) && normalized.kind === 'inspect' && Array.isArray(normalized.views) && normalized.views.length > GENERAL_IMAGE_LIMITS.maxInspectionViews) throw new GeneralImageModelTurnError('invalid-proposal', null, `${typeof raw.kind === 'string' && /^[a-z-]{1,40}$/.test(raw.kind) ? raw.kind : 'unknown-kind'} proposal does not parse`);
  const proposal = parseGeneralImageProposalForRole(normalized, role, preparedReferenceCapability, supportSetCapability);
  if (proposal === null) throw new GeneralImageModelTurnError('wrong-role');
  return proposal;
}

/**
 * Prompt-cache layout: providers cache the longest identical prefix of schema, instructions and input in order, so everything that
 * can change between two calls of one task and role comes after everything that cannot.
 */
export interface GeneralImagePreparedModelPreview {
  readonly metadata: string;
  readonly dataUrl: string;
  /** OpenAI vision detail hint; omitted (defaults to 'high') for native previews and 100%/200% zoom crops. */
  readonly detail?: 'low' | 'high';
}

export interface GeneralImagePreparedModelContract {
  /** Role-static system text, byte-identical for every call of one role. */
  readonly instructions: string;
  /** Task-stable request metadata JSON: the first input part. */
  readonly metadata: string;
  /** Request order; the host places the ORIGINAL source overview or before/after sheet first. */
  readonly previews: readonly GeneralImagePreparedModelPreview[];
  /** Per-turn request metadata JSON, after the previews. */
  readonly turnMetadata: string;
  /** Per-turn conditional guidance, the last input part; empty when this turn has none. */
  readonly turnGuidance: string;
  readonly schema: Record<string, unknown>;
}

export const GENERAL_IMAGE_TURN_GUIDANCE_HEADER = 'Additional guidance for this turn:';
/** Each guidance constant keeps every word; only surrounding whitespace is normalized when the pieces are joined. */
function turnGuidanceText(pieces: readonly string[]): string {
  const text = pieces.map(piece => piece.trim()).filter(Boolean).join(' ');
  return text ? `${GENERAL_IMAGE_TURN_GUIDANCE_HEADER} ${text}` : '';
}

export type GeneralImageModelInputPart = { readonly text: string } | { readonly image: string; readonly detail?: 'low' | 'high' };
/** The one send order every transport uses: stable metadata, previews, per-turn metadata, then per-turn guidance. */
export function generalImageModelInputParts(contract: GeneralImagePreparedModelContract): readonly GeneralImageModelInputPart[] {
  return [
    { text: contract.metadata },
    ...contract.previews.flatMap(preview => [
      { text: preview.metadata },
      preview.detail === 'low' ? { image: preview.dataUrl, detail: 'low' as const } : { image: preview.dataUrl },
    ]),
    { text: contract.turnMetadata },
    ...(contract.turnGuidance ? [{ text: contract.turnGuidance }] : []),
  ];
}

/**
 * Projects admitted previews into overview-first model views:
 * - Critic: packs full source + full candidate into one side-by-side BEFORE/AFTER overview sheet (modest panel edge on large photos,
 *   100% native pixels on small <= 320 px photos), omits planner region overlays, and keeps requested 100%/200% zoom crops at high detail.
 * - Planner: keeps source first (downsampled to <= 384 px for large photos, byte-identical across turns so prompt caching hits past it),
 *   deduplicates byte-identical previous-candidate/REPAIR overviews, packs 2..4 region overlays into one labeled sheet, and keeps zoom crops intact.
 */
function compactContractPreviews(
  request: GeneralImageModelRequest,
  admitted: readonly GeneralImageModelRequest['previews'][number][],
  quality: GeneralImageQualityReviewContext | null,
): readonly GeneralImagePreparedModelPreview[] {
  const sourceAsset = request.assets.find(asset => asset.role === 'source');
  const buildStandard = (
    preview: GeneralImageModelRequest['previews'][number],
    allowDownsample: boolean,
    aliases?: readonly string[],
  ): GeneralImagePreparedModelPreview => {
    const imageUrl = dataUrl(preview.dataUrl);
    if (imageUrl === null) throw new Error('A shared preview was invalid.');
    const fullRes = previewAtFullResolution(request, preview);
    const compact = allowDownsample && !preview.crop && !fullRes ? downsampleOverviewPng(imageUrl) : null;
    const width = compact ? compact.width : preview.width;
    const height = compact ? compact.height : preview.height;
    const outUrl = compact ? compact.dataUrl : imageUrl;
    const detail = compact ? 'low' as const : undefined;
    return {
      metadata: JSON.stringify({
        assetId: preview.assetId,
        ...(aliases && aliases.length > 0 ? { aliases } : {}),
        role: preview.role,
        width,
        height,
        crop: preview.crop ?? null,
        ...(fullRes && !compact ? { fullResolution: true } : {}),
        ...(compact ? { overviewDownsampled: true } : {}),
        ...diagnosticRasterPreviewMetadata(request, preview),
        ...diagnosticCandidatePreviewMetadata(request, preview),
      }),
      dataUrl: outUrl,
      ...(detail ? { detail } : {}),
    };
  };

  if (request.role === 'critic') {
    // Critic reviews never need planner segmentation mask overlays alongside source/candidate previews.
    const filtered = admitted.filter(preview => preview.role !== 'region');
    const batchReview = batchReviewContext(request);
    if (batchReview) {
      const fullSourceIndex = filtered.findIndex(preview => preview.role === 'source' && !preview.crop);
      if (fullSourceIndex >= 0) {
        const fullSource = filtered[fullSourceIndex]!;
        const srcUrl = dataUrl(fullSource.dataUrl);
        if (srcUrl === null) throw new Error('A shared preview was invalid.');
        const candidateIndexes = new Set<number>();
        const sheetCandidates: Array<{ label: 'A' | 'B' | 'C'; assetId: string; dataUrl: string }> = [];
        for (const entry of batchReview.candidates) {
          const idx = filtered.findIndex(preview => preview.role === 'candidate' && !preview.crop && preview.assetId === entry.candidateId);
          if (idx < 0) continue;
          const url = dataUrl(filtered[idx]!.dataUrl);
          if (url === null) throw new Error('A shared preview was invalid.');
          candidateIndexes.add(idx);
          sheetCandidates.push({ label: entry.label, assetId: entry.candidateId, dataUrl: url });
        }
        const sheet = sheetCandidates.length === batchReview.candidates.length
          ? buildMultiCandidateOverviewSheet({ assetId: fullSource.assetId, dataUrl: srcUrl }, sheetCandidates)
          : null;
        if (sheet) {
          const sheetPreview: GeneralImagePreparedModelPreview = {
            metadata: JSON.stringify({
              kind: 'multi-candidate-overview-sheet',
              layout: 'grid-2x2',
              columns: sheet.columns,
              rows: sheet.rows,
              width: sheet.width,
              height: sheet.height,
              cellWidth: sheet.cellWidth,
              cellHeight: sheet.cellHeight,
              panels: sheet.panels,
              sourceWidth: sourceAsset?.width ?? fullSource.width,
              sourceHeight: sourceAsset?.height ?? fullSource.height,
              overviewDownsampled: true,
            }),
            dataUrl: sheet.dataUrl,
            detail: 'low',
          };
          const rest: GeneralImagePreparedModelPreview[] = [];
          for (let i = 0; i < filtered.length; i += 1) {
            if (i === fullSourceIndex || candidateIndexes.has(i)) continue;
            const preview = filtered[i]!;
            rest.push(buildStandard(preview, !preview.crop && preview.role === 'reference'));
          }
          return [sheetPreview, ...rest];
        }
      }
    }
    const fullSourceIndex = filtered.findIndex(preview => preview.role === 'source' && !preview.crop);
    const fullCandIndex = filtered.findIndex(preview => preview.role === 'candidate' && !preview.crop);
    if (fullSourceIndex >= 0 && fullCandIndex >= 0) {
      const fullSource = filtered[fullSourceIndex]!;
      const fullCand = filtered[fullCandIndex]!;
      const srcUrl = dataUrl(fullSource.dataUrl);
      const candUrl = dataUrl(fullCand.dataUrl);
      if (srcUrl === null || candUrl === null) throw new Error('A shared preview was invalid.');
      const bothNative = previewAtFullResolution(request, fullSource) && previewAtFullResolution(request, fullCand);
      // Only pack downsampled overviews into a single side-by-side sheet; small native-resolution photos already send exact pixels without extra turns.
      const sheet = !bothNative && canPackBeforeAfterOverview(fullSource, fullCand) ? buildBeforeAfterOverviewSheet(srcUrl, candUrl) : null;
      if (sheet) {
        const srcView = quality?.views.find(view => view.role === 'source' && view.kind === 'individual-full');
        const candView = quality?.views.find(view => view.role === 'candidate' && view.kind === 'individual-full');
        const sheetPreview: GeneralImagePreparedModelPreview = {
          metadata: JSON.stringify({
            kind: 'overview-sheet',
            layout: 'side-by-side',
            left: {
              label: 'BEFORE',
              assetId: fullSource.assetId,
              role: 'source',
              ...(srcView ? { viewId: srcView.viewId } : {}),
              sourceWidth: sourceAsset?.width ?? fullSource.width,
              sourceHeight: sourceAsset?.height ?? fullSource.height,
            },
            right: {
              label: 'AFTER',
              assetId: fullCand.assetId,
              role: 'candidate',
              ...(candView ? { viewId: candView.viewId } : {}),
              sourceWidth: candView?.width ?? fullCand.width,
              sourceHeight: candView?.height ?? fullCand.height,
            },
            width: sheet.width,
            height: sheet.height,
            panelWidth: sheet.panelWidth,
            panelHeight: sheet.panelHeight,
            ...(sheet.native ? { fullResolution: true } : { overviewDownsampled: true }),
          }),
          dataUrl: sheet.dataUrl,
          ...(sheet.native ? {} : { detail: 'low' as const }),
        };
        const rest: GeneralImagePreparedModelPreview[] = [];
        for (let i = 0; i < filtered.length; i += 1) {
          if (i === fullSourceIndex || i === fullCandIndex) continue;
          const preview = filtered[i]!;
          rest.push(buildStandard(preview, !preview.crop && preview.role === 'reference'));
        }
        return [sheetPreview, ...rest];
      }
    }
    return filtered.map(preview => buildStandard(preview, !preview.crop && preview.role === 'reference'));
  }

  // Planner: preserve source at index 0 for prompt caching, deduplicate identical previous-candidate/REPAIR pairs, and pack 2..4 region overlays.
  const fullRegionOverlays = admitted.filter(preview => preview.role === 'region' && !preview.crop);
  const regionSheet = fullRegionOverlays.length >= 2 && fullRegionOverlays.length <= 4
    ? buildRegionOverviewSheet(fullRegionOverlays.map(preview => {
      const url = dataUrl(preview.dataUrl);
      if (url === null) throw new Error('A shared preview was invalid.');
      return { assetId: preview.assetId, dataUrl: url };
    }))
    : null;
  const fullPrevious = admitted.find(preview => preview.assetId === 'previous-candidate' && !preview.crop);
  const fullRepair = admitted.find(preview => preview.assetId === GENERAL_IMAGE_REPAIR_ASSET_ID && !preview.crop);
  const dedupRepairAlias = fullPrevious !== undefined && fullRepair !== undefined && fullPrevious.dataUrl === fullRepair.dataUrl;

  const out: GeneralImagePreparedModelPreview[] = [];
  let emittedRegionSheet = false;
  for (const preview of admitted) {
    if (dedupRepairAlias && preview === fullRepair) continue;
    if (regionSheet && preview.role === 'region' && !preview.crop) {
      if (!emittedRegionSheet) {
        emittedRegionSheet = true;
        out.push({
          metadata: JSON.stringify({
            kind: 'region-overview-sheet',
            role: 'region',
            columns: regionSheet.columns,
            rows: regionSheet.rows,
            width: regionSheet.width,
            height: regionSheet.height,
            cellWidth: regionSheet.cellWidth,
            cellHeight: regionSheet.cellHeight,
            overlayIds: regionSheet.overlayIds,
            overviewDownsampled: true,
          }),
          dataUrl: regionSheet.dataUrl,
          detail: 'low',
        });
      }
      continue;
    }
    const isDiagnostic = preview.role === 'diagnostic' || preview.role === 'diagnostic-output' || preview.role === 'diagnostic-map';
    const aliases = dedupRepairAlias && preview === fullPrevious ? [GENERAL_IMAGE_REPAIR_ASSET_ID] : undefined;
    out.push(buildStandard(preview, !preview.crop && !isDiagnostic, aliases));
  }
  return out;
}

const POST_CANDIDATE_REPAIR_PROGRAM_LIMIT = 8_000;
const POST_CANDIDATE_REPAIR_CONCISENESS_GUIDANCE = ' Post-candidate repairs compose built-in helpers and masks in <= 80 lines; never write bespoke pixel solvers from scratch.';

function isPostCandidateRepairRequest(request: GeneralImageModelRequest): boolean {
  return request.role === 'planner'
    && request.routing.route === 'repair'
    && (
      request.localRepairInput !== undefined
      || request.repairInput !== undefined
      || request.previews.some(preview => preview.role === 'candidate')
    );
}

/** Preview bytes remain separate so each transport can encode its own image parts. */
export function prepareGeneralImageModelContract(request: GeneralImageModelRequest): GeneralImagePreparedModelContract {
  if (request.role !== 'planner' && request.role !== 'critic') throw new GeneralImageModelTurnError('wrong-role');
  if (request.verification && request.role === 'critic' && request.shareEvidence) {
    return {
      instructions: 'Independently review the photo edit against the supplied checks. Compare the whole source and result, then the matched native crops. Read each crop in its full-frame context. Distinguish existing flaws from introduced damage. Return exactly one result per check, with a short concrete observation. Use unclear when the views do not establish a result. For a visible failure, give its bounding box in normalized result-image coordinates when a location is supported, and name an offered alternate operation only if it could fix the defect. Otherwise put null in those fields. Return the verification JSON in one turn.',
      metadata: JSON.stringify({ goal: request.goal, directions: request.userDirections, scope: request.verification.scope,
        checks: generalImageVerificationRubric(request), alternateOperations: request.verification.alternateOperations }),
      previews: request.previews.map(({ assetId, role, width, height, crop, dataUrl }) => ({
        metadata: JSON.stringify({ assetId, role, width, height, crop: crop ?? null }), dataUrl, detail: 'high',
      })),
      turnMetadata: '', turnGuidance: '', schema: boundedVerificationSchema(request),
    };
  }
  if (request.layerProgram) {
    const lp = request.layerProgram;
    const allowedAdjustOps = lp.narrowAdjustSubset ? LAYER_PROGRAM_TONE_ADJUST_OPS : LAYER_PROGRAM_ADJUST_OPS;
    const adjustParams = Object.fromEntries(allowedAdjustOps.map(op => [op, LAYER_PROGRAM_ADJUST_PARAM_RULES[op]]));
    const opScene = {
      native: lp.scene.native,
      working: lp.scene.working,
      backdrop: lp.scene.backdrop,
      subject: lp.scene.subject,
      tilt: lp.scene.tilt,
      corners: lp.scene.corners,
      logoReference: lp.scene.logoReference,
      upscale: lp.scene.upscale,
      ...(lp.scene.markRemoval ? { markRemoval: true as const } : {}),
      ...(lp.scene.localSkills ? { localSkills: lp.scene.localSkills } : {}),
      ...(lp.scene.localSkillSegmentation ? { localSkillSegmentation: true as const } : {}),
    };
    const operations = Object.fromEntries((Object.keys(GENERAL_IMAGE_OPERATIONS) as GeneralImageOperationKind[])
      .filter(kind => !lp.refusedRungs.includes(`source:op:${kind}`) && GENERAL_IMAGE_OPERATIONS[kind].available(opScene))
      .map(kind => [kind, GENERAL_IMAGE_OPERATIONS[kind].description]));
    const instructions = lp.mode === 'review' && lp.review
      ? lp.review.instructions
      : lp.mode === 'point'
        ? 'Disambiguate the ambiguous grounding query in one turn. Choose one numbered candidate pick from point.candidatePicks, or provide a tight normalized near box (0..10000) as a detector seed. Never invent a pick outside the list.'
        : lp.mode === 'repair'
          ? 'Repair only the failing layer in the LayerProgram using the pinned doubt and visual evidence. Upstream layers in frozenLayerIds stay cached; downstream layers in replayLayerIds replay automatically. Choose a distinct approach not listed in triedRungs or refusedRungs (refined matte/query, different on-device source, small touch-up layer with over set to the target layer id, or generative source only when offered). Return layer-program-cannot-meet if no available option can fix the doubt, setting deliverBestDraft true if the current draft is still worth keeping.'
          : lp.mode === 'diff'
            ? 'Apply the person’s follow-up direction as a minimal diff to currentProgram in one turn. Keep unchanged layers intact, remove only layers that conflict, upsert modified or new layers with clear plain-language intent statements, and set keepReframe true unless geometry changes. Ask a question only if the direction is ambiguous.'
            : 'Compile the request into one LayerProgram in one turn: pre layers on the source grid, at most one reframe (frame, straighten, or upscale), and post layers on the output grid. Reference numbered scene picks first ({ pick }), or named parts ({ part }) from scene.parts or your queries. Use MatteExpr set algebra for where and protect; the device guarantees outside-matte pixels stay exact. Prefer non-destructive adjust nodes for tone/colour and deterministic on-device Sources (fill, op, inpaint, asset) before generative Sources. State each layer’s intent in plain words (no GoalSpec or checklists). Ask a question only if answering it resolves an ambiguity; return layer-program-cannot-meet only if no available capability can satisfy the request.';
    const metadata = lp.mode === 'review'
      ? { mode: lp.mode, goal: request.goal, allowedLayerIds: lp.review?.allowedLayerIds ?? [] }
      : {
          mode: lp.mode,
          goal: request.goal,
          directions: request.userDirections,
          scene: lp.scene,
          operations,
          adjustParams,
          refusedRungs: lp.refusedRungs,
          ...(lp.currentProgram ? { currentProgram: lp.currentProgram } : {}),
          ...(lp.repair ? { repair: lp.repair } : {}),
          ...(lp.point ? { point: lp.point } : {}),
          ...(lp.steer ? { steer: lp.steer } : {}),
        };
    return {
      instructions,
      metadata: JSON.stringify(metadata),
      previews: request.shareEvidence
        ? request.previews.map(({ assetId, role, width, height, crop, dataUrl: url }) => ({
            metadata: JSON.stringify({ assetId, role, width, height, crop: crop ?? null }),
            dataUrl: url,
            ...(crop ? { detail: 'high' as const } : {}),
          }))
        : [],
      turnMetadata: '',
      turnGuidance: '',
      schema: generalImageLayerProgramSchema(lp, request.imageServicesAllowed),
    };
  }
  if (request.operationScene) {
    const scene = request.operationScene;
    const allowlist = resolveGeneralImageTypedFamilyAllowlist(scene.enabledTypedFamilies);
    const tools = getGeneralImagePythonToolContext(request);
    const families = requestContract(request.goal).families;
    const operations = Object.fromEntries((Object.keys(GENERAL_IMAGE_OPERATIONS) as GeneralImageOperationKind[])
      .filter(kind => generalImageOperationAllowedForGoal(kind, scene, request.goal, allowlist))
      .map(kind => [kind, GENERAL_IMAGE_OPERATIONS[kind].description]));
    const skillCards = generalImageSkillCards(request.goal, { scene, semanticMaskAvailable: scene.localSkillSegmentation === true })
      .filter(card => Object.hasOwn(operations, card.operationKind))
      .map(({ operationKind, version, guidance }) => ({ operationKind, version, guidance }));
    const hasRecolorSkill = skillCards.some(card => card.operationKind === 'recolor-surface');
    return {
      instructions: 'Translate the entire request into the offered photo operations, in execution order. If any requested edit or protection cannot be satisfied, return operation-cannot. Never deliver a subset. Ask a question only if the request would be covered once answered. Corner operations go before geometry, tone after geometry, and upscale runs alone. Respect measured scene facts and do not invent regions or reference assets. For remove-mark, locate the actual mark using the source preview and keep the box tight. The supplied helper manual describes executor capabilities. Return registry operations only, with no programs or helper calls.',
      metadata: JSON.stringify({ goal: request.goal, scene, operations,
        ...(tools && skillCards.length === 0 ? { helperManual: describeGeneralImagePlannerPythonTools(tools, families) } : {}),
        ...(skillCards.length ? { skillCards, variantGuidance: hasRecolorSkill
          ? 'For recolor-surface, give 2–3 distinct numeric variants with your preferred variant first (usually strength 1.0 and featherPx 0.5–1.5). Keep the box and RGB fixed. The executor automatically preserves neutral metal hardware (handles, locks, plates), neutral labels, white holes, edges, and shading inside the box. Return operation-cannot only if the request needs another edit (such as framing or badge removal), material synthesis, or protecting a colored part inside the target.'
          : 'For a skill, give 2–3 distinct numeric variants. Put your preferred variant first. Keep the target and support fixed. A skill runs alone. If the request needs other edits or a protected part lies inside the target, return operation-cannot.' } : {}),
      }),
      previews: request.shareEvidence ? request.previews.map(preview => ({
        metadata: JSON.stringify({ role: 'source', width: preview.width, height: preview.height }),
        dataUrl: preview.dataUrl,
      })) : [],
      turnMetadata: '', turnGuidance: '', schema: generalImageOperationPlanSchema(scene, request.goal, allowlist),
    };
  }
  const pythonTools = getGeneralImagePythonToolContext(request);
  const hasMaskCoverage = Object.keys(maskCoverageMetadata(request)).length > 0;
  const diagnostic = diagnosticRasterPlanning(request);
  const diagnosticCandidate = diagnosticCandidatePlanning(request);
  const preparation = parseGeneralImageMethodRegionPreparationCapability(request.methodRegionPreparation);
  const methodRegionPreparationAllowed = request.role === 'planner' && request.remainingRegionOperations !== 0 && preparation?.ready === true;
  const preparedReference = parseGeneralImageMethodPreparedReferenceCapability(request.methodPreparedReference);
  const methodPreparedReferenceAllowed = request.role === 'planner' && request.shareEvidence && request.remainingRegionOperations !== 0 && preparedReference?.ready === true && request.assets.filter(asset => asset.role === 'reference').length === 1;
  const supportSet = parseGeneralImageMethodSupportSetCapability(request.methodSupportSet);
  const methodSupportSetAllowed = request.role === 'planner' && request.shareEvidence && request.remainingRegionOperations !== 0 && supportSet?.ready === true && !request.assets.some(asset => asset.role === 'reference');
  const nativeAdjustment = nativeAdjustmentPlanning(request);
  const quality = qualityReviewContext(request);
  const boundaryReview = quality && request.role === 'critic' && request.shareEvidence ? getVerifiedMaskBoundaryReview(request) : null;
  const partialReview = quality && request.role === 'critic' && request.shareEvidence ? getVerifiedPartialApplicationReview(request) : null;
  const overlayPlateReview = request.role === 'critic' && request.shareEvidence ? getVerifiedOverlayPlateReview(request) : null;
  const continuation=continuationReviewContext(request);
  const repair = repairInputContext(request);
  const localRepair = localRepairInputContext(request);
  const currentRegions = currentRegionInputContext(request);
  const multiPlan = multiPlanPlanning(request);
  const batchReview = batchReviewContext(request);
  const contract = requestContract(request.goal, request.userDirections);
  const batchPreservation = batchReview && request.preservationReview ? generalImagePreservationRubric(contract) : [];
  const originalReference = originalReferencePlanning(request, workingInputAllowed(request), repair !== null);
  const preservationChecks = criticPreservationChecks(request, contract);
  const admittedPreviews = (request.shareEvidence ? request.previews : []).filter(preview => (preview.assetId !== GENERAL_IMAGE_CURRENT_ASSET_ID || currentRegionInputContext(request) !== null || workingInputAllowed(request)) && (preview.assetId !== GENERAL_IMAGE_REPAIR_ASSET_ID || repair !== null || localRepair !== null) && (preview.assetId !== GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID || localRepair?.parentAssetId === GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID));
  const previews = compactContractPreviews(request, admittedPreviews, quality);
  const hasRecolorToolkit = request.role === 'planner'
    && pythonTools?.toolkitRevision === GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION
    && request.remainingExperiments !== 0
    && classifyGeneralImageTaskIntent(request.goal, request.userDirections) === 'recolor';
  const attachedReferenceForImageEdit = hasAttachedReferenceForImageEdit(request);
  const glassContents = isGeneralImageGlassContentsIntent(activeIntentText(request.goal, request.userDirections));
  // Every conditional sentence, in its former instructions order; static role text stays in instructions so it caches.
  const localOverlayFirst = overlayLocalFirst(request, pythonTools) || localInpaintPlanning(request, pythonTools);
  const chainSteps = generalImageRegionChainCapacity(request);
  const chainExperiment = request.regionChainExperiment === true && chainSteps > 0 && request.remainingExperiments > 1;
  const actionAdmission = generalImageActionAdmissionOf(request);
  const guidance = [
    ...(request.role === 'planner' ? plannerTurnGuidance(request, pythonTools) : []),
    plannerIntentGuidance(request, pythonTools, multiPlan),
    criticIntentGuidance(request, quality, overlayPlateReview),
    (request.planDifficultyAllowed === true && request.planAllowed ? PLAN_DIFFICULTY_GUIDANCE : ''),
    ...(request.roundForecast?.admission ? [
      ' Name the specific visible defect using findingIds, name the actual base your action will use, and explain what the action changes compared with earlier attempts. If no offered action can address the defect, return stop with the reason. Use one bounded next action.',
    ] : []),
    ...(actionAdmission?.refusals ?? []).map(({ action, base, reason }) => ` ${action} on ${base} is unavailable: ${reason}`),
    (request.roundForecast ? ' Use the reviewed round trajectory in feedback to decide whether another reviewed attempt will help. Return round-forecast: stop with a plain reason, or continue with the IDs of the open findings you expect to close, the number of further rounds you expect (one to three within the advertised limit), why that approach can close them, and one next action. Your forecast is checked after the next reviewed attempt. If the prior forecast missed and the best score did not improve, only continue with a different approach from the last two attempts.' : ''),
    (batchReview ? BATCH_REVIEW_GUIDANCE : ''),
    (request.branchInspectionPairs === undefined ? '' : ` This is a single-candidate check. Compare the overview and each of the ${request.branchInspectionPairs} matched 100% source and candidate crop pairs. In branchCheck, give one concrete comparison per pair you actually examined, in candidate crop order. Give high confidence only when these views prove every required outcome and you see no major or critical issue. Report uncertainty when a relevant area needs a closer look.`),
    (!localOverlayFirst && !glassContents && imageEditPreference(request) && !hasRecolorToolkit ? IMAGE_EDIT_PREFERENCE_GUIDANCE : ''),
    (!localOverlayFirst && !glassContents && imageEditPreference(request) === 'best-of' ? IMAGE_EDIT_BEST_OF_GUIDANCE : ''),
    (attachedReferenceForImageEdit && !glassContents ? ATTACHED_REFERENCE_IMAGE_EDIT_GUIDANCE : ''),
    (imageVariantsPlanning(request) ? IMAGE_VARIANTS_GUIDANCE : ''),
    (request.criteriaRevision ? CRITERIA_REVISION_GUIDANCE : ''),
    (diagnostic ? DIAGNOSTIC_RASTER_GUIDANCE : ''),
    (diagnosticCandidate ? DIAGNOSTIC_CANDIDATE_GUIDANCE + DIAGNOSTIC_OBSERVED_KEY_GUIDANCE : ''),
    (originalReference ? ORIGINAL_REFERENCE_GUIDANCE : ''),
    (hasMaskCoverage ? MASK_COVERAGE_GUIDANCE : ''),
    (boundaryReview ? MASK_BOUNDARY_REVIEW_GUIDANCE : ''),
    (partialReview ? PARTIAL_APPLICATION_REVIEW_GUIDANCE : ''),
    (request.role === 'planner' && preparation?.ready === true && methodsInPlay(request) ? METHOD_REGION_PREPARATION_GUIDANCE : ''),
    (continuation?CONTINUATION_REVIEW_GUIDANCE:''),
    (quality ? QUALITY_REVIEW_GUIDANCE : ''),
    criticPreservationGuidance(preservationChecks, contract.protected),
    batchPreservation.length ? ` Use these checks to triage every candidate on the contact sheet. Report visible failures in the candidate's issues and request a native pair before treating an obscured detail as sound.\n${formatGeneralImagePreservationRubric(batchPreservation, contract.protected)}` : '',
    priorOpenFindingsGuidance(request, quality !== null),
    (repair ? REPAIR_PLANNER_GUIDANCE : ''),
    localizedPythonRepairGuidance(request, repair, originalReference?.actionAvailableNow === true && originalReference.targets.includes(GENERAL_IMAGE_REPAIR_ASSET_ID)),
    (localRepair ? LOCAL_REPAIR_PLANNER_GUIDANCE : ''),
    plannerPythonInputsTurnGuidance(request),
    (isPostCandidateRepairRequest(request) ? POST_CANDIDATE_REPAIR_CONCISENESS_GUIDANCE : ''),
    (defringePlanning(request, pythonTools) ? DEFRINGE_PLANNER_GUIDANCE : ''),
    (request.role === 'planner' && isOverlayTextRemovalTask([request.goal, ...request.userDirections]) && regionMaskIds(request).length === 0 ? OVERLAY_TEXT_REGION_GUIDANCE : ''),
    (overlayResiduePlanning(request, pythonTools) ? OVERLAY_RESIDUE_PLANNER_GUIDANCE : ''),
    (subjectHelperPlanning(request, pythonTools, SUBJECT_HARMONY_FEEDBACK_RE) ? harmonizePlannerGuidance() : ''),
    (subjectHelperPlanning(request, pythonTools, SUBJECT_SHADOW_FEEDBACK_RE) ? contactShadowPlannerGuidance() : ''),
    (compositeRealismPlanning(request, pythonTools) ? COMPOSITE_REALISM_PLANNER_GUIDANCE : ''),
    (currentRegions !== null ? CURRENT_REGION_PLANNER_GUIDANCE : ''),
    (chainSteps > 0 && !chainExperiment && !localOverlayFirst ? ' On clear single-intent requests where the intended edit area follows directly from local segmentation, prefer one chain (segment -> optional derive -> image-edit, directly or as plan.initialAction with edit.requirementIds null, or a region-only chain before Python) over separate planner turns so segmentation, editing and gate checks complete in one round-trip. For locker contents or a corner badge or logo on a near-uniform background, use a region-only chain (edit: null) before the first on-device experiment rather than chaining directly to a paid image-edit. Number steps $1 through $4 in order and refer only to earlier step IDs in region operations. For an object to keep unchanged during a background replacement, segment it first, then invert its mask and point edit.stepId at the inverted region, which is the area to EDIT. Give each step justified minCoverage and maxCoverage as fractions of the whole source. Require minScore and the matching scoreKind on segmentation and refinement. Set both null on derived steps. Text segmentation in a chain needs one complete match (or one combined all-instances union mask). If you need to inspect the mask before choosing what to edit, use standalone region steps. Use edit null for a region-only chain. The worker runs the chain locally and can dispatch the image edit only after every step passes.' : ''),
    (chainExperiment ? ' On clear single-intent requests, use a chain to combine segmentation and an edit when the action can be chosen from the source view. Number steps $1 through $4 in order and refer only to earlier steps. Give each step justified source coverage bounds. Require minScore and the matching scoreKind for segmentation and refinement. Set both to null for derived steps. Text segmentation requires one complete match or one combined all-instances union. Use edit null or standalone region steps if you need to inspect the mask before choosing the edit. The worker runs the selected edit only after every preceding step passes.' : ''),
    (chainExperiment && !localOverlayFirst ? ' For a paid chain edit, supply a prompt and target step. For background replacement, segment what must stay, invert its mask, and use the inverted step as the edit target.' : ''),
    (chainExperiment ? ' For locker contents or a corner badge or logo on a near-uniform background, combine segmentation and the first on-device edit in one chain. Set edit to {stepId, program, requirementIds}. The program defines edit(images, context) and reads the verified target from images["mask"]; use a clean sample outside the target for a uniform fill on a plain background. If preserving product edges needs a separate mask, include the subtraction in the chain before the program. When the source shows a clear target, make this chain your first action so the user gets a draft without another planning turn. Never send an on-device edit to the image service.' : ''),
    (regionMaskCapacity(request) > 0 && regionMaskIds(request).length > 0
      ? (multiPlan ? ' For single experiments only:' : '') + REGION_MASK_EXPERIMENT_GUIDANCE : ''),
    (nativeAdjustment ? ` ${NATIVE_ADJUSTMENT_PLANNER_GUIDANCE}` : ''),
    (methodSupportSetAllowed ? ' A reusable general-image-method-v5 uses the advertised methodSupportSet capability to prepare one source-only support set from one to three ordered named target groups. Each group requires exactly one complete instance or all complete instances, at most four per group and six overall. The host combines the groups, optionally inverts once, and intersects original task permission. Keep the existing eight-operation and eleven-region bounds. Use only a Python artifact or a region-required image-service artifact when image services are allowed. No references, cohorts, collections, arbitrary masks or cross-task handles are admitted. Submit original parameters, no reference bindings and no targetRegionId; the host prepares fresh support or verifies an exact same-task support memo. Definition creation needs enough fresh operation capacity. An existing method-use can request a private memo at zero remaining region operations; a real miss is refused before fresh work. Each new result still needs independent review; definitions are not qualified merely by being created.' : ''),
    (workingInputAllowed(request) ? ' For a one-off image edit that builds on the accepted working result, set sourceAssetId to CURRENT. The trusted host chooses the actual current accepted pixels; do not name a candidate, asset handle, URL, path or arbitrary pixels. Keep the original task mask and targetRegionId null. CURRENT cannot use arbitrary reference assets, reusable methods, cohorts or a region localized against the original. The separately advertised originalReference selector is the only optional ORIGINAL image-reference exception. Preserve previous accepted changes and every original protection. This uses the already disclosed image recipient and remaining task allowance; it grants no publication.' : ''),
    (methodPreparedReferenceAllowed ? ' A reusable general-image-method-v4 may combine the advertised methodPreparedReference source SAM preparation with exactly one required named reference slot and a Python artifact. Bind that slot to the one admitted reference. SAM segments only the source, never the reference; Python receives the reference for composition within the freshly prepared source support. Submit original parameters and reference binding with no targetRegionId; never invent a handle. V4 excludes image-service and native artifacts, cohorts and automatic numeric repair. Each trial requires fresh preparation and current source, reference and support review; a created or saved definition is not prequalified.' : ''),
    (endGame(request, repair !== null || localRepair !== null) ? END_GAME_GUIDANCE : ''),
    (multiPlan ? MULTI_PLAN_GUIDANCE : ''),
    (multiPlan?.complementaryMerge ? complementaryMergeGuidance(multiPlan.complementaryMerge) : ''),
  ];
  const metadata = requestMetadata(request, pythonTools);
  const upscaleBlocked = request.role === 'planner' && upscaleExceedsSourceDimensions(request) !== null;
  const perimeterFleckLocalOnly = isRecolorPerimeterFleckRepair(request, pythonTools) || isCornerBadgeFleckRepair(request);
  const allowImageService = request.imageServicesAllowed && !upscaleBlocked && !perimeterFleckLocalOnly;
  return {
    instructions: request.role === 'critic' ? CRITIC_INSTRUCTIONS + CRITERIA_INTENT_GUIDANCE + SOURCE_GROUNDED_VISUAL_GUIDANCE + (helperFirstContract() ? CRITIC_LOSS_PATTERN_GUIDANCE : '') : PLANNER_INSTRUCTIONS + CRITERIA_INTENT_GUIDANCE + SOURCE_GROUNDED_VISUAL_GUIDANCE + WORKING_IMAGE_PRESERVATION_GUIDANCE,
    metadata: metadata.stable, previews, turnMetadata: metadata.turn, turnGuidance: turnGuidanceText(guidance),
    schema: responseSchema(request.role, request.planAllowed, inspectionAssetIds(request), request.routing.route === 'repair' && request.remainingMethodCreations !== 0 && methodsInPlay(request), request.planRequired === true, request.remainingRegionOperations !== 0, allowImageService, methodRegionPreparationAllowed, methodPreparedReferenceAllowed, methodSupportSetAllowed, workingInputAllowed(request), repair !== null, localRepair !== null, currentRegions === null ? null : currentRegions.map(region => region.id), [...request.assets.filter(asset => asset.role === 'source').map(asset => asset.id), ...(currentRegions !== null && request.regionCapabilities?.length ? [GENERAL_IMAGE_CURRENT_ASSET_ID] : [])], nativeAdjustment, request.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(requirement => requirement.id), quality, [...diagnosticRasterSchemas(request), ...diagnosticCandidateSchemas(request)], criteriaRevisionSchemas(request), originalReference?.actionAvailableNow ? originalReference.targets : [], imageVariantsPlanning(request)?.maxVariantsNow ?? 0, request.assets.find(asset => asset.role === 'mask')?.id ?? null, regionMaskCapacity(request), { maxSteps: chainSteps, localExperiment: chainExperiment }, localRepairRegionMaskCapacity(request), multiPlan, batchReview, request.planDifficultyAllowed === true, request.branchInspectionPairs, request.roundForecast, actionAdmission, preservationChecks),
  };
}

/**
 * A whole-image preview at the image's own size (a candidate has the source's size). Inspecting it returns the same
 * pixels, yet in six of seven baseline tasks the critic spent a 5-17 s turn inspecting such a 480-500 px image whole
 * before its verdict; saying so in the metadata lets the model see it has nothing more to look at.
 */
function previewAtFullResolution(request: GeneralImageModelRequest, preview: GeneralImageModelRequest['previews'][number]): boolean {
  if (preview.crop) return false;
  const asset = request.assets.find(entry => entry.id === preview.assetId) ?? (preview.role === 'candidate' ? request.assets.find(entry => entry.role === 'source') : undefined);
  return asset !== undefined && asset.width === preview.width && asset.height === preview.height;
}

/** Capability refusals name the proposal kind only; the failing check is in the source, never in provider text. */
const notAllowed = (proposal: GeneralImageProposal) => new GeneralImageModelTurnError('invalid-proposal', null, `${proposal.kind} proposal is not allowed by this request's capabilities`);

/** Semantic admission remains identical across model transports. Receipts belong to adapters. */
export function validateGeneralImageModelProposal(value: unknown, request: GeneralImageModelRequest): GeneralImageProposal {
  if (request.verification) {
    const proposal = isRecord(value) && Object.keys(value).length === 1 && Object.hasOwn(value, 'proposal')
      ? parseGeneralImageProposalForRole(value.proposal, request.role) : null;
    if (!proposal || !generalImageVerificationProposalAllowed(proposal, request)) {
      throw new GeneralImageModelTurnError('invalid-proposal', null, 'verification does not match the admitted checks or alternatives');
    }
    return proposal;
  }
  continuationReviewContext(request);
  const reviewed = request.role === 'critic' ? projectSourceComparison(value, request) : value;
  const proposal = modelProposal(reviewed, request.role, request.role === 'planner' ? request.methodPreparedReference : undefined, request.role === 'planner' ? request.methodSupportSet : undefined);
  if (!generalImageVerificationProposalAllowed(proposal, request)) throw notAllowed(proposal);
  const operationAllowlist = resolveGeneralImageTypedFamilyAllowlist(request.operationScene?.enabledTypedFamilies);
  if (!generalImageOperationReplyAllowed(proposal, request.operationScene, request.goal, operationAllowlist)) throw notAllowed(proposal);
  if (!generalImageLayerProgramReplyAllowed(proposal, request.layerProgram, request.imageServicesAllowed)) throw notAllowed(proposal);
  if (request.operationScene || request.layerProgram) return proposal;
  if (proposal.kind === 'round-forecast') {
    const context = request.roundForecast;
    if (!context || request.role !== 'planner') throw notAllowed(proposal);
    if (proposal.decision === 'stop') return proposal;
    if (proposal.additionalRounds > context.maxAdditionalRounds || proposal.findingIds.some(id => !context.openFindingIds.includes(id))) throw notAllowed(proposal);
    if (!isRecord(value) || !isRecord(value.proposal)) throw notAllowed(proposal);
    const action = validateGeneralImageModelProposal({ proposal: value.proposal.action }, { ...request, roundForecast: undefined });
    if (action.kind === 'round-forecast' || action.kind === 'finish' || action.kind === 'critique' || action.kind === 'batch-critique' || action.kind === 'verification') throw notAllowed(proposal);
    const error = generalImageNamedContinuationError(request, { ...proposal, action });
    if (error) throw new GeneralImageModelTurnError('invalid-proposal', null, error);
    return { ...proposal, action };
  }
  if (request.roundForecast) throw notAllowed(proposal);
  const refusal = generalImageContinuationRefusal(request.actionAdmission, generalImageContinuationBase(proposal), proposal.kind);
  if (refusal) throw new GeneralImageModelTurnError('invalid-proposal', null, refusal);
  if (!originalReferenceProposalAllowed(request, proposal, workingInputAllowed(request), repairInputContext(request) !== null)) throw notAllowed(proposal);
  const chainProposal = proposal.kind === 'chain' ? proposal : proposal.kind === 'plan' && proposal.initialAction?.kind === 'chain' ? proposal.initialAction : null;
  if (chainProposal && !generalImageRegionChainProposalAllowed(request, chainProposal)) throw notAllowed(proposal);
  if (request.role === 'planner' && (upscaleExceedsSourceDimensions(request) !== null || isRecolorPerimeterFleckRepair(request) || isCornerBadgeFleckRepair(request))
    && (proposal.kind === 'image-edit' || proposal.kind === 'image-edit-variants' || chainProposal?.edit != null)) {
    throw notAllowed(proposal);
  }
  if (isPostCandidateRepairRequest(request) && proposal.kind === 'experiment' && proposal.program.length > POST_CANDIDATE_REPAIR_PROGRAM_LIMIT) {
    throw new GeneralImageModelTurnError('invalid-proposal', null, 'post-candidate repair program exceeds 8000 characters');
  }
  if (!criteriaRevisionProposalAllowed(request, proposal)) throw notAllowed(proposal);
  if (!diagnosticCandidateProposalAllowed(request, proposal) || !diagnosticRasterProposalAllowed(request, proposal)) throw notAllowed(proposal);
  if (proposal.kind === 'experiment' && proposal.input === 'repair-integration' && (!localRepairInputContext(request) || proposal.targetRegionId !== undefined)) throw notAllowed(proposal);
  if (proposal.kind === 'experiment' && proposal.maskRegionIds && (proposal.maskRegionIds.length > (proposal.input === 'repair-integration' ? localRepairRegionMaskCapacity(request) : regionMaskCapacity(request)) || proposal.maskRegionIds.some(region => !regionMaskIds(request).includes(region)))) throw notAllowed(proposal);
  const currentRegions = currentRegionInputContext(request);
  const currentTarget = (id: string | undefined) => id !== undefined && (request.regions ?? []).some(region => region.id === id && region.sourceAssetId === GENERAL_IMAGE_CURRENT_ASSET_ID);
  if (proposal.kind === 'experiment' && proposal.input === GENERAL_IMAGE_CURRENT_ASSET_ID && !currentRegions?.some(region => region.id === proposal.targetRegionId)) throw notAllowed(proposal);
  const targetRegionId = proposal.kind === 'experiment' || proposal.kind === 'image-edit' ? proposal.targetRegionId : proposal.kind === 'compose' ? proposal.plan.regionId : proposal.kind === 'method-create' || proposal.kind === 'method-use' ? proposal.invocation.targetRegionId : undefined;
  if (currentTarget(targetRegionId) && !(proposal.kind === 'experiment' && proposal.input === GENERAL_IMAGE_CURRENT_ASSET_ID)) throw notAllowed(proposal);
  if (proposal.kind === 'native-adjustment-step' && !nativeAdjustmentProposalAllowed(request, proposal)) throw notAllowed(proposal);
  if (proposal.kind === 'image-edit-variants') {
    const capacity = imageVariantsPlanning(request);
    const source = request.assets.find(asset => asset.role === 'source');
    const mask = request.assets.find(asset => asset.role === 'mask');
    const count = proposal.variants.length;
    if (!capacity || !source || count !== 2 && count !== 3 || count > capacity.maxVariantsNow || proposal.maskAssetId !== (mask?.id ?? null)
      || !imageVariantsFitBounds({ width: source.width, height: source.height, hasMask: mask !== undefined, variants: count, availableCandidateSlots: capacity.candidateSlots })) throw notAllowed(proposal);
    const visual = new Set(request.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(requirement => requirement.id));
    if (proposal.requirementIds?.some(id => !visual.has(id))) throw notAllowed(proposal);
  }
  if (proposal.kind === 'image-edit') {
    const source = request.assets.find(asset => asset.role === 'source'); const mask = request.assets.find(asset => asset.role === 'mask');
    if (proposal.sourceAssetId === GENERAL_IMAGE_CURRENT_ASSET_ID) {
      if (!workingInputAllowed(request) || proposal.targetRegionId !== undefined || proposal.maskAssetId !== (mask?.id ?? null)) throw notAllowed(proposal);
    } else if (proposal.sourceAssetId === GENERAL_IMAGE_REPAIR_ASSET_ID) {
      if (!repairInputContext(request) || proposal.targetRegionId !== undefined || proposal.maskAssetId !== (mask?.id ?? null)) throw notAllowed(proposal);
    } else if (!source || proposal.sourceAssetId !== source.id) throw notAllowed(proposal);
  }
  if (proposal.kind === 'inspect' && proposal.views.some(view => !inspectionAssetIds(request).includes(view.assetId))) throw notAllowed(proposal);
  const batchReview = batchReviewContext(request);
  if (request.role === 'critic' && batchReview) {
    if (proposal.kind === 'critique') throw notAllowed(proposal);
    if (proposal.kind === 'inspect' && !batchInspectionShortlist(batchReview, proposal)) {
      throw new GeneralImageModelTurnError('invalid-proposal', null, 'batch crops require a declared shortlist of two candidates and may only cite those candidates');
    }
    if (proposal.kind === 'batch-critique') {
      const expectedLabels = batchReview.candidates.map(candidate => candidate.label);
      const labelSet = new Set(expectedLabels);
      if (proposal.ranking.length !== expectedLabels.length || proposal.ranking.some(label => !labelSet.has(label)) || proposal.winnerLabel !== proposal.ranking[0]) {
        throw new GeneralImageModelTurnError('invalid-proposal', null, 'batch-critique ranking must list every batch candidate label exactly once');
      }
      if (!batchRankingMatchesShortlist(batchReview, proposal.ranking)) {
        throw new GeneralImageModelTurnError('invalid-proposal', null, 'batch-critique ranking must retain the declared top two');
      }
      const visualReqIds = new Set(request.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(requirement => requirement.id));
      for (const entry of proposal.candidates) {
        if (!labelSet.has(entry.label)) throw new GeneralImageModelTurnError('invalid-proposal', null, 'batch-critique cites an unknown candidate label');
        if (entry.metRequirementIds.some(id => !visualReqIds.has(id)) || entry.unmetRequirementIds.some(id => !visualReqIds.has(id))) {
          throw new GeneralImageModelTurnError('invalid-proposal', null, 'batch-critique cites an unknown requirement id');
        }
        if (entry.findings.some(finding => !visualReqIds.has(finding.requirementId))) {
          throw new GeneralImageModelTurnError('invalid-proposal', null, 'batch-critique finding cites an unknown requirement id');
        }
      }
      if (!batchCritiqueHasCompleteVerdicts(proposal, visualReqIds)) {
        throw new GeneralImageModelTurnError('invalid-proposal', null, 'batch accept and revise verdicts must list every visual requirement exactly once as met or unmet');
      }
    }
  } else if (proposal.kind === 'batch-critique' || proposal.kind === 'inspect' && proposal.shortlist) {
    throw notAllowed(proposal);
  }
  if (proposal.kind === 'multi-plan') {
    const multiPlan = multiPlanPlanning(request);
    if (!multiPlan || proposal.plans.length < multiPlan.minPlans || proposal.plans.length > multiPlan.maxPlans) throw notAllowed(proposal);
    const duplicate = findNearDuplicateMultiPlanBranches(proposal.plans);
    if (duplicate !== null) {
      throw new GeneralImageModelTurnError('invalid-proposal', null, `multi-plan branches ${duplicate.firstIndex + 1} and ${duplicate.duplicateIndex + 1} are near-duplicates (${duplicate.reason}). Use unique ids, strategy names and helper sets.`);
    }
    const visualReqIds = new Set(request.requirements.filter(requirement => !requirement.proof || requirement.proof.kind === 'visual').map(requirement => requirement.id));
    for (const { action } of proposal.plans) {
      if (action.program.length > multiPlan.maxProgramCharacters) {
        throw new GeneralImageModelTurnError('invalid-proposal', null, `multi-plan branch program exceeds ${multiPlan.maxProgramCharacters} characters`);
      }
      if (action.targetRegionId === undefined ? !multiPlan.useTaskMask : !multiPlan.targetRegionIds.includes(action.targetRegionId)) {
        throw new GeneralImageModelTurnError('invalid-proposal', null, 'multi-plan needs a listed targetRegionId or an available task mask. Read-only maskRegionIds cannot supply the edit footprint.');
      }
      if (action.requirementIds?.some(id => !visualReqIds.has(id))
        || action.maskRegionIds && (action.maskRegionIds.length > multiPlan.maxAuxiliaryMasks || action.maskRegionIds.some(id => !multiPlan.auxiliaryRegionIds.includes(id)))) throw notAllowed(proposal);
    }
  }
  if (request.remainingMethodCreations === 0 && proposal.kind === 'method-create') throw notAllowed(proposal);
  const regionProposal = proposal.kind === 'region' ? proposal : proposal.kind === 'plan' && proposal.initialAction?.kind === 'region' ? proposal.initialAction : null;
  if (regionProposal) {
    const operation = regionProposal.operation;
    if (operation.kind === 'segment') {
      const source = request.assets.find(asset => asset.role === 'source');
      if (operation.sourceAssetId === GENERAL_IMAGE_CURRENT_ASSET_ID ? currentRegions === null || !request.regionCapabilities?.some(capability => capability.modelId === operation.modelId && capability.scoreModes.some(mode => mode.promptKind === operation.prompt.kind)) : operation.sourceAssetId !== source?.id) throw notAllowed(proposal);
    } else {
      const ids = operation.kind === 'refine' ? [operation.regionId] : operation.regionIds;
      if (ids.some(currentTarget)) {
        const regions = ids.map(id => currentRegions?.find(region => region.id === id));
        if (regions.some(region => !region) || new Set(regions.map(region => region?.sourceSha256)).size !== 1) throw notAllowed(proposal);
      }
    }
  }
  if (request.remainingRegionOperations === 0 && regionProposal) throw notAllowed(proposal);
  if (regionProposal?.zeroMatchFallback && !request.regionCapabilities?.some(capability => capability.modelId === regionProposal.zeroMatchFallback!.modelId && capability.scoreModes.some(mode => mode.promptKind === 'geometric'))) throw notAllowed(proposal);
  if (request.planRequired && proposal.kind !== 'plan' && proposal.kind !== 'question' && !(proposal.kind === 'finish' && proposal.outcome === 'unsupported')) throw notAllowed(proposal);
  if (proposal.kind === 'method-create' && proposal.definition.artifact.kind === 'image-service' && !request.imageServicesAllowed) throw notAllowed(proposal);
  if (proposal.kind === 'method-create' && proposal.definition.schema !== 'general-image-method-v5' && proposal.definition.regionPreparation && (request.remainingRegionOperations === 0 || !(proposal.definition.schema === 'general-image-method-v4' ? request.shareEvidence && request.assets.filter(asset => asset.role === 'reference').length === 1 && matchesGeneralImageMethodPreparedReferenceCapability(proposal.definition, request.methodPreparedReference) : matchesGeneralImageMethodRegionPreparationCapability(proposal.definition, request.methodRegionPreparation)))) throw notAllowed(proposal);
  if (proposal.kind === 'method-create' && proposal.definition.schema === 'general-image-method-v5') {
    if (!request.shareEvidence || request.assets.some(asset => asset.role === 'reference') || !matchesGeneralImageMethodSupportSetCapability(proposal.definition, request.methodSupportSet) || proposal.invocation.referenceBindings.length !== 0 || proposal.invocation.targetRegionId !== undefined || generalImageMethodSupportSetBounds(proposal.definition.regionPreparation).operations > (request.remainingRegionOperations ?? GENERAL_IMAGE_REGION_LIMITS.maxRegionOperations)) throw notAllowed(proposal);
  }
  if (proposal.kind === 'method-create' && proposal.definition.schema === 'general-image-method-v4') {
    const reference = request.assets.filter(asset => asset.role === 'reference');
    const binding = proposal.invocation.referenceBindings;
    if (reference.length !== 1 || binding.length !== 1 || binding[0]?.assetId !== reference[0]?.id || binding[0]?.name !== proposal.definition.referenceSlots[0]?.name || proposal.invocation.targetRegionId !== undefined) throw notAllowed(proposal);
  }
  if (proposal.kind === 'method-use') {
    const metadata = request.methods?.find(method => method.methodId === proposal.methodId && method.contentDigest === proposal.contentDigest);
    const loaded = request.loadedMethod?.methodId === proposal.methodId && request.loadedMethod.contentDigest === proposal.contentDigest ? request.loadedMethod : undefined;
    if (metadata?.schema === 'general-image-method-v5' || loaded?.definition.schema === 'general-image-method-v5') {
      const prepared = loaded?.definition ?? metadata;
      if (!request.shareEvidence || request.assets.some(asset => asset.role === 'reference') || !prepared || !matchesGeneralImageMethodSupportSetCapability(prepared, request.methodSupportSet) || proposal.invocation.referenceBindings.length !== 0 || proposal.invocation.targetRegionId !== undefined) throw notAllowed(proposal);
    }
    if (metadata?.schema === 'general-image-method-v4' || loaded?.definition.schema === 'general-image-method-v4') {
      const capability = parseGeneralImageMethodPreparedReferenceCapability(request.methodPreparedReference);
      const references = request.assets.filter(asset => asset.role === 'reference');
      const slot = loaded?.definition.referenceSlots[0] ?? metadata?.referenceSlots[0];
      if (!request.shareEvidence || request.remainingRegionOperations === 0 || capability?.ready !== true || references.length !== 1 || proposal.invocation.referenceBindings.length !== 1 || proposal.invocation.referenceBindings[0]?.assetId !== references[0]?.id || proposal.invocation.referenceBindings[0]?.name !== slot?.name || proposal.invocation.targetRegionId !== undefined || loaded && !matchesGeneralImageMethodPreparedReferenceCapability(loaded.definition, request.methodPreparedReference)) throw notAllowed(proposal);
    }
  }
  if (proposal.kind === 'method-create' && request.routing.route !== 'repair') throw notAllowed(proposal);
  if (proposal.kind === 'plan' && (!request.planAllowed || proposal.difficulty !== undefined && request.planDifficultyAllowed !== true)) throw notAllowed(proposal);
  return proposal;
}

// Authoring has a separate sample-only grant and never inherits an ordinary task's targets or image service.
export { prepareMethodAuthoringContract, validateAuthoredMethod } from './methodAuthoring';
