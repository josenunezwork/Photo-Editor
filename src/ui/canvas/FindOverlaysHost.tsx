import { Suspense, useEffect, type RefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import type { ShowNotification } from '@/lib/platform/notifications';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import type { WholeLayerPixelOpRun } from '@/ui/canvas/pixelOps/wholeLayerPixelOpRun';
import { closeFindCables, closeFindSpecks, registerCableProbe, useAnyFindOverlayOpen, useFindCablesOpen, useFindSpecksOpen } from './findSpecksState';

const FindSpecks = retryableSurface(async () => ({ default: (await import('./find-specks-lazy/FindSpecks')).FindSpecks }), 'Find Specks', 'corner');
const FindCables = retryableSurface(async () => ({ default: (await import('./find-cables-lazy/FindCables')).FindCables }), 'Find Cables and Wires', 'corner');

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

export const useFindOverlayOpen = useAnyFindOverlayOpen;

export function FindOverlaysHost({ hasDocument, ...props }: FindOverlaysHostProps) {
  const specks = useFindSpecksOpen(), cables = useFindCablesOpen();
  useEffect(() => registerCableProbe(async (signal) => (await import('./find-cables-lazy/cablePaths')).probeAndOpenFindCables(props.compositorRef.current, props.editIsActive, signal)), [props.compositorRef, props.editIsActive]);
  if (!hasDocument || (!specks && !cables)) return null;
  const Overlay = specks ? FindSpecks : FindCables;
  return <Suspense fallback={null}><Overlay {...props} onLoadClose={specks ? closeFindSpecks : closeFindCables} /></Suspense>;
}
