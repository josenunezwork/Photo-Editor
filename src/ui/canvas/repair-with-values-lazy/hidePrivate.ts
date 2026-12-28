/** Hide Private Details with its values: what is surely private is covered for good; what may be is named and left. */
import { HidePrivateDetailsWorkerClient } from '@/lib/pixelOps/hidePrivate/hidePrivateDetailsWorkerClient';
import type { HidePrivateKind, HidePrivateStyle } from '@/lib/pixelOps/hidePrivate/hidePrivateTypes';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { createReadNativeRect, findPrivateRegions, isSurelyPrivate, PREVIEW_MAX_EDGE, type PrivateFind } from '@/ui/dialogs/findPrivateRegions';
import { commitHiddenDetailsToDocument } from '@/ui/dialogs/hidePrivateDetailsCommit';
import { HIDE_PRIVATE_COPY as COPY } from '@/ui/dialogs/hidePrivateDetailsCopy';

import { boxRound, refused, type RepairAnswer } from './repairAnswer';

export interface HidePrivateValues { readonly style: HidePrivateStyle; readonly face: boolean; readonly plate: boolean; readonly text: boolean; readonly unsure: boolean }

const NAMES: Partial<Record<HidePrivateKind, string>> = { face: 'face', plate: 'plate', text: 'writing' };

export async function hidePrivate(actions: CanvasActions, values: HidePrivateValues, signal: AbortSignal): Promise<RepairAnswer> {
  const { document, resourceBridge } = useEditorStore.getState();
  if (!document) return refused(COPY.noPhoto);
  if (shopReadyPort()?.editIsActive() || hasPendingRasterCommit()) return refused('Finish the current edit first.');
  if (!values.face && !values.plate && !values.text) return refused('Give at least one of faces, plates and writing the value true.');
  const sample = await resourceBridge?.captureCompositeSampleAsync?.(PREVIEW_MAX_EDGE, signal) ?? actions.sampleMergedPixels(PREVIEW_MAX_EDGE);
  if (!sample) return refused(COPY.noPhoto);
  const preview = { width: sample.width, height: sample.height, data: new Uint8Array(sample.data) }, worker = new HidePrivateDetailsWorkerClient();
  const readNativeRect = createReadNativeRect(actions, document, signal);
  try {
    const { finds, faceUnavailable } = await findPrivateRegions(preview, document.width, document.height, worker, signal, undefined, readNativeRect);
    // To go on would leave every face in a photo whose caller believes them hidden.
    if (values.face && faceUnavailable) return refused(`${COPY.noFaceFinder} Nothing was hidden. Run it again with faces false to hide the rest.`);
    const isAsked = ({ region: { kind } }: PrivateFind) => (kind === 'face' || kind === 'plate' || kind === 'text') && values[kind];
    const taken = finds.filter((find) => isAsked(find) && (values.unsure || isSurelyPrivate(find)));
    const say = (find: PrivateFind) => {
      const { kind, rect: { x, y, w, h } } = find.region;
      return { kind: NAMES[kind] ?? kind, ...boxRound([{ x, y }, { x: x + w, y: y + h }], document) };
    };
    const left = finds.filter((find) => !taken.includes(find)).map((find) => ({ ...say(find), why: isAsked(find) ? 'unsure' : 'not asked for' }));
    const unsure = left.filter(({ why }) => why === 'unsure').length;
    const details = { hidden: taken.map(say), stillVisible: left, note: COPY.checkYourself };
    if (!taken.length) {
      return {
        kind: 'nothing', found: finds.length, details,
        reason: unsure ? `Nothing was hidden. ${String(unsure)} ${unsure === 1 ? 'place' : 'places'} in stillVisible may be private. Look at them, then run it again with unsure true to hide them.`
          : `Nothing of that kind was found, and nothing was hidden. ${COPY.checkYourself}`,
      };
    }
    const isKept = await commitHiddenDetailsToDocument({
      doc: document, actions, preview, regions: taken.map(({ region }) => ({ ...region, status: 'hidden' })), style: values.style, clearBelow: true, worker, signal,
    });
    return isKept ? { kind: 'done', found: finds.length, details } : refused(COPY.commitFailed);
  } catch (error) {
    return refused(error instanceof Error && error.message ? error.message : COPY.commitFailed);
  } finally {
    worker.dispose();
  }
}
