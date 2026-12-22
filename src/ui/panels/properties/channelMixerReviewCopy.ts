export const CHANNEL_MIXER_REVIEW_COPY = {
  launch: 'Edit Channel Mix…',
  loading: 'Opening Channel Mixer…',
  closeLoading: 'Close Channel Mixer Review',
  loadFailed: 'Could not open. The first time may need a connection. Close this and try again; the quick controls still work.',
  unavailable: 'Select one Channel Mixer effect on an unlocked layer and finish any preview or number entry first. Settings this cannot read stay as they are; the quick controls still work.',
  retired: 'The effect changed. Reopen to keep editing.',
  applied: 'Channel mix updated. You can undo it.',
  unchanged: 'Nothing to change.',
  refused: 'The channel mix was not applied. Check the effect and History. If an adjustment is still open, choose Finish Adjustment, Cancel Adjustment or Keep Current State, then try again.',
  unconfirmed: 'Could not confirm the change. Check the effect and History. If an adjustment is still open, choose Finish Adjustment, Cancel Adjustment or Keep Current State.',
} as const;

