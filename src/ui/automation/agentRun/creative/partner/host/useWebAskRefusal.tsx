import { useEffect, useRef, useState, type ReactNode } from 'react';
import { readAskSetRequest, type AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { CreativeAssignmentEarlierKeepV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { isWorkFromAList, isWorkOnTheFiles } from '@/lib/automation/generalImage/workOnTheFiles';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import type { Document } from '@/model/Document';
import { isAskMarkedArea, resolveActiveAskArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { startsNewAskSet } from '@/ui/automation/agentRun/creative/partner/askSetProjectScope';
import { AskWebRefusal, webAskRefusalSentence } from '@/ui/automation/agentRun/creative/partner/AskWebRefusal';
import { canRefuseInWebBrowser, planWebAskRefusal, type WebAskRefusal, type WebAskSupportedPart } from '@/ui/automation/agentRun/creative/partner/webAskRefusal';
import { usableSetRequest } from './askSetWordRouting';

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
  readonly readTransparentGround: () => boolean;
  readonly readHasDraft: () => boolean;
  readonly readCommands: () => readonly PaletteCommand[];
  readonly readEarlierKeep: () => CreativeAssignmentEarlierKeepV1 | null;
  readonly readSetTakesWords: (text: string) => boolean;
  readonly runSet: (intent: AskSetCompiledIntent, label: string) => void;
  readonly runPhoto: (words: string, label: string) => void;
}

/** True when browser refusal claims a list/file job before `isNonPhotoRequest` can answer "I only edit photos". */
export function webRefusalClaimsWork(text: string, hasOpenDocument: boolean): boolean {
  return canRefuseInWebBrowser() && (hasOpenDocument ? isWorkFromAList(text) : isWorkOnTheFiles(text));
}

export function useWebAskRefusal(options: UseWebAskRefusalOptions) {
  const [active, setActive] = useState<Readonly<{ refusal: WebAskRefusal; eventId: number }> | null>(null);
  const nextEventId = useRef(0);

  useEffect(() => { setActive(null); }, [options.documentId]);

  const clear = () => { setActive(null); };

  const tryRefuse = (text: string, effectiveSetCount: number): boolean => {
    if (!canRefuseInWebBrowser()) return false;
    const rawSet = effectiveSetCount > 0
      ? readAskSetRequest(text, { hasOpenDocument: options.documentId !== null, availableSetCount: effectiveSetCount })
      : null;
    const setCompiled = rawSet ? usableSetRequest(rawSet, text) : null;
    if (options.readSetTakesWords(text) && !startsNewAskSet(setCompiled)) return false;
    const document = options.documentId !== null ? options.readDocument() : null;
    const refusal = planWebAskRefusal({
      text,
      document,
      photoStatistics: options.readPhotoStatistics(),
      availableSetCount: effectiveSetCount,
      setCompiled,
      markedArea: document !== null && isAskMarkedArea(resolveActiveAskArea(document)),
      hasTransparentGround: options.readTransparentGround(),
      hasDraft: options.readHasDraft(),
      editorCommands: options.readCommands(),
      earlierKeep: options.readEarlierKeep(),
    });
    if (!refusal) {
      setActive(null);
      return false;
    }
    nextEventId.current += 1;
    setActive({ refusal, eventId: nextEventId.current });
    return true;
  };

  const onRunPart = (part: WebAskSupportedPart): void => {
    setActive(null);
    if (part.kind === 'set') options.runSet(part.intent, part.label);
    else options.runPhoto(part.words, part.label);
  };

  const turn: ActiveWebAskRefusalTurn | null = active ? {
    wish: active.refusal.wish,
    sentence: webAskRefusalSentence(active.refusal),
    eventId: active.eventId,
    reply: <AskWebRefusal refusal={active.refusal} onRunPart={onRunPart} onShowEditorPanels={options.hideEditorPanels ? undefined : options.onShowEditorPanels} />,
  } : null;

  return { turn, clear, tryRefuse };
}
