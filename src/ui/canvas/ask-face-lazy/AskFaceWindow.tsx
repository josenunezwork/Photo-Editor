import { useMemo } from 'react';

import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';

import { AskFace } from './AskFace';
import { askRoads } from './askRoads';

/** In place of `ProgramBoxWindow` in lazyPhotoControls.tsx, behind the same switch of the Mac app: the same store opens it. */
export function AskFaceWindow() {
  const open = useProgramBoxWindow(state => state.open), wish = useProgramBoxWindow(state => state.wish);
  return open ? <Opened key={wish} wish={wish} /> : null;
}

function Opened({ wish }: { readonly wish: string }) {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions(), road = useMemo(() => (actions ? askRoads.make(actions) : null), [actions]);
  return road ? <AskFace firstWish={wish} onClose={(isKept) => { const documentId = useEditorStore.getState().document?.id; useProgramBoxWindow.setState({ open: false, kept: isKept && wish !== '' && documentId ? { wish, documentId } : null }); }} road={road} /> : null;
}
