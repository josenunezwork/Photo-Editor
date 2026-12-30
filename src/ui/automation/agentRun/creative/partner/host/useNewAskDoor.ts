import { useEffect, useRef, useState } from 'react';

import { isAssignmentStageActiveV1 } from '@/automationRuntime/creativePartner/assignmentScheduling';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { readInPlaceWish } from '@/lib/automation/agent/creativePartner/inPlaceWishes';
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import { whichAsk, type WhichAsk } from '@/lib/automation/askFace/whichAsk';
import { localResizeDimensions, readLocalResizeRequest } from '@/lib/automation/generalImage/localFrameRequest';
import { asksForNoChange } from '@/lib/automation/generalImage/noChangeRequest';
import { sureCommands } from '@/lib/command/askEditorCommands';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { openProgramForWish, useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { getAskAreaRawState, isAskMarkedArea, resolveActiveAskArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { isExplicitImageEngineRequest } from '@/ui/automation/agentRun/creative/partner/askEnginePrompt';
import { peekAskReference } from '@/ui/automation/agentRun/creative/partner/askReferenceAttachmentState';

import { askFrameGoesToCard } from './askCutoutRoute';

const COPY = {
  busy: 'Ask still has work open. Keep it or close it, then send this.',
  unread: 'These photos could not be read. Your words are still here.',
  goes: 'Opens under your photo · nothing is sent yet',
} as const;

interface PanelNow {
  /** The words in the box. */
  readonly box: string;
  /** The id of the open photo; null on a project's page. */
  readonly photo: string | null;
  readonly photosMeant: () => { readonly project: { readonly documents: readonly LibraryDocumentRef[] } | null; readonly photos: readonly { readonly id: string }[] };
  readonly commands: () => Parameters<typeof sureCommands>[0];
  /** What the panel does on this Mac, without sending anything. */
  readonly servesHere: (text: string) => boolean;
  /** Something of the panel's own runs or waits for an answer. */
  readonly hasOwnWork: () => boolean;
  readonly view: Pick<CreativeAssignmentViewV1, 'decision' | 'execution'> | null;
  readonly say: (line: string | null) => void;
  /** Unless other words stand in it by now. */
  readonly emptyBox: (sent: string) => void;
}

const pageNow = (): string | null => (useEditorStore.getState().hubOpen ? useLibraryStore.getState().hubProjectId : null);

/** The way from the Ask panel's box to the new Ask. With the setting off it reads nothing, loads nothing and takes no sentence. */
export function useNewAskDoor(panel: PanelNow) {
  const { box, photo, view } = panel;
  const isSwitchedOn = useProgramBoxWindow(({ on }) => on), wantsEarlier = useProgramBoxWindow(state => state.wantsEarlier), isBarBusy = useProgramBoxWindow(({ isAlive, older, open }) => open && (isAlive || older));
  const [hasWriter, setHasWriter] = useState(false), hadWords = useRef(false), isOn = isSwitchedOn && hasWriter;
  useEffect(() => {
    if (!isSwitchedOn) return undefined;
    let here = true;
    // An account can be connected or signed out while the app stands open.
    const look = (): void => { void import('@/lib/automation/program/writeProgram').then(({ programWriters }) => programWriters(getPlatformHost().ai)).then((found) => { if (here) setHasWriter(found.length > 0); }).catch(() => undefined); };
    look();
    window.addEventListener('focus', look);
    return () => { here = false; window.removeEventListener('focus', look); };
  }, [isSwitchedOn]);
  useEffect(() => {
    if (box.trim() !== '') hadWords.current = true;
    else if (hadWords.current) { hadWords.current = false; useProgramBoxWindow.setState({ wantsEarlier: false }); }
  }, [box]);

  /** Asked once the panel's own readings of the words (undo, export, a set) have passed them on. */
  const which = (text: string, isPicked = false): WhichAsk => {
    if (!isOn) return 'earlier';
    const open = photo === null ? null : useEditorStore.getState().document, resize = open && readLocalResizeRequest(text), decision = view?.decision?.kind;
    return whichAsk({
      isOn, isBarBusy, wantsEarlier, isPicked,
      hasPhoto: open !== null || photo === null && photosOfProject().length > 0,
      isFollowUp: panel.hasOwnWork() || isAssignmentStageActiveV1(view?.execution ?? 'idle') || decision !== undefined && decision !== 'keep-review' && decision !== 'partial' || getAskAreaRawState().pendingRequest !== null,
      hasMarkOrImage: open !== null && (isAskMarkedArea(resolveActiveAskArea(open)) || peekAskReference(open.id, text) !== null),
      isServedHere: open !== null && (panel.servesHere(text) || readInPlaceWish(text) !== null || askFrameGoesToCard(text) || Boolean(resize && localResizeDimensions(resize, open))),
      namesItsOwnWay: isExplicitImageEngineRequest(text) || asksForNoChange(text) || isUndressingWish(text) || sureCommands(panel.commands(), text).length > 0,
    });
  };
  const photosOfProject = (): readonly LibraryDocumentRef[] => { const { photos, project } = panel.photosMeant(), chosen = new Set(photos.map(({ id }) => id)); return project?.documents.filter(({ id }) => chosen.has(id)) ?? []; };
  const files = async (): Promise<readonly File[] | null> => (await import('@/ui/canvas/ask-face-lazy/projectFiles')).projectFiles(photosOfProject());

  return {
    isOn, which,
    /** What the line under the box says while such words stand in it. */
    line: isBarBusy ? null : COPY.goes,
    /** Puts the words into the bar, where its own Ask button sends them. While the bar has work they stay in the box. */
    take: (text: string, how: 'new' | 'wait') => {
      if (how === 'wait') { panel.say(COPY.busy); return undefined; }
      panel.say(null);
      if (photo !== null) { openProgramForWish(text); panel.emptyBox(text); } else {
        const page = pageNow();
        // Gone to another page while they were read: the words stay in the box they were written in.
        void files().catch(() => null).then((found) => { if (page !== pageNow()) return; if (found) { openProgramForWish(text, found); panel.emptyBox(text); } else panel.say(COPY.unread); });
      }
      return { code: 'accepted' as const };
    },
  };
}
