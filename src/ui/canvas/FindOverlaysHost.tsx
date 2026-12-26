import { Suspense, useEffect, type RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import type { ShowNotification } from '@/lib/platform/notifications';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import type { WholeLayerPixelOpRun } from '@/ui/canvas/pixelOps/wholeLayerPixelOpRun';
import { closeFindCables, registerCableProbe, useFindCablesOpen } from './findCablesState';
import { closeFindSpecks, useFindSpecksOpen } from './findSpecksState';

const FindSpecks = retryableSurface(
  async () => ({ default: (await import('./find-specks-lazy/FindSpecks')).FindSpecks }),
  'Find Specks',
  'corner',
);
const FindCables = retryableSurface(
  async () => ({ default: (await import('./find-cables-lazy/FindCables')).FindCables }),
  'Find Cables and Wires',
  'corner',
);

export interface FindOverlaysHostProps {
  readonly barClassName: string;
  readonly commitLayerTileCommand: WholeLayerPixelOpRun['commitLayerTileCommand'];
  readonly compositorRef: RefObject<Compositor | null>;
  readonly dirtyRef: { current: boolean };
  readonly editIsActive: () => boolean;
  readonly hasDocument: boolean;
  readonly showToast: ShowNotification;
  readonly spacePressedRef: RefObject<boolean>;
}

/** True while either Find Specks or Find Cables and Wires owns the canvas overlay. */
export function useFindOverlayOpen(): boolean {
  const specks = useFindSpecksOpen();
  const cables = useFindCablesOpen();
  return specks || cables;
}

/** Hosts the lazy Find Specks and Find Cables overlays and registers the live Ask cable probe without adding eager bytes. */
export function FindOverlaysHost({
  barClassName,
  commitLayerTileCommand,
  compositorRef,
  dirtyRef,
  editIsActive,
  hasDocument,
  showToast,
  spacePressedRef,
}: FindOverlaysHostProps) {
  const findingSpecks = useFindSpecksOpen();
  const findingCables = useFindCablesOpen();

  useEffect(() => registerCableProbe(async (signal) => {
    const { probeAndOpenFindCables } = await import('./find-cables-lazy/probeCablesForAsk');
    return probeAndOpenFindCables(compositorRef.current, editIsActive, signal);
  }), [compositorRef, editIsActive]);

  if (!hasDocument) return null;
  if (findingSpecks) {
    return (
      <Suspense fallback={null}>
        <FindSpecks
          barClassName={barClassName}
          commitLayerTileCommand={commitLayerTileCommand}
          compositorRef={compositorRef}
          dirtyRef={dirtyRef}
          editIsActive={editIsActive}
          onLoadClose={closeFindSpecks}
          showToast={showToast}
          spacePressedRef={spacePressedRef}
        />
      </Suspense>
    );
  }
  if (findingCables) {
    return (
      <Suspense fallback={null}>
        <FindCables
          barClassName={barClassName}
          commitLayerTileCommand={commitLayerTileCommand}
          compositorRef={compositorRef}
          dirtyRef={dirtyRef}
          editIsActive={editIsActive}
          onLoadClose={closeFindCables}
          showToast={showToast}
          spacePressedRef={spacePressedRef}
        />
      </Suspense>
    );
  }
  return null;
}
