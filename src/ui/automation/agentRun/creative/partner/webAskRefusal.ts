import type {
  CreativeAssignmentBriefV1,
  CreativeAssignmentClauseV1,
  CreativeAssignmentGraphV1,
  CreativeAssignmentSourceV1,
} from '@/lib/automation/agent/creativePartner/assignmentTypes';
import {
  autoCorrectionKind,
  namedCorrectionKind,
  readVagueMessageV1,
  statisticsForAskV1,
} from '@/lib/automation/agent/creativePartner/autoCorrectionRequest';
import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { isStraightenRequestV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { readInPlaceWish } from '@/lib/automation/agent/creativePartner/inPlaceWishes';
import { readCreativeAssignmentEarlierReferenceV1 } from '@/lib/automation/agent/creativePartner/earlierKeepWords';
import {
  canDraftCreativeAssignmentInRegionV1,
  creativeAssignmentFollowUpV1,
  interpretCreativeAssignmentLocallyV1,
  isCreativeAssignmentInspectionQuestionV1,
  type CreativeAssignmentEarlierKeepV1,
} from '@/lib/automation/agent/creativePartner/intentCompiler';
import { readWholeFrameLook } from '@/lib/automation/agent/creativePartner/lightBackgroundProduct';
import { readMarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import { readColourCastRequest, readMeasuredWish } from '@/lib/automation/agent/creativePartner/namedProblems';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { readBackgroundFrameCompoundV1, readBackgroundReplacementRequestV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { readNamedObjectRequestV1 } from '@/lib/automation/agent/creativePartner/regions/namedObject';
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { readSubjectCorrectionV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCorrection';
import { isMatchPhotoToOthersRequest, readAskSetRequest, type AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { isAskKeepConfirmation, readSteeringFollowUpPhraseV1 } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { readTapWish, thingToFindV1 } from '@/lib/automation/agent/creativePartner/tapWish';
import { isVagueBackdropAskV1, vagueBackdropWordsV1 } from '@/lib/automation/agent/creativePartner/vagueAskReading';
import { readWhyQuestionV1 } from '@/lib/automation/agent/creativePartner/whyQuestion';
import { readLocalFrameRequest, readLocalResizeRequest } from '@/lib/automation/generalImage/localFrameRequest';
import { asksForNoChange } from '@/lib/automation/generalImage/noChangeRequest';
import { isWorkFromAList, isWorkOnTheFiles, keepsSomethingApart } from '@/lib/automation/generalImage/workOnTheFiles';
import { sureCommands } from '@/lib/command/askEditorCommands';
import { isCableRemovalRequest } from '@/lib/command/cableRemovalRequest';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { commandForFigures } from '@/lib/command/commandValues';
import { imageEngineFallbackKind } from '@/lib/command/imageEngineFallbackKind';
import { isSpotHealRequest, readRetouchRemoveTarget } from '@/lib/command/spotHealRequest';
import { readThingsToTakeOut } from '@/lib/command/thingsToTakeOut';
import { windowsWishedFor } from '@/lib/command/windowWishes';
import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import type { Document } from '@/model/Document';
import { isNonPhotoRequest, readAskToolOffer } from './askEnginePrompt';
import { askNamesUnreadObjectV1, askOnDeviceHasOwnWayV1 } from './askOnDevice';
import { askCutoutServedOnDevice } from './host/askCutoutRoute';
import { askPhotoReuseRequest } from './host/askDocumentConversations';
import { splitKeepUndoPrefix } from './host/askKeepUndoWords';
import { isSetDoneHere } from './host/askSetWordRouting';
import { isOnDeviceFollowUp } from './host/askTakeBackAction';
import { hasNamedLayerAskOffer } from './useAskToolOffer';

/**
 * Why Ask in the browser refuses a wish before sending or changing anything:
 * - `cutout`, `remove-and-fill`, `find-by-name`: needs a vision model the browser lacks at the needed quality.
 * - `missing-road`: needs no vision model, only a multi-step road the browser does not have yet.
 */
export type WebAskRefusalReason = 'cutout' | 'remove-and-fill' | 'find-by-name' | 'missing-road';

export type WebAskSupportedPart =
  | Readonly<{ kind: 'photo'; label: string; words: string }>
  | Readonly<{ kind: 'set'; label: string; intent: AskSetCompiledIntent }>;

export interface WebAskRefusal {
  readonly wish: string;
  readonly reason: WebAskRefusalReason;
  readonly part: WebAskSupportedPart | null;
}

export interface PlanWebAskRefusalInput {
  readonly text: string;
  readonly document: Document | null;
  readonly photoStatistics: PhotoStatistics | null;
  readonly availableSetCount: number;
  readonly setCompiled: AskSetCompiledIntent | null;
  readonly markedArea: boolean;
  readonly hasTransparentGround: boolean;
  readonly hasDraft: boolean;
  readonly editorCommands: readonly PaletteCommand[];
  readonly earlierKeep?: CreativeAssignmentEarlierKeepV1 | null;
}

const UNREAD_DIGEST = '0'.repeat(64);
const CONTENT_AWARE_FILL_ID = 'editor.edit.content-aware-fill';

/**
 * Browser-only refusal gate: inactive in the Mac app (`programBox !== null`) and in agentic browser builds
 * (`__AGENTIC_PROVIDERS__ === true`) where the older BYO-key / local-engine road stays available.
 */
export function canRefuseInWebBrowser(
  host: Pick<PlatformHost, 'programBox'> = getPlatformHost(),
  agenticProviders: boolean = typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__,
): boolean {
  return host.programBox === null && !agenticProviders;
}

function capitalizeButtonLabel(words: string): string {
  const cleaned = words.trim().replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ');
  return cleaned ? `${cleaned[0]!.toUpperCase()}${cleaned.slice(1)}` : '';
}

function hasExactNonFillCommand(commands: readonly PaletteCommand[], words: string): boolean {
  if (windowsWishedFor(commands, words).length > 0) return true;
  if (sureCommands(commands, words).some(command => command.id !== CONTENT_AWARE_FILL_ID)) return true;
  if (commandForFigures(commands, words) !== null) return true;
  const offer = readAskToolOffer(commands, [words], words, false, null);
  return offer.complete && !offer.nearest && offer.commands.length > 0
    && !offer.commands.some(command => command.id === CONTENT_AWARE_FILL_ID);
}

function stepNeedsRemoveAndFill(words: string, markedArea: boolean): boolean {
  if (markedArea) return false;
  if (isSpotHealRequest(words) || isCableRemovalRequest(words)) return false;
  if (readMarkRemovalRequest(words, { markedArea })?.supported) return false;
  const taken = readThingsToTakeOut(words);
  if (taken && taken.some(thing => thing.length > 0)) return true;
  const tap = readTapWish(words);
  if (tap?.takesOut && tap.thing.length > 0) return true;
  return readRetouchRemoveTarget(words) !== null;
}

function stepNeedsFindByName(words: string, markedArea: boolean, hasTransparentGround: boolean): boolean {
  if (markedArea) return false;
  if (thingToFindV1(words) !== '') return true;
  if (askNamesUnreadObjectV1(words)) return true;
  if (!hasTransparentGround && readNamedObjectRequestV1(words) !== null) return true;
  return false;
}

function stepNeedsCutout(
  words: string,
  document: Document | null,
  photoStatistics: PhotoStatistics | null,
  markedArea: boolean,
  hasTransparentGround: boolean,
): boolean {
  if (markedArea || hasTransparentGround) return false;
  if (askCutoutServedOnDevice(words)) return true;
  if (readBackgroundReplacementRequestV1(words) !== null || readBackgroundFrameCompoundV1(words) !== null) return true;
  const frame = readLocalFrameRequest(words);
  if (frame?.background) return true;
  if (imageEngineFallbackKind(words) === 'background') return true;
  if (isVagueBackdropAskV1(words) || (photoStatistics !== null && vagueBackdropWordsV1(words, photoStatistics) !== null)) return true;
  const subjectBg = readSubjectBackgroundRequest(words, 'local', document ?? undefined);
  if (subjectBg && subjectBg.some(request => request.target === 'background' || request.target === 'subject')) return true;
  if (readSubjectCorrectionV1(words) !== null) return true;
  const asSet = readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: 2 });
  if (asSet?.backgroundFill && !asSet.backgroundFill.preserveBackground) return true;
  return false;
}

function modelReasonForStep(
  words: string,
  document: Document | null,
  photoStatistics: PhotoStatistics | null,
  markedArea: boolean,
  hasTransparentGround: boolean,
): Exclude<WebAskRefusalReason, 'missing-road'> | null {
  // Check explicit background/cutout before remove-and-fill and named-object finder so
  // "make the background white" and "cut out every product" report cutout (not remove-and-fill),
  // while "make the jacket green" (subject target + named thing) reports find-by-name.
  if (!markedArea && !hasTransparentGround && (
    askCutoutServedOnDevice(words)
    || readBackgroundReplacementRequestV1(words) !== null
    || readBackgroundFrameCompoundV1(words) !== null
    || readLocalFrameRequest(words)?.background != null
    || imageEngineFallbackKind(words) === 'background'
    || isVagueBackdropAskV1(words)
    || (photoStatistics !== null && vagueBackdropWordsV1(words, photoStatistics) !== null)
    || readSubjectBackgroundRequest(words, 'local', document ?? undefined)?.some(request => request.target === 'background') === true
    || readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: 2 })?.backgroundFill?.transparent === true
  )) return 'cutout';
  if (stepNeedsRemoveAndFill(words, markedArea)) return 'remove-and-fill';
  if (stepNeedsFindByName(words, markedArea, hasTransparentGround)) return 'find-by-name';
  if (stepNeedsCutout(words, document, photoStatistics, markedArea, hasTransparentGround)) return 'cutout';
  return null;
}

function sourceOfDocument(document: Document): CreativeAssignmentSourceV1 {
  return {
    documentId: document.id,
    revision: document.revision,
    replacementEpoch: 0,
    historyEpoch: 0,
    resourceGeneration: 1,
    rendererGeneration: 1,
    width: document.width,
    height: document.height,
    sourceDigest: UNREAD_DIGEST,
    sourceDigestAlgorithm: 'sha256-native-source-v1',
    sourceTier: 'S0',
  };
}

function interpretLocallyForPlan(
  text: string,
  document: Document,
  photoStatistics: PhotoStatistics | null,
  earlierKeep?: CreativeAssignmentEarlierKeepV1 | null,
) {
  const wholeFrame = readWholeFrameLook(text);
  const words = wholeFrame.text.trim();
  if (!words) return null;
  const source = sourceOfDocument(document);
  const emptyGraph: CreativeAssignmentGraphV1 = {
    version: 'creative-assignment-graph-v1',
    sourceDigest: UNREAD_DIGEST,
    operations: [],
    regions: [],
    protection: null,
  };
  const baseBrief: CreativeAssignmentBriefV1 = {
    version: 'creative-assignment-v1',
    assignmentId: 'web-ask-refusal-check',
    originalText: words,
    intentRevision: 1,
    involvement: 'collaborate',
    context: null,
    clauses: [],
  };
  try {
    return interpretCreativeAssignmentLocallyV1({
      attempt: {
        sessionId: baseBrief.assignmentId,
        assignmentId: baseBrief.assignmentId,
        intentRevision: 1,
        workEpoch: 1,
        attemptId: `${baseBrief.assignmentId}:1`,
        source,
        parentBranchId: null,
        origin: 'local',
      },
      brief: baseBrief,
      graph: emptyGraph,
      currentDraft: null,
      scope: { kind: 'whole-photo' },
      text: words,
      conversation: {
        lastChange: null,
        lastStep: null,
        firstStep: null,
        baselineGraph: emptyGraph,
        triedDirections: [],
        earlierKeep: earlierKeep ?? null,
      },
      photoStatistics: statisticsForAskV1(words, photoStatistics),
    });
  } catch {
    return null;
  }
}

function stepServedWithoutModel(
  words: string,
  document: Document,
  photoStatistics: PhotoStatistics | null,
  markedArea: boolean,
  hasTransparentGround: boolean,
  editorCommands: readonly PaletteCommand[],
  earlierKeep?: CreativeAssignmentEarlierKeepV1 | null,
): boolean {
  if (modelReasonForStep(words, document, photoStatistics, markedArea, hasTransparentGround) !== null) return false;
  if (isSpotHealRequest(words) || isCableRemovalRequest(words)) return true;
  if (readMarkRemovalRequest(words, { markedArea })?.supported) return true;
  if (markedArea && (
    canDraftCreativeAssignmentInRegionV1(words, sourceOfDocument(document))
    || readThingsToTakeOut(words) !== null
    || readTapWish(words)?.takesOut === true
    || readRetouchRemoveTarget(words) !== null
  )) return true;
  if (hasTransparentGround && (askCutoutServedOnDevice(words) || readSubjectBackgroundRequest(words, 'local', document) !== null)) return true;
  if (readInPlaceWish(words) !== null) return true;
  if (readLocalResizeRequest(words) !== null) return true;
  if (hasNamedLayerAskOffer(document, editorCommands, words)) return true;
  if (hasExactNonFillCommand(editorCommands, words)) return true;
  if (
    autoCorrectionKind(words) !== null
    || namedCorrectionKind(words) !== null
    || readMeasuredWish(words) !== null
    || readColourCastRequest(words) !== null
    || isStraightenRequestV1(words)
    || readVagueMessageV1(words) !== null
    || (hasTransparentGround && askOnDeviceHasOwnWayV1(words))
  ) return true;

  const interpreted = interpretLocallyForPlan(words, document, photoStatistics, earlierKeep);
  if (!interpreted || interpreted.code !== 'interpreted' || interpreted.brief.clauses.length === 0) return false;
  return interpreted.brief.clauses.every(clause => clauseServedWithoutModel(clause, document, markedArea, hasTransparentGround));
}

function clauseServedWithoutModel(
  clause: CreativeAssignmentClauseV1,
  document: Document,
  markedArea: boolean,
  hasTransparentGround: boolean,
): boolean {
  if (clause.support === 'executable' || clause.support === 'already-satisfied') return true;
  if (clause.support === 'needs-clarification') return true;
  if (clause.support === 'needs-target') {
    return markedArea || hasTransparentGround || canDraftCreativeAssignmentInRegionV1(clause.wording, sourceOfDocument(document));
  }
  return clause.support === 'guided' && clause.operation !== null;
}

function planSetRefusal(
  wish: string,
  setCompiled: AskSetCompiledIntent,
  editorCommands: readonly PaletteCommand[],
): WebAskRefusal | null {
  const needsCutout = setCompiled.backgroundFill !== null && !setCompiled.backgroundFill.preserveBackground;
  const engineWords = setCompiled.engineStepWords?.trim() ?? '';
  const keptApart = keepsSomethingApart(setCompiled.directAdjustmentWords);
  if (!needsCutout && isSetDoneHere(setCompiled)) return null;

  let reason: WebAskRefusalReason = 'missing-road';
  if (needsCutout) {
    reason = 'cutout';
  } else if (engineWords) {
    reason = modelReasonForStep(engineWords, null, null, false, false) ?? 'missing-road';
  } else if (keptApart) {
    reason = 'missing-road';
  }

  // Only offer the no-model part of a set when it is genuinely useful on its own (never offer a cutout part).
  let part: WebAskSupportedPart | null = null;
  if (!keptApart) {
    if (setCompiled.directAdjustmentWords) {
      const label = capitalizeButtonLabel(setCompiled.directAdjustmentWords);
      part = {
        kind: 'set',
        label,
        intent: {
          ...setCompiled,
          originalText: setCompiled.directAdjustmentWords,
          summaryLabel: label,
          backgroundFill: null,
          engineStepWords: null,
        },
      };
    } else if (setCompiled.backgroundFill?.frameShape === 'square') {
      const label = 'Crop square';
      part = {
        kind: 'set',
        label,
        intent: {
          ...setCompiled,
          originalText: 'crop square',
          summaryLabel: label,
          backgroundFill: null,
          directAdjustmentWords: 'crop square',
          engineStepWords: null,
        },
      };
    } else if (setCompiled.toneMatch !== 'none') {
      const label = 'Match Lighting and Color';
      part = {
        kind: 'set',
        label,
        intent: {
          ...setCompiled,
          originalText: label,
          summaryLabel: label,
          backgroundFill: null,
          engineStepWords: null,
        },
      };
    }
  }
  // If the set itself has no model need and a non-fill editor command already answers it directly, do not refuse.
  if (reason === 'missing-road' && !part && hasExactNonFillCommand(editorCommands, wish)) return null;
  return { wish, reason, part };
}

/**
 * Decides from the app's own planners whether Ask in the browser must refuse this wish before anything is sent,
 * spent, or changed. Never uses a forbidden-word list: it asks what the app's planners need (a browser-missing
 * vision model, or a multi-step road not yet built in the browser).
 */
export function planWebAskRefusal(input: PlanWebAskRefusalInput): WebAskRefusal | null {
  const wish = input.text.trim();
  if (!wish) return null;

  const { document, photoStatistics, availableSetCount, setCompiled, markedArea, hasTransparentGround, hasDraft, editorCommands, earlierKeep } = input;
  const workOnFilesOrList = document === null ? isWorkOnTheFiles(wish) : isWorkFromAList(wish);

  // Polite/off-topic messages, non-edit questions, safety refusals, and follow-ups stay on their existing roads.
  if (!workOnFilesOrList && isNonPhotoRequest(wish)) return null;
  if (!workOnFilesOrList && asksForNoChange(wish)) return null;
  if (isUndressingWish(wish)) return null;
  if (readWhyQuestionV1(wish) !== null || isCreativeAssignmentInspectionQuestionV1(wish)) return null;
  if (
    isOnDeviceFollowUp(wish, hasDraft, [])
    || creativeAssignmentFollowUpV1(wish) !== null
    || readSteeringFollowUpPhraseV1(wish) !== null
    || splitKeepUndoPrefix(wish) !== null
    || isAskKeepConfirmation(wish)
    || askPhotoReuseRequest(wish) !== null
    || isMatchPhotoToOthersRequest(wish)
    || readCreativeAssignmentEarlierReferenceV1(wish) !== null
  ) return null;

  // Multi-photo set route (project page or explicit multi-photo target).
  if (setCompiled !== null) {
    return planSetRefusal(wish, setCompiled, editorCommands);
  }

  // Project page with no open photo and no usable on-device set plan.
  if (document === null) {
    if (availableSetCount <= 0) return null;
    if (!workOnFilesOrList && hasExactNonFillCommand(editorCommands, wish)) return null;
    const reason = modelReasonForStep(wish, null, null, false, false) ?? 'missing-road';
    return { wish, reason, part: null };
  }

  // Single-photo route: hand-marked areas and transparent cutouts never need a vision model.
  if (workOnFilesOrList) return { wish, reason: 'missing-road', part: null };

  const compound = readCreativeAssignmentCompoundStepsV1(wish, document);
  const steps = compound.steps.length > 0 ? compound.steps : [wish];

  if (steps.length > 1) {
    let firstModelReason: Exclude<WebAskRefusalReason, 'missing-road'> | null = null;
    let hasUnserved = false;
    const servedSteps: string[] = [];

    for (const step of steps) {
      const modelReason = modelReasonForStep(step, document, photoStatistics, markedArea, hasTransparentGround);
      if (modelReason !== null) {
        firstModelReason ??= modelReason;
        hasUnserved = true;
        continue;
      }
      if (stepServedWithoutModel(step, document, photoStatistics, markedArea, hasTransparentGround, editorCommands, earlierKeep)) {
        servedSteps.push(step);
      } else {
        hasUnserved = true;
      }
    }

    if (!hasUnserved) return null;

    const partWords = servedSteps.join(' and ');
    const part: WebAskSupportedPart | null = servedSteps.length > 0
      ? { kind: 'photo', label: capitalizeButtonLabel(partWords), words: partWords }
      : null;

    return {
      wish,
      reason: firstModelReason ?? 'missing-road',
      part,
    };
  }

  // Single-step wish on one photo.
  const modelReason = modelReasonForStep(wish, document, photoStatistics, markedArea, hasTransparentGround);
  if (modelReason !== null) {
    return { wish, reason: modelReason, part: null };
  }

  if (stepServedWithoutModel(wish, document, photoStatistics, markedArea, hasTransparentGround, editorCommands, earlierKeep)) {
    return null;
  }

  // In doubt about a small wish (clarification-only), try it as today instead of refusing.
  const interpreted = interpretLocallyForPlan(wish, document, photoStatistics, earlierKeep);
  if (
    interpreted
    && interpreted.code === 'interpreted'
    && interpreted.brief.clauses.length > 0
    && interpreted.brief.clauses.every(clause => clause.support === 'needs-clarification')
  ) {
    return null;
  }

  return { wish, reason: 'missing-road', part: null };
}
