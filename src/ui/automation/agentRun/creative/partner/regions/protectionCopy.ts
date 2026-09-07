/**
 * Copy for the ongoing protected appearance (CP1 §9, CP0 §3, ADR 0082).
 *
 * Two things this wording must never blur: the frozen reference is an appearance
 * the person inspected and accepted, not "the newest candidate"; and exact
 * unchanged support is stated separately from the blended edge, because a
 * feathered boundary is a bounded blend and is never called unchanged.
 */
export const PROTECTED_AREA_COPY = Object.freeze({
  title: 'Protected Area',
  protect: 'Protect This Area',
  protectMeaning: 'Later corrections will change the rest of the photo and keep this area as it is now.',
  /** CP1 §9's required caption; the reference thumbnail is rendered beside it. */
  caption: 'Keep this area as shown in',
  referenceAlt: 'The protected appearance of this area',
  chipRemove: 'Release Protection',
  released: 'Protection released. Later corrections can change this area again.',
  update: 'Update Protected Appearance',
  updatePrompt: 'This is the appearance a protection update would keep. Nothing changes until you accept it.',
  updateAccept: 'Use This Appearance',
  updateCancel: 'Keep the Current Reference',
  updateAlt: 'The proposed new protected appearance',
  updated: 'The protected appearance now names the photo you just accepted.',
  frozen: 'This area is protected. Its reference is the appearance shown here.',
  working: 'Freezing this area against the photo you kept…',
  supportUnknown: 'Exact preservation is reported by the check that runs before Keep.',

  /** Honest refusals. None of them removes an area, a treatment or a kept edit. */
  unavailableTitle: 'This area cannot be protected yet',
  nothingDeleted: 'Nothing was removed. Your reviewed areas and every kept edit are unchanged.',
  reasonNotAdmitted: 'Frozen protection is not qualified in this build, so it is not offered as a real guarantee.',
  reasonNoArea: 'Review an area with Use This Area before protecting it.',
  reasonNoKept: 'Keep the appearance you want to protect first. A protection names a photo you inspected, not a draft.',
  reasonBusy: 'Finish the step in progress before protecting an area.',
  reasonSourceChanged: 'The photo changed. Review this area again on the current photo.',
  reasonCapacity: 'The photo is larger than the checked resource limit for a frozen reference on this device.',
  reasonRefused: 'The check against the photo you kept did not finish, so no protection was created.',

  /** CP0 §3: at the limit, offer options — never merge, replace or forget an area. */
  optionsTitle: 'What you can do instead',
  optionRevise: 'Revise one of the areas you already reviewed.',
  optionRemove: 'Remove a treatment you have not kept yet.',
  optionFinish: 'Finish this assignment and start a new one from the photo you kept.',
});
