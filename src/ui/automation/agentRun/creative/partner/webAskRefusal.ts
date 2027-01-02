import type { CreativeAssignmentBriefV1, CreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentReplyV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { autoCorrectionKind } from '@/lib/automation/agent/creativePartner/autoCorrectionRequest';
import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { describeImageEngineFallbackPlan } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import { readMarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { readBackgroundFrameCompoundV1, readBackgroundReplacementRequestV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { readNamedObjectRequestV1 } from '@/lib/automation/agent/creativePartner/regions/namedObject';
import { readSubjectRecolor } from '@/lib/automation/agent/creativePartner/regions/subjectRecolor';
import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { readAskSetRequest, type AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { readTapWish, thingToFindV1 } from '@/lib/automation/agent/creativePartner/tapWish';
import { asksForNewPicture } from '@/lib/automation/generalImage/newPictureRequest';
import { keepsSomethingApart } from '@/lib/automation/generalImage/workOnTheFiles';
import { sureCommands } from '@/lib/command/askEditorCommands';
import { isCableRemovalRequest } from '@/lib/command/cableRemovalRequest';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { imageEngineFallbackKind } from '@/lib/command/imageEngineFallbackKind';
import { isSpotHealRequest, readRetouchRemoveTarget } from '@/lib/command/spotHealRequest';
import { readNamedTakeBack } from '@/lib/command/steps/namedTakeBack';
import { readThingsToTakeOut } from '@/lib/command/thingsToTakeOut';
import type { Document } from '@/model/Document';
import { hasCableProbe } from '@/ui/canvas/findSpecksState';
import { askPointRequest, askRemovalTarget } from './askCopy';
import { answerWithoutAnEdit, readAskToolOffer } from './askEnginePrompt';
import { askNamesUnreadObjectV1, askOnDeviceGraphV1 } from './askOnDevice';
import { isSetDoneHere } from './host/askSetWordRouting';
import { withoutOtherUndo } from './useAskToolOffer';

export { canRefuseInWebBrowser, canRunBrowserSimplerCutout } from '@/lib/shell/macAppLink';

/** Why Ask in the browser says no at a road that the browser lacks. */
export type WebAskRefusalReason = 'cutout' | 'remove-and-fill' | 'find-by-name' | 'missing-road';

export type WebAskSupportedPart =
  | Readonly<{ kind: 'photo'; label: string; words: string }>
  | Readonly<{ kind: 'set'; label: string; intent: AskSetCompiledIntent }>;

export type WebAskSimplerCutout =
  | Readonly<{ kind: 'photo'; wish: string }>
  | Readonly<{ kind: 'set'; run: () => void }>;

export interface WebAskRefusal {
  readonly wish: string;
  readonly reason: WebAskRefusalReason;
  readonly part: WebAskSupportedPart | null;
  readonly simplerCutout?: WebAskSimplerCutout | null;
}

export interface WebAskDeadEnd {
  readonly messageId: string;
  readonly wish: string;
  readonly reason: WebAskRefusalReason;
  readonly dismissDraft: boolean;
  readonly simplerCutout?: boolean;
}

export interface SettledTurnDeadEndInput {
  readonly messageId: string;
  readonly words: string;
  readonly webCutoutRefused: boolean;
  readonly hasArea: boolean;
  readonly hasSelection: boolean;
  readonly isByClick: boolean;
  readonly tapWish: Readonly<{ takesOut: boolean }> | null;
  readonly liveDraftActive: boolean;
  readonly currentRequestDrafted: boolean;
  readonly toolsAnswerAll: boolean;
  readonly hasTools: boolean;
  readonly needsAreaHint: boolean;
  readonly needsLightingPoint: boolean;
  readonly needsLetteringProtection: boolean;
  readonly needsAnswer: boolean;
  readonly explicitQuestion: boolean;
  readonly hasOptions: boolean;
  readonly hasProtectionQuestion: boolean;
  readonly affectedWords: string;
  readonly onDeviceCannot: boolean;
  readonly specificLocalHint: boolean;
  readonly subjectBackgroundFailure: string | null;
  readonly areaRefused: boolean;
  readonly hasRemovalOrPoint: boolean;
  readonly markRemovalSupported: boolean;
  readonly unmetWords: readonly string[];
}

const CONTENT_AWARE_FILL_ID = 'editor.edit.content-aware-fill';
const CLEAR_GROUND_MIN_SHARE = 0.01;

function capitalizeButtonLabel(words: string): string {
  const cleaned = words.trim().replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ');
  return cleaned ? `${cleaned[0]!.toUpperCase()}${cleaned.slice(1)}` : '';
}

/** Reads clear ground straight from the photo's own RGBA pixels (1% clear + 1% solid). */
export function hasTransparentGroundInPixels(
  photo: Readonly<{ width: number; height: number; data: Uint8Array }> | null | undefined,
): boolean {
  if (!photo || photo.width < 1 || photo.height < 1 || photo.data.length < photo.width * photo.height * 4) return false;
  const least = photo.width * photo.height * CLEAR_GROUND_MIN_SHARE;
  let clear = 0;
  let solid = 0;
  for (let offset = 3; offset < photo.data.length; offset += 4) {
    const alpha = photo.data[offset]!;
    if (alpha === 0) clear += 1;
    else if (alpha >= 240) solid += 1;
    if (clear >= least && solid >= least) return true;
  }
  return false;
}

function isCutoutFallbackWords(words: string, isTransparent: boolean): boolean {
  if (isTransparent) return false;
  const setIntent = readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: 2 });
  return imageEngineFallbackKind(words) === 'background'
    || readBackgroundReplacementRequestV1(words) !== null
    || readBackgroundFrameCompoundV1(words) !== null
    || (setIntent !== null && hasOpaqueSetCutout(setIntent));
}

/** Classifies a wish only after every on-device road has declined or failed it. */
export function reasonForUnservedWords(
  words: string,
  kind: 'project' | 'unserved' | 'remove' | 'find',
  isTransparent = false,
): WebAskRefusalReason {
  if (kind === 'find') return 'find-by-name';
  if (kind === 'remove') return isCutoutFallbackWords(words, isTransparent) ? 'cutout' : 'remove-and-fill';
  if (isCutoutFallbackWords(words, isTransparent)) return 'cutout';
  if (
    readThingsToTakeOut(words)?.some(thing => thing.length > 0) === true
    || readTapWish(words)?.takesOut === true
    || readRetouchRemoveTarget(words) !== null
    || askRemovalTarget(words) !== null
    || askPointRequest(words)
  ) return 'remove-and-fill';
  if (thingToFindV1(words) !== '' || askNamesUnreadObjectV1(words) || (!isTransparent && readNamedObjectRequestV1(words) !== null)) {
    return 'find-by-name';
  }
  return 'missing-road';
}

function hasOpaqueSetCutout(intent: AskSetCompiledIntent): boolean {
  return (intent.backgroundFill !== null && !intent.backgroundFill.preserveBackground)
    || Object.values(intent.photoFills ?? {}).some(fill => !fill.preserveBackground);
}

/** Called right before starting a multi-photo set: null when this device runs the whole set. */
export function webRefusalReasonForSetIntent(intent: AskSetCompiledIntent): WebAskRefusalReason | null {
  if (hasOpaqueSetCutout(intent)) return 'cutout';
  if (isSetDoneHere(intent)) return null;
  if (intent.engineStepWords) return reasonForUnservedWords(intent.engineStepWords, 'unserved');
  return 'missing-road';
}

/** True when `main`'s browser simpler cut-out road can run the whole set (no remaining engine step). */
export function isSetSimplerCutoutEligible(intent: AskSetCompiledIntent): boolean {
  return intent.engineStepWords === null && hasOpaqueSetCutout(intent);
}

/** Offers the finished on-device half of a set only when it makes sense alone (never a cutout frame piece). */
export function extractSafeSetPart(intent: AskSetCompiledIntent): WebAskSupportedPart | null {
  if (keepsSomethingApart(intent.directAdjustmentWords)) return null;
  if (intent.directAdjustmentWords) {
    const label = capitalizeButtonLabel(intent.directAdjustmentWords);
    return {
      kind: 'set',
      label,
      intent: { ...intent, originalText: intent.directAdjustmentWords, summaryLabel: label, backgroundFill: null, engineStepWords: null },
    };
  }
  if (intent.toneMatch !== 'none') {
    const label = 'Match Lighting and Color';
    return { kind: 'set', label, intent: { ...intent, originalText: label, summaryLabel: label, backgroundFill: null, engineStepWords: null } };
  }
  return null;
}

/** Offers a single finished whole-photo on-device step from a compound wish; in doubt returns null. */
export function extractSafePhotoPart(
  wish: string,
  document: Document | null,
  photoStatistics: PhotoStatistics | null,
): WebAskSupportedPart | null {
  if (!document || readBackgroundFrameCompoundV1(wish) !== null) return null;
  const compound = readCreativeAssignmentCompoundStepsV1(wish, document);
  if (compound.steps.length < 2 || compound.unboundProtection !== null || compound.exclusion != null) return null;
  const photo = { documentId: document.id, width: document.width, height: document.height };
  const served = compound.steps.filter(step =>
    readBackgroundReplacementRequestV1(step) === null
    && readSubjectBackgroundRequest(step, 'local', document) === null
    && askOnDeviceGraphV1(step, photo, photoStatistics) !== null);
  if (served.length === 0 || served.length === compound.steps.length) return null;
  const words = served.join(' and ');
  return { kind: 'photo', label: capitalizeButtonLabel(words), words };
}

/** Decides whether an `instant-unserved` fast-path result has any on-device Ask road left before refusing. */
export function webDeadEndForInstantUnserved(input: Readonly<{
  wish: string;
  document: Document;
  markedArea: boolean;
  isTransparent: boolean;
  commands: readonly PaletteCommand[];
  brief: CreativeAssignmentBriefV1;
  refusal: CreativeAssignmentRefusalV1 | null;
  reply: CreativeAssignmentReplyV1 | null;
}>): WebAskRefusalReason | null {
  const { wish, document, markedArea, isTransparent, commands, brief, refusal, reply } = input;
  if (markedArea) return null;
  if (readNamedTakeBack(wish) !== null) return null;
  if (isSpotHealRequest(wish) && commands.some(c => (c.id === 'tool:heal' || c.id === 'tool.heal') && c.enabled)) return null;
  if (hasCableProbe() && isCableRemovalRequest(wish)) return null;
  if (describeImageEngineFallbackPlan(wish)?.kind === 'extension') return null;
  if (readMarkRemovalRequest(wish, { markedArea })?.supported) return null;
  const hintText = reply?.kind === 'hint' ? reply.text : null;
  if (answerWithoutAnEdit(wish, hintText, commands) !== null) return null;
  if (reply?.kind === 'hint' && reply.reason !== 'not-understood' && reply.reason !== 'needs-area' && reply.reason !== 'which-quality') {
    return null;
  }
  const openWords = brief.clauses.filter(c => c.support !== 'executable' && c.support !== 'already-satisfied').map(c => c.wording);
  const offer = withoutOtherUndo(readAskToolOffer(commands, openWords.length > 0 ? openWords : [wish], wish, false, null), wish);
  const isByClick = !document.selection && offer.commands.some(c => c.id === CONTENT_AWARE_FILL_ID);
  if (isByClick) return reasonForUnservedWords(wish, 'remove', isTransparent);
  if (
    offer.commands.length > 0
    && offer.missed.length === 0
    && !offer.nearest
    && !(asksForNewPicture(wish) && sureCommands(commands, wish).length === 0)
    && (offer.complete || !isCutoutFallbackWords(wish, isTransparent))
  ) return null;
  if (refusal === 'needs-clarification') return askNamesUnreadObjectV1(wish) ? 'find-by-name' : null;
  if (refusal === 'needs-target' || (reply?.kind === 'hint' && reply.reason === 'needs-area')) {
    return autoCorrectionKind(wish) === 'colour' ? null : 'find-by-name';
  }
  return reasonForUnservedWords(wish, 'unserved', isTransparent);
}

/** Called from `AskExperience` once a turn settles: returns a refusal only at the real browser dead ends. */
export function webDeadEndForSettledTurn(input: SettledTurnDeadEndInput): WebAskDeadEnd | null {
  const { messageId, words, webCutoutRefused, hasArea, hasSelection, isByClick, tapWish, liveDraftActive, unmetWords } = input;
  if (webCutoutRefused) {
    if (readNamedObjectRequestV1(words) !== null || readSubjectRecolor(words) !== null) {
      return { messageId, wish: words, reason: 'find-by-name', dismissDraft: false };
    }
    return { messageId, wish: words, reason: 'cutout', dismissDraft: false, simplerCutout: true };
  }
  if (readNamedTakeBack(words) !== null) return null;
  if (!hasArea && !hasSelection && isByClick) {
    return { messageId, wish: words, reason: reasonForUnservedWords(words, 'remove'), dismissDraft: liveDraftActive };
  }
  if (!hasArea && tapWish) {
    return { messageId, wish: words, reason: tapWish.takesOut ? reasonForUnservedWords(words, 'remove') : 'find-by-name', dismissDraft: liveDraftActive };
  }
  if (!hasArea && liveDraftActive && unmetWords.length > 0) {
    for (const part of unmetWords) {
      const reason = reasonForUnservedWords(part, 'unserved');
      if (reason !== 'missing-road') return { messageId, wish: words, reason, dismissDraft: true };
    }
  }
  if (!hasArea && !input.currentRequestDrafted && !input.toolsAnswerAll) {
    if (input.needsAreaHint && !input.needsLightingPoint && !input.needsLetteringProtection) {
      return { messageId, wish: words, reason: 'find-by-name', dismissDraft: false };
    }
    if (input.needsAnswer && !input.explicitQuestion && !input.hasOptions && !input.hasProtectionQuestion && askNamesUnreadObjectV1(input.affectedWords)) {
      return { messageId, wish: words, reason: 'find-by-name', dismissDraft: false };
    }
  }
  if (
    !hasArea && !input.currentRequestDrafted && (!input.hasTools || (!input.toolsAnswerAll && isCutoutFallbackWords(words, false))) && !input.needsAnswer
    && input.onDeviceCannot && !input.specificLocalHint && input.subjectBackgroundFailure === null && !input.areaRefused
  ) {
    if (input.hasRemovalOrPoint && !input.markRemovalSupported) {
      return { messageId, wish: words, reason: reasonForUnservedWords(words, 'remove'), dismissDraft: false };
    }
    return { messageId, wish: words, reason: reasonForUnservedWords(words, 'unserved'), dismissDraft: false };
  }
  return null;
}
