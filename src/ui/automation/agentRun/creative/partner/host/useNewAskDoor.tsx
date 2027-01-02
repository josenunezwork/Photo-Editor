import { useEffect, useRef, useState, type ReactNode } from 'react';

import { isAssignmentStageActiveV1 } from '@/automationRuntime/creativePartner/assignmentScheduling';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { readInPlaceWish } from '@/lib/automation/agent/creativePartner/inPlaceWishes';
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import type { AskBegun } from '@/lib/automation/askFace/askFace';
import { goesOnAtTheDesk, isAboutTheEditBefore, wishKeptIn } from '@/lib/automation/askFace/editBefore';
import { whichAsk, type WhichAsk } from '@/lib/automation/askFace/whichAsk';
import { isForThePanel, isWorkFromAList, isWorkOnTheFiles } from '@/lib/automation/generalImage/workOnTheFiles';
import { localResizeDimensions, readLocalResizeRequest } from '@/lib/automation/generalImage/localFrameRequest';
import { asksForNoChange } from '@/lib/automation/generalImage/noChangeRequest';
import { sureCommands } from '@/lib/command/askEditorCommands';
import { projectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { publishAskWorkspaceDraft } from '@/lib/shell/askWorkspaceDraft';
import { openProgramForWish, useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { keepTakenWords, keepUnsentWords, unsentWordsOfLastTime } from '@/lib/shell/unsentAskWords';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { getAskAreaRawState, isAskMarkedArea, resolveActiveAskArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { AskAhead } from '@/ui/canvas/ask-face-lazy/askAhead';
import type { HomeProject } from '@/ui/canvas/ask-face-lazy/projectFiles';
import { isExplicitImageEngineRequest, isTakenOutByClick } from '@/ui/automation/agentRun/creative/partner/askEnginePrompt';
import { pressTime } from '@/ui/automation/agentRun/creative/partner/askPress';
import { carryAskReference, stageAskReference, takeAskReference, useStagedAskReference, withdrawAskReference, type AskReferenceAttachment } from '@/ui/automation/agentRun/creative/partner/askReferenceAttachmentState';
import { hasNamedLayerAskOffer } from '@/ui/automation/agentRun/creative/partner/useAskToolOffer';
import { readWishHere, type WishHere } from '@/ui/automation/agentRun/creative/partner/wholeWishHere';

import { askFrameGoesToCard } from './askCutoutRoute';
import { askPhotoReuseRequest, isAskKeepCommand } from './askDocumentConversations';
import { splitKeepUndoPrefix } from './askKeepUndoWords';
import { isOnDeviceFollowUp } from './askTakeBackAction';

const COPY = {
  busy: 'Ask still has work open. Keep it or close it, then send this.',
  unread: 'These photos could not be read. Your words are still here.',
  goes: 'Opens under your photo · nothing is sent yet', part: 'This Mac can do only a part of it by itself, so all of it goes to Ask.', looking: 'Looking at what you have', notYet: 'Nothing is sent yet.', nowItGoes: 'Return sends it now.', first: 'Look First', firstSays: 'Opens under your photo. Nothing is sent.',
} as const;

/** Of more photos the bar does three first: then it is opened, and says so before anything is sent. */
const MOST_AHEAD = 40, LATER_MS = 400, READ_MS = 500;
/** What the box has looked at, and what that was. */
interface Looked { readonly of: string | Document; readonly ahead: AskAhead | null; /** The image that stood in the box beside the open photo. */ readonly added: AskReferenceAttachment | null }
const printOf = (photos: readonly LibraryDocumentRef[]): string => JSON.stringify(photos.map(ref => [ref.id, projectPhotoHead(ref), ref.source.kind]));

interface PanelNow {
  /** The words in the box. */
  readonly box: string;
  /** The id of the open photo; null on a project's page. */
  readonly photo: string | null;
  readonly photosMeant: () => { readonly project: { readonly id: string; readonly documents: readonly LibraryDocumentRef[] } | null; readonly photos: readonly { readonly id: string }[] };
  readonly commands: () => Parameters<typeof sureCommands>[0];
  /** What the panel does or begins on this Mac, without sending anything. */
  readonly servesHere: (text: string) => boolean;
  /** Of a project's photos: the set on this Mac could do a part of it. */
  readonly isSetInPart: (text: string) => boolean;
  /** The panel's strokes by hand hear these words before this door does. */
  readonly byHand: (text: string) => boolean;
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
    // An account can be connected or signed out while the app stands open. A model on this Mac is none: with that alone Ask stays as it was.
    const look = (): void => { void import('@/lib/automation/program/writeProgram').then(({ programWriters }) => programWriters(getPlatformHost().ai)).then((found) => { if (here) setHasWriter(found.some(({ kind }) => kind === 'cli')); }).catch(() => undefined); };
    look();
    window.addEventListener('focus', look);
    return () => { here = false; window.removeEventListener('focus', look); };
  }, [isSwitchedOn]);
  useEffect(() => {
    if (!isSwitchedOn) return;
    const [first, ...others] = unsentWordsOfLastTime();
    if (first === undefined) return;
    // Other words may stand in the box by now: then the menu's bar opens with these.
    const isInBox = publishAskWorkspaceDraft(first) === 'published', left = isInBox ? others[0] : first;
    keepTakenWords({ ...(isInBox ? { box: first } : {}), ...(left === undefined ? {} : { bar: left }) });
    if (left !== undefined) useProgramBoxWindow.setState({ unsaid: left });
  }, [isSwitchedOn]);
  const wasKept = useRef(false);
  useEffect(() => {
    if (!isSwitchedOn || box.trim() === '' && !wasKept.current) return undefined;
    const timer = setTimeout(() => { wasKept.current = box.trim() !== ''; keepUnsentWords('box', box); }, box.trim() === '' ? 0 : 250);
    return () => clearTimeout(timer);
  }, [box, isSwitchedOn]);
  /** These words were to go while the box still looked. */
  const [early, setEarly] = useState(''), saidSince = useRef(0);
  useEffect(() => { setEarly(was => (was === box.trim() ? was : '')); }, [box]);
  useEffect(() => {
    if (box.trim() !== '') hadWords.current = true;
    else if (hadWords.current) { hadWords.current = false; useProgramBoxWindow.setState({ wantsEarlier: false }); }
  }, [box]);

  const wishHere = (text: string): WishHere => { const open = useEditorStore.getState().document; if (photo === null) return panel.isSetInPart(text) ? 'part' : 'none'; if (!open) return 'none'; if (!open.selection && isTakenOutByClick(panel.commands(), text)) return 'all'; const resizes = (words: string): boolean => { const resize = readLocalResizeRequest(words); return Boolean(resize && localResizeDimensions(resize, open)); }; return readWishHere(text, words => panel.servesHere(words) || resizes(words), open); };
  /** Asked once the panel's own readings of the words (undo, export, a set) have passed them on. */
  const which = (text: string, isPicked = false): WhichAsk => {
    if (!isOn) return 'earlier';
    const open = photo === null ? null : useEditorStore.getState().document, decision = view?.decision?.kind;
    // "A bit less" right after a Keep goes to the one that made that edit: only it knows how strong it was.
    const newest = open === null ? null : useEditorStore.getState().history.undoStack.at(-1) ?? null, before = isAboutTheEditBefore(text) ? newest : null, isOwnEdit = isAskKeepCommand(before), isTheirEdit = before !== null && wishKeptIn(before) !== null || goesOnAtTheDesk(text, newest);
    return whichAsk({
      isOn, isBarBusy, wantsEarlier, isPicked,
      hasPhoto: open !== null || photo === null && photosOfProject().length > 0,
      isFollowUp: panel.hasOwnWork() || isAssignmentStageActiveV1(view?.execution ?? 'idle') || decision !== undefined && decision !== 'keep-review' && decision !== 'partial' || getAskAreaRawState().pendingRequest !== null,
      hasMark: open !== null && isAskMarkedArea(resolveActiveAskArea(open)),
      isServedHere: open !== null && !isTheirEdit && (wishHere(text) === 'all' || askFrameGoesToCard(text)),
      namesItsOwnWay: isOwnEdit || open !== null && panel.byHand(text) || !isTheirEdit && (isExplicitImageEngineRequest(text) || (open === null ? isForThePanel(text) : asksForNoChange(text)) || isUndressingWish(text)
        // On a project's page a tool of the editor (Canvas Size for "a frame around each photo") has no photo to work on.
        || sureCommands(panel.commands(), text).some(({ enabled }) => open !== null || enabled)
        || open !== null && (readInPlaceWish(text) !== null || hasNamedLayerAskOffer(open, panel.commands(), text)
          || isOnDeviceFollowUp(text, false, []) || splitKeepUndoPrefix(text) !== null || askPhotoReuseRequest(text) !== null)),
    });
  };
  /** Work with a project's photos, or from a list over the open file, that the panel would call no photo edit, while the new Ask can take it. */
  const takesWork = (text: string): boolean => isOn && (photo === null ? isWorkOnTheFiles(text) : isWorkFromAList(text)) && which(text) !== 'earlier';
  const photosOfProject = (): readonly LibraryDocumentRef[] => { const { photos, project } = panel.photosMeant(), chosen = new Set(photos.map(({ id }) => id)); return project?.documents.filter(({ id }) => chosen.has(id)) ?? []; };
  const actions = useCanvasActions(), isNew = useProgramBoxWindow(state => state.isNew), /** The words now in the box go to the bar, and its line says so. */ [goes, setGoes] = useState(false), [looked, setLooked] = useState<Looked | null>(null), [visits, setVisits] = useState(0), lineIsAsked = useRef(false), /** What stands under the box right now, in words the person can read. */ named = useRef<Looked | null>(null), hasLooked = useRef(false);
  const document = useEditorStore(state => (goes && photo !== null ? state.document : null)), of = !goes ? null : photo !== null ? document : printOf(photosOfProject()), added = useStagedAskReference(photo), isCurrent = looked !== null && looked.of === of && looked.added === added;
  lineIsAsked.current = false;
  // After each drawing: only then does anybody know what stands there.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- setting the same value again ends it
  useEffect(() => { setGoes(lineIsAsked.current); const says = lineIsAsked.current && isCurrent ? looked : null; if (says !== named.current) saidSince.current = Date.now(); named.current = says; });
  useEffect(() => {
    if (!goes) return undefined;
    // An account can be another one by now.
    const again = (): void => setVisits(count => count + 1);
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [goes]);
  const home = (): HomeProject => ({ projectId: panel.photosMeant().project?.id ?? '', keep: async (...all) => (await import('@/ui/automation/agentRun/setRun/keepAskFiles')).keepAskFiles(...all) });
  const photosNow = useRef(photosOfProject), homeNow = useRef(home);
  useEffect(() => { photosNow.current = photosOfProject; homeNow.current = home; });
  useEffect(() => {
    if (of === null || isNew || !actions) { hasLooked.current = false; setLooked(null); return undefined; }
    const stop = new AbortController(), look = async (): Promise<void> => {
      const photos = photosNow.current(), isPage = typeof of === 'string';
      if (isPage && photos.length > MOST_AHEAD) { setLooked({ of, added, ahead: null }); return; }
      const [{ lookAhead }, given] = await Promise.all([import('@/ui/canvas/ask-face-lazy/askAhead'), isPage ? import('@/ui/canvas/ask-face-lazy/projectFiles').then(({ projectFiles }) => projectFiles(photos, homeNow.current())) : null]);
      if (stop.signal.aborted) return;
      const ahead = isPage && !given ? null : await lookAhead(actions, given, stop.signal, isPage ? null : added?.file ?? null);
      if (!stop.signal.aborted) setLooked({ of, added, ahead });
    };
    const timer = setTimeout(() => { hasLooked.current = true; void look().catch(() => { if (!stop.signal.aborted) setLooked({ of, added, ahead: null }); }); }, hasLooked.current ? LATER_MS : 0);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [actions, added, isNew, of, visits]);
  /** Nothing went: the words stay, and their image with them. */
  const waits = (text: string): undefined => { withdrawAskReference(photo, text); return undefined; };
  const files = async (): Promise<readonly File[] | null> => (await import('@/ui/canvas/ask-face-lazy/projectFiles')).projectFiles(photosOfProject(), home());

  /** The image that goes with these words leaves the box. By Look First they were not sent from it, so it is handed over here. */
  const sent = (documentId: string, text: string): AskReferenceAttachment | null => { const image = takeAskReference(documentId, text); if (image || !added) return image; carryAskReference(documentId, text, box, false); return takeAskReference(documentId, text); };
  const open = (text: string, given: readonly File[] | null, begun: AskBegun | null = null): void => {
    const image = given === null && photo !== null ? sent(photo, text) : null;
    named.current = null; openProgramForWish(text, given, begun, image && { file: image.file, back: () => stageAskReference(photo!, image) }, wishHere(text) === 'part'); panel.emptyBox(text); };

  return {
    isOn, which, takesWork,
    /** The line under the box while such words stand in it: who gets what with the press. Until it is known, the press only opens the bar. */
    line: (text: string): ReactNode => {
      lineIsAsked.current = !isBarBusy;
      if (isBarBusy) return null;
      const part = wishHere(text) === 'part' ? `${COPY.part} ` : '';
      if (isNew || !actions || isCurrent && !looked.ahead) return `${part}${COPY.goes}`;
      const isEarly = early !== '' && early === text.trim();
      return isCurrent && looked.ahead ? <>{part}{looked.ahead.says} {isEarly ? `${COPY.nowItGoes} ` : ''}<button className="focus-ring rounded underline underline-offset-2 hover:text-primary" onClick={() => { open(text, looked.ahead!.files); }} title={COPY.firstSays} type="button">{COPY.first}</button></> : isEarly ? `${COPY.looking}. ${COPY.notYet}` : COPY.looking;
    },
    /** What the line above says of the added image. */
    image: (): 'ask' | 'ask-unsaid' => (!isBarBusy && !isNew && actions && added && isCurrent && looked.ahead ? 'ask' : 'ask-unsaid'),
    /** The press. It sends once the box has said who gets what of this very photo or these very photos; while the box still looks, the words stay in it and nothing goes. What the box cannot say, the bar does, and its own Ask button sends. While the bar has work they stay in the box. */
    take: (text: string, how: 'new' | 'wait') => {
      if (how === 'wait') { panel.say(COPY.busy); return waits(text); }
      panel.say(null);
      const said = named.current, now = photo !== null ? useEditorStore.getState().document : printOf(photosOfProject());
      // A press from before the line stood there, held back until now, has read nothing. Nor has a second tap that was meant for the first one.
      if (said?.ahead && text.trim() === box.trim() && pressTime() - saidSince.current < (early === text.trim() ? READ_MS : 0)) { setEarly(text.trim()); return waits(text); }
      if (said?.ahead && said.of === now && said.added === added && text.trim() === box.trim() && !useProgramBoxWindow.getState().isNew) { open(text, said.ahead.files, said.ahead.begin(text.trim())); return { code: 'accepted' as const }; }
      if (goes && !isCurrent && !isNew && actions && text.trim() === box.trim()) { setEarly(text.trim()); return waits(text); }
      if (photo !== null) open(text, null); else {
        const page = pageNow();
        // Gone to another page while they were read: the words stay in the box they were written in.
        void files().catch(() => null).then((found) => { if (page !== pageNow()) return; if (found) open(text, found); else panel.say(COPY.unread); });
      }
      return { code: 'accepted' as const };
    },
  };
}
