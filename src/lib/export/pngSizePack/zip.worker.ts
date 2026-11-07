import { zipSync } from 'fflate';
import { hashBytes } from './contract';
import type { DeliveryIntent } from './delivery';
self.onmessage = (event: MessageEvent<DeliveryIntent>) => {
  void (async () => {
    const files: Record<string, Uint8Array> = {};
    for (const file of event.data.files) {
      if (await hashBytes(file.bytes) !== file.hash) throw new Error('output-changed');
      files[file.filename] = file.bytes;
    }
    const zip = zipSync(files, { level: 0 });
    self.postMessage({ id: event.data.id, zip }, { transfer: [zip.buffer] });
  })().catch(() => { self.postMessage({ id: event.data.id, failed: true }); });
};
