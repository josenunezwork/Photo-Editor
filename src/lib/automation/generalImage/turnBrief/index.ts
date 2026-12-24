/**
 * The one place that builds what a layer-program model call gets: its words, its pictures and its answer format, for a
 * plan, a follow-up (`diff`), a point question, a repair, a review and a ranking. Only the worker loads this file.
 * The critic's own sentences come in `review.instructions` from reviewContract.ts (`buildReviewPromptPayload`,
 * `buildCandidateRankPromptPayload`): the browser writes them. Do not move them here without a chunk pin in
 * vite.config.ts: unpinned, a browser file in this folder closes a cycle between the image-core and method chunks.
 */
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import {
  generalImageLayerProgramSchema,
  isPersonSuppliedGeneralImageReference,
  LAYER_PROGRAM_ADJUST_PARAM_RULES,
  layerProgramOfferedAdjustOps,
  layerProgramOfferedOperations,
  layerProgramOfferedQueryKinds,
  layerProgramOffersNeedsNewPixels,
  layerProgramRepairFamilies,
  layerProgramRepairOffersExtension,
  layerProgramTurnUsesSurfaceFacts,
  withoutCompressionFlag,
  withoutPartSurfaceFacts,
  type GeneralImageLayerProgramContext,
} from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_LAYER_OPERATIONS } from '@/lib/automation/generalImage/operationRegistry';
import { DEFECT_ONLY_REVIEW_INSTRUCTIONS } from '@/lib/automation/generalImage/reviewContract';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { readVagueTargetRequest } from '@/lib/automation/generalImage/vagueTargetRequest';
import { markedAreaHint } from './markBrief';
import { listTurnBriefItems, type TurnBriefItem } from './sends';

export type { TurnBriefItem, TurnBriefSubject } from './sends';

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
  /** Fixed operation parameter declarations for transports that send the contract as plain text. */
  readonly declarations?: string;
}

export interface TurnBrief {
  readonly contract: GeneralImagePreparedModelContract;
  /** Everything `contract` sends, in its order. sendCardOutbound.test.ts reads the Send card's sentences against it. */
  readonly sends: readonly TurnBriefItem[];
}

// The repair and diff query kinds beyond the plan menu, each named only when the turn's schema offers it. Every idiom
// here must validate against the generated schema.
const REPAIR_QUERY_HINTS: readonly (readonly ['sam-points' | 'scattered-defects' | 'attached-shadow' | 'color-region', string])[] = [
  ['sam-points', 'sam-points (foreground and background [x,y] clicks, at most 8 each, optional box) for a part find missed or overran'],
  ['scattered-defects', 'scattered-defects (specks or dust on a surface; one speck inside near is enough)'],
  ['attached-shadow', 'attached-shadow (a grounded part’s cast shadow)'],
  ['color-region', 'color-region (a seed [x,y] on a stain and a near box around it that bounds writes)'],
];
const INNER_RING_HINT = ' protect {ring:A,px:-k} on a layer whose where is A shrinks it by k px.';
/** Added to the layer-program compile instruction only when the request leaves its target unnamed and the person marked nothing. */
export const VAGUE_TARGET_QUESTION_HINT = ' The request does not name its target: when more than one visible part could be meant, ask one question naming 2-4 of the visible candidates (by numbered scene pick or plain name) instead of guessing; when only one candidate is plausible, proceed.';

/** Plain wording for a JPEG / compression-artefact repair; deliberately narrow so ordinary edits never match. */
const COMPRESSION_WORDING = /\b(?:jpe?g|compression|blocky|blockiness|pixelat(?:ed|ion)|mosquito|deblock(?:ing)?)\b/iu;
/** Plain wording for light reflected off a product surface; ordinary brighten or colour edits never match. */
const GLARE_WORDING = /\b(?:glare|glary|glaring|reflections?|reflected light|shine|shiny|shininess|sheen|hot ?spots?|specular(?:ity)?|blown[- ]out highlights?|light bounce)\b/iu;
/**
 * Wording that asks a pasted object to take on the scene's light or colour; plain tone edits never match. Bare composite
 * or cutout wording does not: on the insertion bank's cutout composites the op helped 14 and hurt 15 of 40 (ground-composite's job).
 */
const HARMONIZE_WORDING = /\b(?:harmoni[sz](?:e|es|ed|ing|ation)|relight(?:s|ed|ing)?|pasted|blend(?:s|ed|ing)? (?:[\w’'-]+ ){0,3}?in(?:to)?|(?:match|matches|matching|fit|fits) (?:[\w’'-]+ ){0,3}?(?:lighting|light|colou?r cast|white balance)|(?:lighting|colou?r cast|white balance) (?:to )?match(?:es|ing)?)\b/iu;

/**
 * The program a repair turn sends: applied attempts only, so failed attempts' prose does not reach the planner (it
 * gets repair.failureBrief instead). A refused `model:` attempt stays: its reason is the admission rejection the next
 * reply must fix. The host keeps the full history; a program with nothing to prune is sent as is.
 */
function repairWireProgram(program: LayerProgram): LayerProgram {
  const kept = program.attempts.filter(entry => entry.outcome === 'applied'
    || entry.outcome === 'refused' && entry.sourceKind.startsWith('model:'));
  return kept.length === program.attempts.length ? program : { ...program, attempts: kept };
}

type AdjustParamRule = (typeof LAYER_PROGRAM_ADJUST_PARAM_RULES)[keyof typeof LAYER_PROGRAM_ADJUST_PARAM_RULES][string];

/** One parameter rule in the compact declaration form: `[min,max]` for a number, `["integer",min,max]`, or the choice list. */
function compactAdjustParamRule(rule: AdjustParamRule): unknown {
  if (rule.kind === 'choice') return rule.values;
  return rule.kind === 'integer' ? ['integer', rule.min, rule.max] : [rule.min, rule.max];
}

/**
 * The adjust-parameter declarations the compact (agy) contract sends as text. Every bound and choice of
 * `LAYER_PROGRAM_ADJUST_PARAM_RULES` is kept; only the per-parameter `{"kind","min","max"}` objects are written as
 * ranges, which halves the block (es-planprompt: 2,520 -> about 1,200 bytes on the plan turn).
 */
export function compactAdjustDeclarations(adjustParams: Readonly<Record<string, Readonly<Record<string, AdjustParamRule>>>>): string {
  const compact = Object.fromEntries(Object.entries(adjustParams).map(([op, params]) =>
    [op, Object.fromEntries(Object.entries(params).map(([name, rule]) => [name, compactAdjustParamRule(rule)]))]));
  return 'Adjustment parameter declarations (use only operations allowed by this request’s schema; a number parameter is '
    + `[min,max], an integer one ["integer",min,max], a choice the list of its values):\n${JSON.stringify({ adjustParams: compact })}`;
}

/** Plan turns only: do the doable parts and name the rest, instead of refusing a whole request for one part of it. */
export const PARTIAL_DECLINE_HINT = ' Do every part you can and list each part you will not do in declined; use cannot-meet only when no part is doable. When two asked parts contradict each other, ask a question with 2-4 concrete options instead of cannot-meet.';

/** Fresh plan turns only, beside the `coverage` list the schema offers there (goalCoverage.ts checks the reply). */
export const GOAL_COVERAGE_HINT = ' Account for the whole request in coverage: quote every part word for word from goal or directions, with by = the id of the intent that does it, declined-1 for the first declined entry (declined-2 for the second), or keep for words that ask for no edit (something to leave unchanged, or background). One entry per edit; leave no part out.';

/** Preview bytes remain separate so each transport can encode its own image parts. */
export function buildTurnBrief(
  request: GeneralImageModelRequest, lp: GeneralImageLayerProgramContext, compactLayerProgramPrompt = false,
): TurnBrief {
  // A repair scoped away from tone declares the five tone ops (plus any the program runs): the schema's enum.
  const allowedAdjustOps = layerProgramOfferedAdjustOps(lp);
  const adjustParams = Object.fromEntries(allowedAdjustOps.map(op => [op, LAYER_PROGRAM_ADJUST_PARAM_RULES[op]]));
  // repair-compression is offered when the scene measured JPEG artefacts or the person's words ask for it, and
  // repair-glare only on wording about reflected light, so neither crowds the menu (or the schema) of other requests.
  const compressionWanted = lp.scene.compressionArtefacts === true
    || COMPRESSION_WORDING.test([request.goal, ...request.userDirections].join(' '));
  const glareWanted = GLARE_WORDING.test([request.goal, ...request.userDirections].join(' '));
  // An attached look reference asks match-reference-look to match its light, not the scene around an object.
  const harmonizeWanted = lp.scene.toneReference !== true
    && HARMONIZE_WORDING.test([request.goal, ...request.userDirections].join(' '));
  // A program that already runs one of them keeps it on offer, so a repair or diff can re-emit that layer.
  const programOps = new Set([lp.currentProgram, lp.startingProgram].flatMap(program => program ? [...program.pre, ...program.post] : [])
    .flatMap(layer => layer.kind === 'patch' && 'op' in layer.source ? [layer.source.op] : []));
  const offer = {
    compression: compressionWanted || programOps.has('repair-compression'),
    glare: glareWanted || programOps.has('repair-glare'),
    harmonize: harmonizeWanted || programOps.has('harmonize-appearance'),
  };
  const operations = Object.fromEntries(layerProgramOfferedOperations(lp, offer)
    .map(kind => [kind, GENERAL_IMAGE_LAYER_OPERATIONS[kind].description]));
  const hasNumberedOverlay = request.shareEvidence
    && request.previews.some(preview => preview.assetId === 'scene-numbered-parts');
  const overlayHint = hasNumberedOverlay
    ? ' The attached scene-numbered-parts overlay draws numbered badges matching scene.parts[].pick.'
    : '';
  const reviewGroundingHint = lp.review?.groundingQuestions?.length
    ? '\nFor each grounding question choose the numbered candidate that matches the requested part in the scene-numbered-parts overlay. Return its queryId and selectedPick, or null when the match is uncertain. The numbered candidates are the only choices. Review any rendered edits separately.'
    : '';
  const startingProgramHint = lp.startingProgram
    ? ' A proven near-match startingProgram from program memory is already bound to this photo’s parts. Return a minimal layer-program-diff, retain unchanged layers, and set keepReframe true when geometry stays the same. If the starting program does not fit, use the diff to remove its layers and supply replacements.'
    : lp.startingProgramInfo
      ? ' startingProgramInfo describes a saved edit that could not be bound to this photo. Use it only as an example. Ground the current request on this photo and return a fresh plan.'
      : '';
  const generativeOffered = request.imageServicesAllowed && lp.scene.generativeEditAvailable === true
    && !lp.refusedRungs.includes('source:generative');
  const sourceHint = generativeOffered
    ? ' Choose a generative Source for photographic pixels that the input does not contain, such as outpaint. For removal, start with a tight grounded target and the on-device repair. Generate only if the bounded repair needs missing texture or structure. Prefer a single generative patch that covers the necessary edit. For crops, ordinary tone and colour, flat backgrounds, and other transformations of existing pixels, use the deterministic on-device operation first. When integrating a pasted subject into an existing scene, start with deterministic grounding for matching its tone and adding contact shadows. Reserve generation for genuinely missing scene effects that the local draft cannot provide. Keep the area tight with where and protect unchanged products, people and details with grounded mattes. For outpaint use frame.expand with the requested native pixel additions on each side (zero on sides that stay fixed), set width and height to 0, square to false, margin and marginPixels to null, padding to "auto", and omit subject. Then add a post patch with where={part:"frame-extension"} and detail="none". Ask the image service to fill just that added canvas and continue the scene across the seam. Use the person’s edit goal as the generative prompt and describe which photographed content to keep.'
    : ' Use deterministic on-device Sources such as fill, op, inpaint and asset.';
  // Only where the generative Source was withheld although the image service is configured (plannerGenerativeAdmission.ts).
  const needsNewPixelsHint = layerProgramOffersNeedsNewPixels(lp)
    ? ' If the request needs new photographic pixels that no offered on-device Source can make (an object, prop, lettering or scene content that is not in the photo), return layer-program-cannot-meet with needsNewPixels {reason} naming what must be generated; the device may then offer a generative Source. Set needsNewPixels to null for anything the offered Sources can do, and never use it for tone, colour, crop, resize, straightening, clean-up, removal, cut-out or background changes.'
    : '';
  const compressionHint = compressionWanted
    ? ' For JPEG artefacts, blockiness, mosquito ringing or pixelation, use the on-device op repair-compression in a pre patch on whole-photo with detail="none" and params={}; it is exact where nothing is measured, so do not use a generative Source for it.'
    : '';
  const glareHint = glareWanted
    ? ' For glare, shine, hotspots or reflections of light on a product, use the on-device op repair-glare in a pre patch with where on that product (or whole-photo), detail="none" and params={}; it recovers the colour and print under the reflection and leaves white print and white surfaces exact, so do not use a generative Source or a removal for it.'
    : '';
  const harmonizeHint = harmonizeWanted && !lp.refusedRungs.includes('source:op:harmonize-appearance')
    ? ' To make a pasted or composited object take on the scene’s light and colour cast, use the on-device op harmonize-appearance on that object’s matte, not adjust nodes or a generative Source.'
    : '';
  const localRemovalHint = ' For remove-mark, inpaint and match-ring, ground where in a specific mark or patch with a numbered pick, find, or mark-stroke query. Never select the whole photo for a local removal. For lettering or a graphic printed across a product, ground where in an overlay-strokes query (near: a box around the lettering) so only its strokes are filled from the product beside them; never a box over the lettering. Use detail="none" so the removed mark is not reintroduced as texture.';
  const hasPersonSuppliedReference = lp.scene.logoReference
    && (!request.assets.some(asset => asset.role === 'reference') || request.assets.some(isPersonSuppliedGeneralImageReference));
  const markPlacement = /^(?:(?:please|can you|could you|would you)\s+)*(?:add|apply|insert|paste|place|put|replace|swap)\s+(?:(?:the|a|an|my|our|old|new|existing|attached|replacement|corner)\s+)*(?:logo|badge|sticker|label|artwork|graphic|wordmark|mark)\b/iu
    .test(request.goal.trim());
  const referenceHint = !hasPersonSuppliedReference || lp.refusedRungs.includes('source:asset')
    ? ''
    : markPlacement
      ? ' The person attached the artwork to place (scene.logoReference); it stays on this device and is not among the previews. Place it with a patch whose source is {asset:"logo"} on the grounded target surface, and do not ask for the artwork. Use fit:"contain" with box:null, or fit:"corner-inset", when replacing an existing sticker, label or corner mark. When adding a logo, badge, sticker or mark onto a larger surface, keep where as the whole target surface panel (with protect excluding hardware, vents, borders or other features to keep clear), use fit:"mark", and set box (0..10000 normalized coordinates) whenever the person asks for a specific size or position on that surface (such as above vents or in a corner), or box:null for a centered mark.'
      : ' The person attached a reference (scene.logoReference). It stays on this device and is not among the previews. Use the person’s wording to decide whether it is artwork to place or a look or framing to match. Use source {asset:"logo"} only for artwork the person wants placed; for a look reference use the offered match-reference-look operation when applicable.';
  const selectionHint = lp.scene.hasUserMask
    ? ' Use where={part:"whole-photo"} only when the person explicitly asks to edit the entire selection. For a named target inside a selection use a grounded pick or find query for that target. Use a separate grounded protect matte for objects that should stay unchanged even where the selection overlaps them.'
    : '';
  const markHint = markedAreaHint(request, lp, hasPersonSuppliedReference);
  const repairTarget = lp.currentProgram && [...lp.currentProgram.pre, ...lp.currentProgram.post]
    .find(layer => layer.id === lp.repair?.targetLayerId);
  const compositeRepairHint = repairTarget?.kind === 'patch' && 'op' in repairTarget.source && repairTarget.source.op === 'ground-composite'
    ? ' For room integration, retain the deterministic grounding layer under its existing ID and add a separate generative patch for a missing contact or cast shadow on the adjacent floor. Use a grounded tight area at the contact, protect the product and people, and keep the existing floor texture, patterns and lines. Use deterministic tone controls on the product to match the existing lighting and preserve its geometry and identity details.'
    : '';
  const repairSourceHint = generativeOffered
    ? ' The deterministic draft has been reviewed. Replace the failing patch with a generative Source when the defect needs synthesized pixels (for example scene lighting, contact shadows or missing texture). Retain the grounded write area and protection for any photographed content the person wants kept. Use detail="none" when source texture would reintroduce what the person asked to remove.'
    : ' Choose a refined matte/query, a different on-device source, or a small touch-up layer with over set to the target layer id.';
  // A repair scoped to its target's family (layerProgramRepairFamilies) drops the guidance for sources it no longer offers.
  const repairFamilies = layerProgramRepairFamilies(lp);
  const repairRemovalHint = !repairFamilies || repairFamilies.some(family => family === 'removal' || family === 'mark') ? localRemovalHint : '';
  // Repair and diff turns aim at what a reviewed draft showed: they name only the extra query kinds their schema offers.
  const extraQueries = lp.mode === 'repair' || lp.mode === 'diff' ? REPAIR_QUERY_HINTS.filter(([kind]) => layerProgramOfferedQueryKinds(lp).includes(kind)) : [];
  const repairQueryHint = (extraQueries.length > 0 ? ` Queries may also be ${extraQueries.map(([, hint]) => hint).join('; ')}.` : '')
    + (lp.mode === 'repair' || lp.mode === 'diff' ? INNER_RING_HINT : '');
  const extensionHint = (singular: boolean) => layerProgramRepairOffersExtension(lp)
    ? ` For ${singular ? 'an extension-only layer' : 'extension-only layers'} keep where={part:"frame-extension"}${singular ? ' in every replacement' : ''} and leave the frame intact.` : '';
  // Same literal as REPAIR_FINDING_STRIP_ID (generalImageProgramTask.ts); the worker does not import across that boundary.
  const repairStripId = 'repair-finding-before-after-diff4x';
  const repairStripHint = request.shareEvidence && request.previews.some(preview => preview.assetId === repairStripId)
    ? ` Preview ${repairStripId} crops the finding box as BEFORE | AFTER | 4x DIFF; magenta on BEFORE outlines where the draft wrote.`
    : '';
  const failureBriefHint = lp.mode === 'repair' && lp.repair?.failureBrief?.length
    ? ' repair.failureBrief lists what already failed on this photo; do not retry it.' : '';
  // Measured part facts reach only turns that can retone; elsewhere the scene is byte-identical to one without them.
  const surfaceFacts = layerProgramTurnUsesSurfaceFacts(lp);
  // The measured compression flag reaches the planner as the offer and its hint only, never as a scene key.
  const turnScene = withoutCompressionFlag(surfaceFacts ? lp.scene : withoutPartSurfaceFacts(lp.scene));
  const surfaceFactsHint = surfaceFacts && turnScene.parts.some(part => part.luma !== undefined)
    ? ` Part luma/rgb are measured means: set exposure/tone deltas from them${turnScene.parts.some(part => part.periodic)
      ? '; flat fills cannot match periodic parts' : ''}.` : '';
  // An unnamed target ("Remove the thing.") with no mark from the person: ask which visible part rather than guess.
  const vagueTargetHint = lp.mode === 'plan' && !lp.scene.hasUserMask && !request.assets.some(asset => asset.role === 'mask')
    && readVagueTargetRequest(request.goal, request.userDirections) ? VAGUE_TARGET_QUESTION_HINT : '';
  const reframeKinds = lp.scene.perspective && !lp.scene.hasUserMask ? 'frame, crop, straighten, perspective, or upscale' : 'frame, crop, straighten, or upscale';
  const instructions = lp.mode === 'review' && lp.review
    ? lp.review.candidateLabels
      ? `${lp.review.instructions}\nReturn a layer-program-rank proposal with that decision.`
      : `${compactLayerProgramPrompt ? 'Copy findings[].l verbatim from allowedLayerIds in the request JSON. ' : ''}${lp.review.instructions}${lp.review.instructions.includes(DEFECT_ONLY_REVIEW_INSTRUCTIONS) ? '' : `\n${DEFECT_ONLY_REVIEW_INSTRUCTIONS}`}${reviewGroundingHint}`
    : lp.mode === 'point'
      ? `Disambiguate the ambiguous grounding query in one turn.${overlayHint} Choose one numbered candidate pick from point.candidatePicks, or provide a tight normalized near box (0..10000) to seed segmentation and bound writes. Never invent a pick outside the list.`
      : lp.mode === 'repair'
        ? lp.repair?.openFindings
          ? `Return one layer-program-repair-findings reply with exactly one decision for every findingId in repair.openFindings. Use the visual evidence and the current program to judge feasibility together. Findings on the same region, root edit, or replayed layers may describe the same underlying defect. If no available operation can correct it, mark all such findings cannot and state the limitation briefly. Do not propose cosmetic retries for the same defect. Use fix-with-operation only for a distinct, actionable fix, with the actual queries, replacementLayers and reframe for that finding's targetLayerId. If one operation fixes several findings, give it to the highest-priority one and explain the shared cause on the others. Use fresh query IDs for changed queries and reference existing ones by ID. Check triedRungs, failedSources and refusedRungs.${failureBriefHint} Preserve the successful parts of the draft and protected detail.${extensionHint(false)}${repairStripHint}${repairSourceHint}${markHint}${repairRemovalHint}${repairQueryHint}${generativeOffered ? compositeRepairHint : ''}`
          : `Repair only the failing layer in the LayerProgram using the pinned doubt and visual evidence. ${compactLayerProgramPrompt ? 'Copy targetLayerId from repair.targetLayerId. ' : ''}Upstream layers in frozenLayerIds stay cached; downstream layers in replayLayerIds replay automatically. First decide whether an available, untried operation or genuinely distinct matte or query can fix the finding. Use triedRungs, refusedRungs and repair.failedSources to avoid repeating failed approaches.${failureBriefHint}${extensionHint(true)}${repairStripHint}${repairSourceHint}${markHint}${repairRemovalHint}${repairQueryHint}${generativeOffered ? compositeRepairHint : ''} Return layer-program-cannot-meet if no available option can fix the doubt, setting deliverBestDraft true and keeping reason and summary under 400 characters each.`
        : lp.mode === 'diff'
          ? 'Apply the person’s follow-up direction as a minimal diff to currentProgram in one turn. Keep unchanged layers intact, remove only layers that conflict, upsert modified or new layers with clear plain-language intent statements, and set keepReframe true unless geometry changes. When the person asks to back off or keep structural lines (such as door frame lines, door gaps, panel seams, or edges), add a grounded protect query (for example find "door frame lines") and tighten the patch layer. Ask a question only if the direction is ambiguous.' + sourceHint + markHint + localRemovalHint + repairQueryHint + compressionHint + glareHint + harmonizeHint
          : `Compile the request into one LayerProgram: pre layers on the source grid, at most one reframe (${reframeKinds}), and post layers on the output grid.${overlayHint} When a target is described by row, column, order, size, colour or count, preserve those words in the find noun so the device can check the mask. Point by numbered scene pick first ({ pick }), or request Tier-1 segmenter/classical parts on demand via queries (find with noun, count, optional within part, and optional near box 0..10000 to seed segmentation and bound writes; auto-hardware, interior-holes, auto-people, mark-stroke, or overlay-strokes for only the strokes of lettering printed over a surface). Use MatteExpr set algebra for where and protect; the device guarantees outside-matte pixels stay exact. Use non-destructive adjust nodes for ordinary tone and colour${lp.narrowAdjustSubset ? '' : ': levels for black and white points (midtone > 1 brightens), hue-saturation for one colour range, color-balance for separate shadow, midtone and highlight casts'}.${sourceHint}${needsNewPixelsHint}${referenceHint}${selectionHint}${markHint}${localRemovalHint}${compressionHint}${glareHint}${harmonizeHint}${startingProgramHint}${vagueTargetHint} State each layer’s intent in plain words. Ask a question only if answering it resolves an ambiguity; return layer-program-cannot-meet only if no available capability can satisfy the request.${lp.startingProgram ? '' : PARTIAL_DECLINE_HINT + GOAL_COVERAGE_HINT}`;
  const compound = lp.scene.perspectiveCompound;
  let cropHint = '';
  if (lp.mode === 'plan' || lp.mode === 'diff') {
    if (compound?.kind === 'output-crop') {
      cropHint = ` Use one reframe.kind=perspective with width=${compound.width} and height=${compound.height}. This corrects the verticals and crops the output in the same transform. Leave pre, post and queries empty.`;
    } else if (compound?.kind === 'tone') {
      cropHint = ` Use reframe.kind=perspective with width=0 and height=0. Put the requested tone in ${compound.position} as whole-photo exposure, brightness-contrast or shadows-highlights adjustments. Leave the other layer list and queries empty.`;
    } else {
      cropHint = ' For a tight product or detail crop, use reframe.kind=crop with a box enclosing the entire requested subject (0..10000 on the source). Margin is a fraction of the subject dimensions per side. Set width and height to requested pixels, native=true for an aspect-only pair, or both to 0 for an unconstrained native crop. Use padding=auto when the crop must keep the whole subject and its margin: the device adds plain backdrop only where that window leaves the photo, and a crop that fits is unchanged. Use the requested RGB for a named padding colour, and padding=refuse only when the person asks not to extend or pad the photo.'
        + ' For square or margin catalogue framing that keeps the whole product, use reframe.kind=frame, square=true, margin as a fraction, width=height=0, marginPixels=null, expand=null, and subject as the union of the product pick and any kept corner logo, and use expand only for fixed pixel padding with square=false and no subject or margin.';
    }
  }
  const metadata = lp.mode === 'review'
    ? {
        mode: lp.mode,
        goal: request.goal,
        allowedLayerIds: lp.review?.allowedLayerIds ?? [],
        ...(lp.review?.groundingQuestions?.length ? { groundingQuestions: lp.review.groundingQuestions } : {}),
        ...(lp.review?.deltaReview ? { deltaReview: lp.review.deltaReview } : {}),
      }
    : {
        mode: lp.mode,
        goal: request.goal,
        directions: request.userDirections,
        // Set only when the host sends a plan back because it left out part of the request.
        ...(lp.mode === 'plan' && request.feedback ? { feedback: request.feedback } : {}),
        scene: turnScene,
        // A point turn only picks a candidate, so it gets no operations menu.
        ...(lp.mode !== 'point' ? { operations } : {}),
        ...(!compactLayerProgramPrompt ? { adjustParams } : {}),
        refusedRungs: lp.refusedRungs,
        ...(lp.currentProgram ? { currentProgram: lp.mode === 'repair' ? repairWireProgram(lp.currentProgram) : lp.currentProgram } : {}),
        ...(lp.startingProgram ? { startingProgram: lp.startingProgram } : {}),
        ...(lp.startingProgramInfo ? { startingProgramInfo: lp.startingProgramInfo } : {}),
        ...(lp.repair ? { repair: lp.repair } : {}),
        ...(lp.point ? { point: lp.point } : {}),
        ...(lp.steer ? { steer: lp.steer } : {}),
      };
  const contract: GeneralImagePreparedModelContract = {
    instructions: instructions + cropHint + surfaceFactsHint + (lp.mode === 'plan' || lp.mode === 'repair' || lp.mode === 'diff'
      ? ` ${GENERAL_IMAGE_LAYER_PROGRAM_COPY.protectNounGuidance}` : ''),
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
    schema: generalImageLayerProgramSchema(lp, request.imageServicesAllowed, compactLayerProgramPrompt, offer),
    ...(compactLayerProgramPrompt && (lp.mode === 'plan' || lp.mode === 'diff' || lp.mode === 'repair')
      ? { declarations: compactAdjustDeclarations(adjustParams) }
      : {}),
  };
  return { contract, sends: listTurnBriefItems(lp.mode, metadata, request.shareEvidence ? request.previews : [], contract.declarations !== undefined) };
}
