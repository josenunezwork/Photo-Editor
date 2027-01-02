import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { readSquareCropChoiceV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { creativeAssignmentFollowUpV1, type CreativeAssignmentEarlierKeepV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { readDraftScopeFollowUpV1 } from '@/lib/automation/agent/creativePartner/regions/draftScopeFollowUp';
import { readSubjectCorrectionV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCorrection';
import { readSubjectRecolorFollowUp } from '@/lib/automation/agent/creativePartner/regions/subjectRecolor';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { isAskKeepConfirmation, readSteeringFollowUpPhraseV1 } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { isWorkFromAList, isWorkOnTheFiles } from '@/lib/automation/generalImage/workOnTheFiles';
import { sureCommands } from '@/lib/command/askEditorCommands';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import type { Document } from '@/model/Document';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { isAskMarkedArea, resolveActiveAskArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { inspectInitialLocalSubmissionV1, type InitialLocalSubmissionFastPathV1 } from '@/ui/automation/agentRun/creative/partner/askFastPath';
import { AskWebRefusal, webAskRefusalSentence } from '@/ui/automation/agentRun/creative/partner/AskWebRefusal';
import { allowObjectModelDownload, objectModelAllowed } from '@/ui/projects/away/objectModelAsk';
import {
  canRefuseInWebBrowser,
  extractSafePhotoPart,
  extractSafeSetPart,
  hasTransparentGroundInPixels,
  isSetSimplerCutoutEligible,
  reasonForUnservedWords,
  webDeadEndForInstantUnserved,
  webRefusalReasonForSetIntent,
  type WebAskRefusal,
  type WebAskRefusalReason,
  type WebAskSimplerCutout,
  type WebAskSupportedPart,
} from '@/ui/automation/agentRun/creative/partner/webAskRefusal';
import { isOnDeviceFollowUp } from './askTakeBackAction';

export interface ActiveWebAskRefusalTurn {
  readonly wish: string;
  readonly sentence: string;
  readonly eventId: number;
  readonly reply: ReactNode;
}

export interface UseWebAskRefusalOptions {
  readonly documentId: string | null;
  readonly hideEditorPanels: boolean;
  readonly onShowEditorPanels: () => void;
  readonly readDocument: () => Document | null;
  readonly readPhotoStatistics: () => PhotoStatistics | null;
  readonly samplePhotoPixels: () => PixelBuffer | null;
  readonly readHasDraft: () => boolean;
  readonly readCommands: () => readonly PaletteCommand[];
  readonly readEarlierKeep: () => CreativeAssignmentEarlierKeepV1 | null;
  readonly runSet: (intent: AskSetCompiledIntent, label: string) => void;
  readonly runPhoto: (words: string, label: string) => void;
  readonly runSimplerPhoto: (wish: string) => void;
}

/** True when browser refusal claims a list/file job before `isNonPhotoRequest` can answer "I only edit photos". */
export function webRefusalClaimsWork(text: string, hasOpenDocument: boolean): boolean {
  return canRefuseInWebBrowser() && (isWorkFromAList(text) || (!hasOpenDocument && isWorkOnTheFiles(text)));
}

function isFollowUpToDraft(text: string, hasDraft: boolean): boolean {
  if (!hasDraft) return false;
  return isOnDeviceFollowUp(text, true, [])
    || creativeAssignmentFollowUpV1(text) !== null
    || readSteeringFollowUpPhraseV1(text) !== null
    || readDraftScopeFollowUpV1(text, 'local') !== null
    || readSubjectRecolorFollowUp(text) !== null
    || readSquareCropChoiceV1(text) !== null
    || readSubjectCorrectionV1(text) !== null
    || isAskKeepConfirmation(text);
}

export function useWebAskRefusal(options: UseWebAskRefusalOptions) {
  const [active, setActive] = useState<Readonly<{ refusal: WebAskRefusal; eventId: number }> | null>(null);
  const nextEventId = useRef(0);

  useEffect(() => { setActive(null); }, [options.documentId]);

  const clear = () => { setActive(null); };

  const refuse = (
    wish: string,
    reason: WebAskRefusalReason,
    part: WebAskSupportedPart | null,
    simplerCutout: WebAskSimplerCutout | null = null,
  ): boolean => {
    if (!canRefuseInWebBrowser()) return false;
    nextEventId.current += 1;
    setActive({ refusal: { wish: wish.trim(), reason, part, simplerCutout }, eventId: nextEventId.current });
    return true;
  };

  const refusePhoto = (wish: string, reason: WebAskRefusalReason, simplerCutout = false): boolean => refuse(
    wish,
    reason,
    extractSafePhotoPart(wish, options.readDocument(), options.readPhotoStatistics()),
    reason === 'cutout' && simplerCutout ? { kind: 'photo', wish: wish.trim() } : null,
  );

  const tryRefuseSet = (text: string, intent: AskSetCompiledIntent, runSimpler?: () => void): boolean => {
    if (!canRefuseInWebBrowser()) return false;
    const reason = webRefusalReasonForSetIntent(intent);
    if (reason === null) return false;
    const simpler: WebAskSimplerCutout | null = reason === 'cutout' && runSimpler && isSetSimplerCutoutEligible(intent)
      ? { kind: 'set', run: runSimpler }
      : null;
    return refuse(text, reason, extractSafeSetPart(intent), simpler);
  };

  const tryRefuseProjectUnserved = (text: string): boolean => {
    if (!canRefuseInWebBrowser()) return false;
    if (sureCommands(options.readCommands(), text).some(command => command.enabled)) return false;
    return refuse(text, reasonForUnservedWords(text, 'project'), null);
  };

  const tryRefuseInstantUnserved = (
    text: string,
    document: Document,
    fast: Extract<InitialLocalSubmissionFastPathV1, { kind: 'instant-unserved' }>,
  ): boolean => {
    if (!canRefuseInWebBrowser()) return false;
    const reason = webDeadEndForInstantUnserved({
      wish: text.trim(),
      document,
      markedArea: isAskMarkedArea(resolveActiveAskArea(document)),
      isTransparent: hasTransparentGroundInPixels(options.samplePhotoPixels()),
      commands: options.readCommands(),
      brief: fast.brief,
      refusal: fast.refusal,
      reply: fast.reply,
    });
    if (reason === null) return false;
    return refusePhoto(text, reason);
  };

  const tryRefuseLaterInstantUnserved = (
    text: string,
    document: Document | null,
    view: CreativeAssignmentViewV1,
    route: 'local' | 'model',
  ): boolean => {
    if (!canRefuseInWebBrowser() || !document || route !== 'local' || isFollowUpToDraft(text, options.readHasDraft())) return false;
    const fast = inspectInitialLocalSubmissionV1({
      text,
      document,
      photoStatistics: options.readPhotoStatistics(),
      assignmentId: view.assignmentId,
      earlierKeep: options.readEarlierKeep(),
      markedArea: isAskMarkedArea(resolveActiveAskArea(document)),
    });
    return fast.kind === 'instant-unserved' && tryRefuseInstantUnserved(text, document, fast);
  };

  const onRunPart = (part: WebAskSupportedPart): void => {
    setActive(null);
    if (part.kind === 'set') options.runSet(part.intent, part.label);
    else options.runPhoto(part.words, part.label);
  };

  const onUseSimplerCutout = (action: WebAskSimplerCutout, needsModelDownload: boolean): void => {
    setActive(null);
    if (action.kind === 'photo') {
      if (needsModelDownload && !objectModelAllowed()) allowObjectModelDownload();
      options.runSimplerPhoto(action.wish);
    } else {
      action.run();
    }
  };

  const turn: ActiveWebAskRefusalTurn | null = active ? {
    wish: active.refusal.wish,
    sentence: webAskRefusalSentence(active.refusal),
    eventId: active.eventId,
    reply: (
      <AskWebRefusal
        refusal={active.refusal}
        onRunPart={onRunPart}
        onUseSimplerCutout={onUseSimplerCutout}
        onShowEditorPanels={options.hideEditorPanels ? undefined : options.onShowEditorPanels}
      />
    ),
  } : null;

  return { turn, clear, refuse, refusePhoto, tryRefuseSet, tryRefuseProjectUnserved, tryRefuseInstantUnserved, tryRefuseLaterInstantUnserved };
}
