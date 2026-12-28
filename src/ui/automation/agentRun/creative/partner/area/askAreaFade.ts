import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { askAreaPickPoints, isAskAreaPointPick, noteAskAreaPointPick } from './askAreaHideCover';
import { readAskAreaPhoto } from './askAreaPhotoRead';
import { refineAskMarkedArea, resolveActiveAskArea } from './askAreaState';

/**
 * Remove was chosen for a thing that was clicked: its outline moves out over the soft shadow around it first, in plain
 * view, so that no gray ghost of it stays. Only what is outlined is filled. A brushed mark says itself what should go.
 */
export async function showAskAreaFade(signal: AbortSignal): Promise<void> {
  const document = useEditorStore.getState().document, mark = resolveActiveAskArea(document), from = mark.source === 'ask' ? mark.featheredMask : null;
  if (!document || !from || !isAskAreaPointPick(from)) return;
  const { height, id, revision, width } = document;
  const { FADE_EDGE, withFadeAround, withSoftRim } = await import('@/ui/canvas/segmentation-lazy/fadeAroundThing');
  const small = await readAskAreaPhoto({ documentId: id, revision }, FADE_EDGE, () => null);
  if (!small || signal.aborted) return;
  const thing = withSoftRim(createSelectionFromNormalizedMask(width, height, from));
  const picture = { width: small.width, height: small.height, data: new Uint8Array(small.data.buffer, small.data.byteOffset, small.data.byteLength) };
  const faded = withFadeAround(thing, picture);
  // No shadow to take along: the outline stays the one that was clicked.
  if (faded === thing) return;
  refineAskMarkedArea({ documentId: id, revision, width, height }, from, noteAskAreaPointPick(faded.data, askAreaPickPoints(from)));
}
