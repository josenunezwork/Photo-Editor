import type { SharpGridThumbnailResult } from './projectGridThumbnails';

export type ProjectThumbnailRequest = {
  readonly edge: number;
  readonly source: { readonly kind: 'snapshot'; readonly tileDocumentId: string }
    | { readonly kind: 'file'; readonly file: File; readonly width: number; readonly height: number };
};

interface IdleWorker {
  readonly worker: Worker;
  readonly timer: ReturnType<typeof setTimeout>;
}
const idleWorkers: IdleWorker[] = [];

function retireWorker(worker: Worker): void {
  worker.onmessage = null;
  worker.onerror = null;
  worker.onmessageerror = null;
  const entry: IdleWorker = {
    worker,
    timer: setTimeout(() => {
      const index = idleWorkers.indexOf(entry);
      if (index !== -1) idleWorkers.splice(index, 1);
      worker.terminate();
    }, 750),
  };
  idleWorkers.push(entry);
}

/** Reuse warm decoders during a scroll; retire their heaps when idle. The render queue bounds active workers. */
export async function renderProjectThumbnailInWorker(request: ProjectThumbnailRequest): Promise<SharpGridThumbnailResult | null> {
  let worker: Worker | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let reusable = false;
  try {
    const idle = idleWorkers.pop();
    if (idle) clearTimeout(idle.timer);
    worker = idle?.worker ?? new Worker(new URL('./projectThumbnail.worker.ts', import.meta.url), { type: 'module' });
    const running = worker;
    return await new Promise<SharpGridThumbnailResult | null>(resolve => {
      timeout = setTimeout(() => resolve(null), 30_000);
      running.onmessage = (event: MessageEvent<SharpGridThumbnailResult | null>) => { reusable = true; resolve(event.data); };
      running.onerror = event => { event.preventDefault(); resolve(null); };
      running.onmessageerror = () => resolve(null);
      running.postMessage(request);
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    if (worker) {
      if (reusable) retireWorker(worker);
      else worker.terminate();
    }
  }
}
