import { useCallback, useEffect, useRef, useState } from 'react';
import { Layers } from 'lucide-react';

import { publishPutOnSurfaceOpen, putOnSurfaceRefusal, requestPutOnSurface, type PutOnSurfaceRequest } from '@/lib/shell/putOnSurfaceRequest';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { PhotoSheetFooter, PhotoSheetSlider, PhotoSheetTrouble } from '@/ui/dialogs/PhotoSheetParts';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { Dialog } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { ClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';

import { SurfaceCanvasOverlay } from './SurfaceCanvasOverlay';
import type { CylinderPlacement, SurfacePoint, SurfaceQuad } from './surfaceMath';
import { openSurfaceSession, PUT_ON_SURFACE_COPY as COPY, type SurfacePickState, type SurfaceSession } from './surfaceSession';

const START_LIGHT = 85;

export function PutOnSurface({ request }: { readonly request: PutOnSurfaceRequest }) {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions(), surfaceStyle = usePhotoSheetOverPanels(true), firstRef = useRef<HTMLSpanElement>(null);
  const possible = useEditorStore((state) => !state.hubOpen && state.document?.id === request.documentId
    && !putOnSurfaceRefusal(state.document, findLayerById(state.document.layers, request.layerId) ?? null));
  const [session, setSession] = useState<SurfaceSession | null>(null), [picked, setPicked] = useState<SurfacePickState | null>(null);
  const [detecting, setDetecting] = useState(false), [light, setLight] = useState(START_LIGHT), [showsBefore, setShowsBefore] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null), [notice, setNotice] = useState<HeldClampNotice | null>(null);
  const priorToolRef = useRef<string | null>(null), keptRef = useRef(false);

  const close = useCallback((restoreTool = true) => {
    if (restoreTool && priorToolRef.current === 'transform' && useEditorStore.getState().activeTool === 'move') useEditorStore.getState().setActiveTool('transform');
    requestPutOnSurface(null);
  }, []);

  // Step Free Transform aside while the surface sheet is open so its bar and frame never clash with the corners.
  useEffect(() => {
    publishPutOnSurfaceOpen(true);
    if (useEditorStore.getState().activeTool === 'transform') { priorToolRef.current = 'transform'; useEditorStore.getState().setActiveTool('move'); }
    return () => {
      publishPutOnSurfaceOpen(false);
      if (!keptRef.current && priorToolRef.current === 'transform' && useEditorStore.getState().activeTool === 'move') useEditorStore.getState().setActiveTool('transform');
    };
  }, []);
  useEffect(() => { if (!possible) close(false); }, [possible, close]);

  useEffect(() => {
    const stop = new AbortController();
    if (actions) void openSurfaceSession(actions, request, stop.signal, {
      onPicked: (next) => { if (!stop.signal.aborted) { setDetecting(false); setShowsBefore(false); setPicked(next); } },
      onWarpReady: (ready) => { if (!stop.signal.aborted) setPicked((prev) => (prev ? { ...prev, warpReady: ready } : prev)); },
      onTrouble: (reason) => { if (!stop.signal.aborted) { setDetecting(false); setTrouble(reason); } },
    }).then((opened) => { if (!stop.signal.aborted) { if (typeof opened === 'string') setTrouble(opened); else setSession(opened); } });
    return () => stop.abort();
  }, [actions, request]);

  useEffect(() => {
    if (!session || !picked || trouble !== null) return;
    if (picked.mode === 'quad') session.showFlat(picked.corners, light, showsBefore); else session.showCylinder(light, showsBefore);
  }, [session, picked, light, showsBefore, trouble]);

  const handlePick = (at: SurfacePoint) => { if (session && !detecting) { setTrouble(null); setDetecting(true); session.pick(at); } };
  const handleCorners = (corners: SurfaceQuad) => { setShowsBefore(false); setPicked((p) => (p ? { ...p, mode: 'quad', corners, warpReady: true } : p)); };
  const handleCylinder = (placement: CylinderPlacement, isFinal: boolean) => {
    setShowsBefore(false);
    setPicked((p) => { if (!p) return p; session?.updateCylinder(p.cylinder, placement, isFinal); return { ...p, placement, warpReady: false }; });
  };
  const handleKeep = () => { if (!session || !picked) return; const reason = session.keep(picked, light); if (reason) setTrouble(reason); else { keptRef.current = true; close(false); } };

  const isReady = session !== null && trouble === null, isEditing = isReady && picked !== null && !detecting, canKeep = isEditing && picked.warpReady;
  const busy = (!session || detecting || (picked !== null && !picked.warpReady)) && !trouble;
  const prompt = !session ? COPY.loading : detecting ? COPY.detecting : !picked ? COPY.pick : picked.mode === 'cylinder' ? COPY.roundHint : picked.snappedEdges ? COPY.edgesHint : COPY.quadHint;

  return <>
    {isReady && !showsBefore && !detecting ? <SurfaceCanvasOverlay artAspect={session.artAspect} corners={picked?.corners ?? null} crop={session.crop} cylinder={picked?.cylinder ?? null}
      mode={picked?.mode ?? 'quad'} onCorners={handleCorners} onCylinder={handleCylinder} onPick={handlePick} placement={picked?.placement ?? { cx: 0.5, cy: 0.5, scale: 0.78 }} stage={picked ? 'editing' : 'pick'} /> : null}
    <Dialog footer={<PhotoSheetFooter canKeep={canKeep} copy={COPY} onBefore={setShowsBefore} onCancel={() => close(true)} onKeep={handleKeep} showsBefore={showsBefore} />}
      icon={Layers} initialFocusRef={firstRef} onOpenChange={(next) => { if (!next) close(true); }} open overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceClassName="!z-[51]" surfaceStyle={surfaceStyle} surfaceWidthClass="w-[min(372px,calc(100vw-24px))]" title={COPY.title} tone="tool">
      <div aria-busy={busy} className="flex flex-col gap-4">
        <div className="flex items-center gap-2 text-[12px] leading-4 text-secondary">{busy ? <BusyMark /> : null}<p aria-live="polite" role="status">{prompt}</p></div>
        <PhotoSheetSlider isOff={!isEditing} label={COPY.light} note={COPY.lightNote} onChange={(next) => { setShowsBefore(false); setLight(next); }}
          onNotice={setNotice} start={START_LIGHT} thumbRef={firstRef} value={light} waiting={trouble ?? COPY.pick} />
        {isEditing ? (
          <div className="flex flex-wrap items-center gap-2">
            <button className={BUTTON_SECONDARY} onClick={() => { setShowsBefore(false); setPicked(null); session.showPick(); }} type="button">{COPY.pickAgain}</button>
            {picked.mode === 'cylinder' ? <button className={BUTTON_SECONDARY} onClick={() => { setShowsBefore(false); setPicked({ ...picked, mode: 'quad', snappedEdges: false, warpReady: true }); }} type="button">{COPY.useCorners}</button>
              : <button className={BUTTON_SECONDARY} onClick={() => { setShowsBefore(false); session.updateCylinder(picked.cylinder, picked.placement, true); setPicked({ ...picked, mode: 'cylinder', warpReady: false }); }} type="button">{COPY.wrap}</button>}
          </div>
        ) : null}
        <ClampNotice text={heldClampText(notice, { [COPY.light]: light })} />
        <PhotoSheetTrouble copy={COPY} onCompareOff={() => { setTrouble(null); if (!picked) session?.showPick(); }} trouble={trouble} />
      </div>
    </Dialog>
  </>;
}
