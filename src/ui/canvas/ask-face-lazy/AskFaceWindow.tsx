import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';

import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';

import { AskFace } from './AskFace';
import { giveBackUnsaid, giveToEarlierAsk } from './askPanelBox';
import { askRoads } from './askRoads';
import { NewAskCard } from './NewAskCard';

const ProgramBoxWindow = lazy(async () => ({ default: (await import('@/ui/canvas/program-box-lazy/ProgramBoxWindow')).ProgramBoxWindow }));

/** Ask in the Mac app (lazyPhotoControls.tsx, behind its setting). What only the older window has is one press away in it. */
export function AskFaceWindow() {
  const open = useProgramBoxWindow(state => state.open), wish = useProgramBoxWindow(state => state.wish), files = useProgramBoxWindow(state => state.files), at = usePlace(files !== null);
  const older = useProgramBoxWindow(state => state.older), /** Never in the place of work that is there. */ isNew = useProgramBoxWindow(state => state.isNew && !state.isAlive);
  if (older) return <Suspense fallback={null}><ProgramBoxWindow /></Suspense>;
  if (open && isNew) return <FirstTime at={at} wish={wish} />;
  return open ? <Opened at={at} files={files} key={[wish, ...files?.map(({ name }) => name) ?? []].join('\n')} wish={wish} /> : null;
}

/** Over the photo; with photos of a project on its page, as long as that is what is open. */
function usePlace(isOfProject: boolean): HTMLElement | null {
  const hubOpen = useEditorStore(state => state.hubOpen), [page, setPage] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => { setPage(isOfProject && hubOpen ? document.getElementById('project-hub') : null); }, [hubOpen, isOfProject]);
  return page ?? document.getElementById('canvas-workspace');
}

function FirstTime({ at, wish }: { readonly at: HTMLElement | null; readonly wish: string }) {
  useEffect(() => () => queueMicrotask(() => { if (wish.trim() !== '' && !useProgramBoxWindow.getState().on) giveBackUnsaid(wish); }), [wish]);
  return at ? createPortal(<section aria-label="Ask" className="absolute z-[9] max-w-[560px] -translate-x-1/2 rounded-dialog bg-panel p-4 text-primary shadow-xl" data-ask-draft-bar="true" data-automation-workspace-host="true"
    style={{ bottom: 'var(--canvas-draft-bottom, 12px)', left: 'var(--canvas-draft-x, 50%)', width: 'var(--canvas-draft-width, calc(100% - 24px))' }}><NewAskCard /></section>, at) : null;
}

/** Turned off meanwhile: what was in the bar could be finished, and then it goes. */
const setAlive = (isAlive: boolean): void => useProgramBoxWindow.setState(({ on, open }) => ({ isAlive, open: open && (on || isAlive) }));
function Opened({ at, files, wish }: { readonly at: HTMLElement | null; readonly files: readonly File[] | null; readonly wish: string }) {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions(), road = useMemo(() => (actions ? askRoads.make(actions) : null), [actions]);
  return road ? <AskFace at={at} firstFiles={files} firstWish={wish} onEarlier={giveToEarlierAsk} onUnsaid={giveBackUnsaid} onAlive={setAlive} onOlder={said => useProgramBoxWindow.setState({ older: true, wish: said })} onClose={(isKept) => { const documentId = useEditorStore.getState().document?.id; useProgramBoxWindow.setState({ open: false, kept: isKept && wish !== '' && documentId ? { wish, documentId } : null }); }} road={road} /> : null;
}
