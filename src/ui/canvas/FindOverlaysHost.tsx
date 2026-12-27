import { Suspense, useEffect, type RefObject } from 'react';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { closeFindCables, closeFindSpecks, registerCableProbe, registerFindPorts, useAnyFindOverlayOpen, useFindCablesOpen, useFindSpecksOpen, type FindPorts } from './findSpecksState';

const FindSpecks = retryableSurface(async () => ({ default: (await import('./find-specks-lazy/FindSpecks')).FindSpecks }), 'Find Specks', 'corner');
const FindCables = retryableSurface(async () => ({ default: (await import('./find-cables-lazy/FindCables')).FindCables }), 'Find Cables and Wires', 'corner');

export interface FindOverlaysHostProps extends FindPorts {
  readonly barClassName: string;
  readonly hasDocument: boolean;
  readonly spacePressedRef: RefObject<boolean>;
}

export const useFindOverlayOpen = useAnyFindOverlayOpen;

export function FindOverlaysHost({ hasDocument, ...props }: FindOverlaysHostProps) {
  const specks = useFindSpecksOpen(), cables = useFindCablesOpen();
  useEffect(() => registerCableProbe(async (signal) => (await import('./find-cables-lazy/cablePaths')).probeAndOpenFindCables(props.compositorRef.current, props.editIsActive, signal)), [props.compositorRef, props.editIsActive]);
  const { commitLayerTileCommand, compositorRef, dirtyRef, editIsActive, showToast } = props;
  useEffect(() => registerFindPorts({ commitLayerTileCommand, compositorRef, dirtyRef, editIsActive, showToast }), [commitLayerTileCommand, compositorRef, dirtyRef, editIsActive, showToast]);
  if (!hasDocument || (!specks && !cables)) return null;
  const Overlay = specks ? FindSpecks : FindCables;
  return <Suspense fallback={null}><Overlay {...props} onLoadClose={specks ? closeFindSpecks : closeFindCables} /></Suspense>;
}
