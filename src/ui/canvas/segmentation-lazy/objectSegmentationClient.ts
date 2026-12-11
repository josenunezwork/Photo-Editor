import workerUrl from './objectSegmentation.worker?worker&url';
import { createLiteRtWorker } from './createLiteRtWorker';
import { isObjectModelDownloadMessage, reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { ObjectSegmentationPort, type ObjectSegmentationConnection, type ObjectSegmentationControl } from '@/lib/segmentation/objectSegmentationPort';
import type { ObjectSegmentationWarm } from './objectSegmentationRuntime';

let worker: Worker | null = null;
let nextConnection = 0;
const failures = new Map<number, () => void>();

export function connectObjectSegmentation(onFailure: () => void): ObjectSegmentationConnection {
  if (!worker) {
    const started = createLiteRtWorker(workerUrl);
    const failed = () => {
      if (worker !== started) return;
      worker = null;
      started.terminate();
      for (const fail of failures.values()) fail();
      failures.clear();
    };
    started.onerror = () => { reportObjectModelDownload(null); failed(); };
    started.onmessageerror = failed;
    started.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (worker === started && isObjectModelDownloadMessage(data)) reportObjectModelDownload(data.progress);
    };
    worker = started;
  }
  const started = worker;
  const id = ++nextConnection;
  const channel = new MessageChannel();
  const wasmUrl = new URL('litert-wasm/', document.baseURI).href;
  failures.set(id, onFailure);
  try {
    started.postMessage({ kind: 'attach', id, port: channel.port1, wasmUrl } satisfies ObjectSegmentationControl, [channel.port1]);
  } catch (error) {
    failures.delete(id);
    channel.port1.close();
    channel.port2.close();
    throw error;
  }
  return {
    port: channel.port2,
    disconnect() {
      channel.port2.close();
      if (!failures.delete(id) || worker !== started) return;
      started.postMessage({ kind: 'detach', id } satisfies ObjectSegmentationControl);
    },
  };
}

let pagePort: ObjectSegmentationPort | null = null;

export function pageObjectSegmentation(): ObjectSegmentationPort {
  if (pagePort) return pagePort;
  const connection = connectObjectSegmentation(() => {
    pagePort?.close();
    pagePort = null;
  });
  return pagePort = new ObjectSegmentationPort(connection.port);
}

/**
 * Loads and compiles the object model in the page's worker ahead of its first request, when this browser already holds
 * the model. Requests through `pageObjectSegmentation` then reuse that session; nothing is downloaded and no answer
 * changes.
 */
export function warmPageObjectSegmentation(): void {
  pageObjectSegmentation();
  worker?.postMessage({ kind: 'warm' } satisfies ObjectSegmentationWarm);
}
