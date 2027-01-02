import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';

import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { keepUnsentWords } from '@/lib/shell/unsentAskWords';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { BUTTON_GHOST } from '@/ui/primitives/buttonStyles';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';

import { AskFace } from './AskFace';
import { ASK_FACE_COPY } from './askFaceCopy';
import { giveBackUnsaid, giveToEarlierAsk } from './askPanelBox';
import { askRoads } from './askRoads';
import { NewAskCard } from './NewAskCard';
import { useOneAsk, useQuietStage } from './oneAsk';

const ProgramBoxWindow = lazy(async () => ({ default: (await import('@/ui/canvas/program-box-lazy/ProgramBoxWindow')).ProgramBoxWindow }));

/** Ask in the Mac app (lazyPhotoControls.tsx, behind its setting). What only the older window has is one press away in it. */
export function AskFaceWindow() {
  const open = useProgramBoxWindow(state => state.open), wish = useProgramBoxWindow(state => state.wish), isPartlyHere = useProgramBoxWindow(state => state.isPartlyHere), files = useProgramBoxWindow(state => state.files), added = useProgramBoxWindow(state => state.added?.file ?? null), page = useProjectPage(files !== null && open), [layer, setLayer] = useState<HTMLElement | null>(null);
  const older = useProgramBoxWindow(state => state.older), /** Never in the place of work that is there. */ isNew = useProgramBoxWindow(state => state.isNew && !state.isAlive);
  const openId = useEditorStore(state => state.document?.id ?? null), isResting = useProgramBoxWindow(state => !state.open && state.isQuiet && state.restsOn !== null && state.restsOn === openId);
  const isStage = open && !older && page === null, isStillThere = isStage || isResting;
  useOneAsk(isStillThere);
  useQuietStage(isStillThere);
  if (older) return <Suspense fallback={null}><ProgramBoxWindow /></Suspense>;
  const at = page ? layer : document.getElementById('canvas-workspace');
  // Above the page's own head, which stays in sight while the page is scrolled.
  const place = page ? createPortal(<div className="pointer-events-none absolute inset-0 z-30 [&>*]:pointer-events-auto" ref={setLayer} />, page) : null;
  const byHand = isStillThere ? <ByHand at={at} /> : null;
  if (open && isNew) return <>{place}{byHand}<FirstTime at={at} isOnPhoto={files === null} isPartlyHere={isPartlyHere} wish={wish} /></>;
  return open ? <>{place}{byHand}<Opened added={added} at={at} files={files} isPartlyHere={isPartlyHere} key={[wish, ...files?.map(({ name }) => name) ?? [], ...(added ? [`${added.name} ${String(added.size)} ${String(added.lastModified)}`] : [])].join('\n')} wish={wish} /></> : byHand;
}

/** Brings the panels and the tool's options back. Ask stays. */
function ByHand({ at }: { readonly at: HTMLElement | null }) {
  const isQuiet = useProgramBoxWindow(state => state.isQuiet);
  return isQuiet && at ? createPortal(<div className="absolute right-3 top-3 z-[9]" data-ask-by-hand="true"><button className={`${BUTTON_GHOST} !bg-panel shadow-lg hover:!bg-panel-raised`} onClick={() => useProgramBoxWindow.setState({ isQuiet: false })} type="button">{ASK_FACE_COPY.byHand}</button></div>, at) : null;
}

/** The page of the project whose photos the bar holds, as long as that is what is open. */
function useProjectPage(isAsked: boolean): HTMLElement | null {
  const hubOpen = useEditorStore(state => state.hubOpen), [page, setPage] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => { setPage(isAsked && hubOpen ? document.getElementById('project-hub') : null); }, [hubOpen, isAsked]);
  return page;
}

function FirstTime({ at, isOnPhoto, isPartlyHere, wish }: { readonly isOnPhoto: boolean; readonly isPartlyHere: boolean; readonly at: HTMLElement | null; readonly wish: string }) {
  useEffect(() => { keepUnsentWords('bar', wish); return () => keepUnsentWords('bar', ''); }, [wish]);
  useEffect(() => () => queueMicrotask(() => { if (wish.trim() !== '' && !useProgramBoxWindow.getState().on) giveBackUnsaid(wish); }), [wish]);
  return at ? createPortal(<section aria-label="Ask" className="absolute z-[9] max-w-[560px] -translate-x-1/2 rounded-dialog bg-panel p-4 text-primary shadow-xl" data-ask-draft-bar="true" data-ask-stage-bar={isOnPhoto ? 'true' : undefined} data-automation-workspace-host="true"
    style={{ bottom: 'var(--canvas-draft-bottom, 12px)', left: 'var(--canvas-draft-x, 50%)', width: 'var(--canvas-draft-width, calc(100% - 24px))' }}><NewAskCard note={isPartlyHere ? ASK_FACE_COPY.partlyHere : undefined} /></section>, at) : null;
}

/** Turned off meanwhile: what was in the bar could be finished, and then it goes. */
const setAlive = (isAlive: boolean): void => useProgramBoxWindow.setState(({ on, open }) => ({ isAlive, open: open && (on || isAlive) }));
const taken = (): void => useProgramBoxWindow.setState({ begun: null });
function Opened({ added, at, files, isPartlyHere, wish }: { readonly isPartlyHere: boolean; readonly added: File | null; readonly at: HTMLElement | null; readonly files: readonly File[] | null; readonly wish: string }) {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions(), begun = useProgramBoxWindow(state => state.begun), road = useMemo(() => (actions ? askRoads.make(actions) : null), [actions]);
  return road ? <AskFace added={added} at={at} begun={begun} onBegun={taken} firstFiles={files} firstWish={wish} isPartlyHere={isPartlyHere} onEarlier={giveToEarlierAsk} onUnsaid={giveBackUnsaid} onAlive={setAlive} onOlder={said => useProgramBoxWindow.setState({ older: true, wish: said })} onClose={(isKept) => { const documentId = useEditorStore.getState().document?.id; useProgramBoxWindow.setState({ open: false, restsOn: isKept && files === null ? documentId ?? null : null, kept: isKept && wish !== '' && documentId ? { wish, documentId } : null }); }} road={road} /> : null;
}
