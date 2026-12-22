/** The sentences every wait shares, so a panel, a dialog and the canvas say the same thing at the same moment. */
export const WAITING_COPY = Object.freeze({
  loading: (name: string) => `Loading ${name}…`,
  /** Shown once a load has run long: what is happening, in the person's words. */
  longLoad: (name: string) => `Still loading ${name}. A slow connection can cause this.`,
  /** Records already on this device. */
  longRead: (name: string) => `Still reading ${name} on this device.`,
  /** The canvas's own long work. It runs on this device, so no connection is mentioned. */
  longWork: 'Still working. Large photos take longer.',
  escCancels: 'Press Esc to cancel.',
  cancelOpening: (name: string) => `Cancel opening ${name}`,
});
