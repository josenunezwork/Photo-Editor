import { writePsdUint8Array } from 'ag-psd';
import { errorMessage } from '@/lib/platform/errors';
import type { PhotoshopWriteReply, PhotoshopWriteRequest } from './photoshopWriteApart';

const answer = (reply: PhotoshopWriteReply, transfer: ArrayBuffer[] = []) => self.postMessage(reply, { transfer });

self.onmessage = (event: MessageEvent<PhotoshopWriteRequest>) => {
  try {
    const data = writePsdUint8Array(event.data.psd, event.data.options);
    answer({ data }, [data.buffer as ArrayBuffer]);
  } catch (error) {
    answer({ error: errorMessage(error, String(error)) });
  }
};
answer({ ready: true });
