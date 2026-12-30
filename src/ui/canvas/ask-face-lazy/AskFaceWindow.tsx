import { lazy, Suspense, useMemo } from 'react';

import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';

import { AskFace } from './AskFace';
import { askRoads } from './askRoads';

const ProgramBoxWindow = lazy(async () => ({ default: (await import('@/ui/canvas/program-box-lazy/ProgramBoxWindow')).ProgramBoxWindow }));

/** Ask in the Mac app (lazyPhotoControls.tsx, behind `--program-box`). What only the older window has is one press away in it. */
export function AskFaceWindow() {
  const open = useProgramBoxWindow(state => state.open), wish = useProgramBoxWindow(state => state.wish);
  const older = useProgramBoxWindow(state => state.older);
  if (older) return <Suspense fallback={null}><ProgramBoxWindow /></Suspense>;
  return open ? <Opened key={wish} wish={wish} /> : null;
}

const setAlive = (isAlive: boolean): void => useProgramBoxWindow.setState({ isAlive });
function Opened({ wish }: { readonly wish: string }) {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions(), road = useMemo(() => (actions ? askRoads.make(actions) : null), [actions]);
  return road ? <AskFace firstWish={wish} onAlive={setAlive} onOlder={said => useProgramBoxWindow.setState({ older: true, wish: said })} onClose={(isKept) => { const documentId = useEditorStore.getState().document?.id; useProgramBoxWindow.setState({ open: false, kept: isKept && wish !== '' && documentId ? { wish, documentId } : null }); }} road={road} /> : null;
}
