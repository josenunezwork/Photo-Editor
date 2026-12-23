/** Person-facing copy for device-enforced area locking and Show-Me-The-Area pauses. */
export const PIXEL_LOCK_COPY = /*#__PURE__*/ Object.freeze({
  useMarkedArea: 'Use Marked Area',
  markedAreaAnswer: 'Use the area I marked.',
  markedAreaUnavailable: 'The marked area could not be used for this request.',
  showAreaHeadline: 'Show me the area to edit',
  /**
   * A marked-area turn whose edit must show the image service the whole photo, or 90% of it or more: always asked first,
   * whatever that call holds. Also said for an area the engine found, so no line here speaks of a mark.
   */
  wholePhotoHoldHeadline: 'This edit needs the whole photo, or nearly all of it',
  wholePhotoHoldBody: 'To make this change, the image service has to see the whole photo, or nearly all of it. Changes stay inside the area. More may be held than for a crop of the area.',
  wholePhotoHoldOption: 'Send the whole photo',
  /** The other choice at that stop, when the turn already made a draft from the marked area alone, and when it did not. */
  wholePhotoHoldKeepOption: 'Keep the result so far',
  wholePhotoHoldLeaveOption: 'Leave the photo as it is',
  wholePhotoHoldKeptNote: 'This is the result without that step. The whole photo was not sent.',
  wholePhotoEngineLimit: (needed: string, allowed: string) => `The engine could not make this change. Sending the whole photo was not possible: the image service needs up to ${needed} held for it, and this engine allows ${allowed} per image. To allow it, restart the engine with a per-image limit of at least ${needed}.`,
  wholePhotoImageLimit: (needed: string, limit: string) => `The engine could not make this change. Sending the whole photo was not possible: it needs up to ${needed} held, and this request’s image limit is ${limit}. To allow it, choose Change the Request and set the image limit to at least ${needed}.`,
  wholePhotoHoldLeftNote: 'Nothing was changed. The whole photo was not sent.',
  showAreaBody: 'I couldn’t isolate that area cleanly on my own. Click or brush the area you want changed — everything outside stays untouched.',
  showAreaWholePhotoOption: 'Let the image model change the whole photo',
  zeroOutsideSentence: 'Only the marked area was changed. 0 pixels changed outside it.',
  wholePhotoChoiceSentence: 'The whole photo was open to change — your choice',
  boundarySpillRejected: 'This draft spilled across the area edge and left a visible cut when locked to the area. Try again or adjust the area.',
  misalignedCandidate: 'The result did not line up with your photo.',
  outsideViolation: 'This draft changed pixels outside the locked area and was blocked.',
  keepOutsideViolation: 'Keep was blocked because pixels outside the marked area would have changed.',
  missingCanonicalRegion: 'This result lost its area, so it can’t be kept safely. Try the edit again.',
  wholePhotoGrantRequired: 'Keep was blocked because editing the whole photo was not approved for this turn.',
});
