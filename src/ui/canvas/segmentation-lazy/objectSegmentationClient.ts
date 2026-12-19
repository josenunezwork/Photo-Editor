import workerUrl from './objectSegmentation.worker?worker&url';
import { createLiteRtWorker } from './createLiteRtWorker';
import { isModelStartFailure } from '@/lib/segmentation/modelStart';
import { isObjectModelDownloadMessage, reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { ObjectSegmentationPort, type ObjectSegmentationConnection, type ObjectSegmentationControl } from '@/lib/segmentation/objectSegmentationPort';
import type { ObjectSegmentationWarm } from './objectSegmentationRuntime';

let worker: Worker | null = null;
let nextConnection = 0;
const failures = new Map<number, (error: Error) => void>();

/**
 * `onFailure` hears why the worker ended: a model-start failure (modelStart.ts) when it could not start, so a caller can
 * say that the model needs a connection once. The next connection starts a new worker.
 */
export function connectObjectSegmentation(onFailure: (error: Error) => void): ObjectSegmentationConnection {
  if (!worker) {
    const started = createLiteRtWorker(workerUrl, { threads: true });
    const failed = (event?: Pick<ErrorEvent, 'message'> | Event) => {
      if (worker !== started) return;
      worker = null;
      started.terminate();
      const reason = event && 'message' in event ? event.message : undefined;
      const message = isModelStartFailure(reason) ? reason! : 'Local object segmentation is unavailable.';
      for (const fail of failures.values()) fail(new Error(message));
      failures.clear();
    };
    started.onerror = (event: ErrorEvent) => { reportObjectModelDownload(null, 'failed'); failed(event); };
    started.onmessageerror = (event: MessageEvent) => { reportObjectModelDownload(null, 'failed'); failed(event); };
    started.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (worker === started && isObjectModelDownloadMessage(data)) reportObjectModelDownload(data.progress, data.outcome);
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

/**
 * Starts the object model's load in the page's worker now, downloading it if this browser does not hold it: the load
 * the first request would otherwise start (same file, checks, cache and progress line). For a screen that is about to
 * make that request on its own. The returned stop cancels the download only while no request has joined it.
 */
export function fetchPageObjectModelEarly(): () => void {
  pageObjectSegmentation();
  const started = worker;
  started?.postMessage({ kind: 'warm', download: true } satisfies ObjectSegmentationWarm);
  return () => { if (worker === started) started?.postMessage({ kind: 'warm-stop' } satisfies ObjectSegmentationWarm); };
}
