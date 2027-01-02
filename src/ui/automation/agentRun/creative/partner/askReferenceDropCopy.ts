/** Words for adding an image to Ask: the panel and photo drop targets, the three uses and the pill's route line. */
export const ASK_REFERENCE_DROP_COPY = Object.freeze({
  panelDrop: 'Drop to add this image',
  openAsPhoto: 'Open as a photo',
  showAsk: 'Add to Ask',
  usesLabel: 'What this image is for',
  /** Leads the row of uses under the pill; each label finishes it. */
  usesLead: 'Use it',
  /**
   * The pill's second line when Send would answer on the device. If the device then declines, a paired engine's Send
   * card opens with the image listed, so "stays" is promised only short of the person's own confirmation there.
   */
  stays: 'Stays on this device unless you confirm',
  /**
   * The pill's second line when Send would hand the request to the image engine. Its Send card always stops first for an
   * image, and lists it unticked, so the line says "can".
   */
  sent: 'Can go to the image engine after you confirm',
  /** The pill's second line when the line under the box has said that the image goes with the press. */
  goes: 'Goes with your words when you send',
  /**
   * In the box, beside Add Image: its words mean an image and none is added. The words stay, and nothing went anywhere.
   * They can still have meant the open photo, so the line names the other way on too.
   */
  missing: 'Add the image you mean, or say what to change. Nothing was sent.',
  /** The same, when the image in the box is there for the words beside it and another request was asked for. */
  taken: 'This image goes with the words in the box. To use it for that request, clear them first. Nothing was sent.',
  /** Each use writes its sentence into the box; the person still sends it. */
  uses: Object.freeze({
    'match-look': Object.freeze({ label: 'For its look', sentence: 'Match the look of this image.' }),
    background: Object.freeze({ label: 'As background', sentence: 'Use this image as the background.' }),
    insert: Object.freeze({ label: 'In the photo', sentence: 'Put this image in the photo.' }),
  }),
});
