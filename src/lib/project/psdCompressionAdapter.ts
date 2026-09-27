import { zlibSync } from 'fflate';

// ag-psd calls deflate with an unsigned byte channel and no options. Its read
// path keeps Pako's original inflater, including wrapper and checksum handling.
export { inflate } from 'pako/lib/inflate.js';

export function deflate(channel: Uint8Array, ...unexpectedOptions: unknown[]): Uint8Array {
  if (!(channel instanceof Uint8Array) || unexpectedOptions.length !== 0) {
    throw new TypeError('PSD compression requires one Uint8Array channel without options.');
  }
  return zlibSync(channel, { level: 6 });
}
