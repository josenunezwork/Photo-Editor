import { removesWhatIsMarked } from '@/lib/automation/generalImage/newPictureRequest';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { useEditorStore } from '@/state/editorStore';
import { readAskPictureWords } from '@/ui/automation/agentRun/creative/partner/askPictureWords';
import { peekAskReference } from '@/ui/automation/agentRun/creative/partner/askReferenceAttachmentState';
import type { GeneralImageWaitingPicture } from '@/ui/automation/agentRun/generalImage/generalImageThreadSeat';
import { engineMakesOnePicture, onePictureWords } from './onePictureOffer';

/** Which words the engine in reach answers with one picture from Google. Read as its card reads them, so both name one price. */
export function askOnePicture(worker: GeneralImageWorkerStatus | null, paidImages: boolean, documentId: string | null) {
  const makes = (text: string): boolean => {
    if (!worker || !paidImages || peekAskReference(documentId, text) !== null) return false;
    const words = onePictureWords(text, useEditorStore.getState().document);
    return words !== null && engineMakesOnePicture(worker, words);
  };
  return {
    makes,
    /** "Remove this" over a mark: it may be a person, and the device's own fill only suits a flat spot, so the picture comes first. */
    takesOutMarked: (text: string): boolean => removesWhatIsMarked(text) && makes(text),
    /** What a press does with the box's words: opens the card for one picture, or keeps the picture that waits. */
    route: (text: string, toEngine: boolean, picture: GeneralImageWaitingPicture | 'coming' | null): 'card' | 'keeps' | null =>
      picture !== null && picture !== 'coming' ? readAskPictureWords(text) === null ? 'keeps' : null : toEngine && makes(text) ? 'card' : null,
  };
}
