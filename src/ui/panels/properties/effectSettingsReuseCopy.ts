export const EFFECT_SETTINGS_REUSE_COPY = {
  launch: 'Use Settings From…',
  loading: 'Opening settings…',
  closeLoading: 'Close Settings Review',
  loadFailed: 'Could not open. The first time may need a connection. Close this and try again.',
  unavailable: 'Select one effect on an unlocked layer and finish any preview or number entry first.',
  retired: 'The effect changed while this was open. Close it and open it again from Properties.',
  applied: 'Settings applied. You can undo it.',
  unchanged: 'Nothing to change.',
  refused: 'The settings were not applied. Close this and check the effect, then try again.',
  unconfirmed: 'Could not confirm the change. Check the effect and History. If an adjustment is still open, choose Finish Adjustment, Cancel Adjustment or Keep Current State.',
} as const;
