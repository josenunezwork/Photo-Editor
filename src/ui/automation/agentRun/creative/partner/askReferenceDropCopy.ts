/** Words for handing Ask a picture: the panel and photo drop targets, the three uses and the pill's route line. */
export const ASK_REFERENCE_DROP_COPY = Object.freeze({
  panelDrop: 'Drop to show Ask this image',
  openAsPhoto: 'Open as a photo',
  showAsk: 'Show Ask',
  usesLabel: 'What this image is for',
  /** Leads the row of uses under the pill; each label finishes it. */
  usesLead: 'Use it',
  /** The pill's second line when Send would answer on the device. */
  stays: 'Stays on this device',
  /** The pill's second line when Send would take the request, image included, to the image engine. */
  sent: 'Sent with this request',
  /** Each use writes its sentence into the box; the person still sends it. */
  uses: Object.freeze({
    'match-look': Object.freeze({ label: 'For its look', sentence: 'Match the look of this image.' }),
    background: Object.freeze({ label: 'As background', sentence: 'Use this image as the background.' }),
    insert: Object.freeze({ label: 'In the photo', sentence: 'Put this image in the photo.' }),
  }),
});
