import { zlibSync } from 'fflate';
import { Inflate } from 'pako/lib/inflate.js';

import { MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';

/** What one Photoshop file may unpack to in all: four times the pixels it may hold, for extra channels and masks. */
const MAX_PSD_INFLATED_BYTES = 2 * 1024 * 1024 * 1024;
let inflatedBytes = 0;

/** Called before each file is read; ag-psd gives `inflate` no size and no file to count against. */
export function beginPsdInflate(): void {
  inflatedBytes = 0;
}

/**
 * ag-psd's channel inflate, with Pako's wrapper and checksum handling. Pako itself has no output limit: 3 MB took 6 GB.
 * The message is the one `readPsdFailure` reads as a size refusal.
 */
export function inflate(channel: Uint8Array): Uint8Array {
  const stream = new Inflate();
  const keep = stream.onData.bind(stream);
  let held = 0;
  stream.onData = (chunk) => {
    held += chunk.byteLength;
    inflatedBytes += chunk.byteLength;
    if (held > MAX_RGBA8_BUFFER_BYTES || inflatedBytes > MAX_PSD_INFLATED_BYTES) throw new Error('Exceeded memory limit');
    keep(chunk);
  };
  stream.push(channel);
  if (stream.err) throw new Error(stream.msg || 'The compressed channel is damaged.');
  return stream.result;
}

export function deflate(channel: Uint8Array, ...unexpectedOptions: unknown[]): Uint8Array {
  if (!(channel instanceof Uint8Array) || unexpectedOptions.length !== 0) {
    throw new TypeError('PSD compression requires one Uint8Array channel without options.');
  }
  return zlibSync(channel, { level: 6 });
}
