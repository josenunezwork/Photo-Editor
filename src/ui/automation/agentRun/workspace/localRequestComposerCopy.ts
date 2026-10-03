export const LOCAL_REQUEST_COMPOSER_COPY = Object.freeze({
  launch: 'Compose Local Request…',
  title: 'Compose Local Request',
  description: 'Choose whole-image edits in order and review their exact request text. Using this request changes only the goal; prepare and run it separately.',
  loading: 'Loading the local request composer…',
  loadFailed: 'The local request composer could not load. Close it and try again.',
  busy: 'The local request composer cannot open while Agent Run or editor work is pending. Wait for it to settle, or stop the active run, then review the current goal and source before trying again.',
  staleAdmission: 'The goal, source, target, or Agent Run context changed before the composer could open. Review the current goal, source, and target, then open a fresh composer.',
  stale: 'The goal, source, or target changed. This draft can no longer replace the goal. Close it and open a fresh composer.',
  cancel: 'Cancel',
});
