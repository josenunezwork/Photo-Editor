/** The window's side of `panorama.worker.ts`: one worker for one set of photos. To cancel is to stop the worker. */

import PanoramaWorker from './panorama.worker?worker';
import type {
  ManualShotPlacement, PanoramaFound, PanoramaLimits, PanoramaOutputSizeInfo, PanoramaPhotoInput, PanoramaTile, PanoramaView, PanoramaWorkerReply, PanoramaWorkerRequest,
} from './panoramaProtocol';

export interface PanoramaProgress {
  readonly fraction: number;
  readonly step: string;
}

export interface PanoramaPicture {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly sizeInfo: PanoramaOutputSizeInfo;
}

type Question = PanoramaWorkerRequest extends infer Request ? Request extends PanoramaWorkerRequest ? Omit<Request, 'requestId'> : never : never;

interface Asked {
  readonly receive: (reply: PanoramaWorkerReply) => void;
  readonly fail: (error: Error) => void;
}

export class PanoramaWorkerClient {
  private worker: Worker | null = null;
  private lastId = 0;
  private readonly asked = new Map<number, Asked>();

  private start(): Worker {
    const worker = new PanoramaWorker();
    const failed = () => this.stop(new Error('Something went wrong. Try again.'));
    worker.onmessage = ({ data }: MessageEvent<PanoramaWorkerReply>) => this.asked.get(data.requestId)?.receive(data);
    worker.onerror = failed;
    worker.onmessageerror = failed;
    return worker;
  }

  private stop(reason: Error): void {
    this.worker?.terminate();
    this.worker = null;
    for (const { fail } of [...this.asked.values()]) fail(reason);
  }

  private ask<Kind extends PanoramaWorkerReply['kind']>(
    question: Question,
    answer: Kind,
    { signal, meanwhile, transfer = [] }: {
      readonly signal?: AbortSignal;
      readonly meanwhile?: (reply: PanoramaWorkerReply) => void;
      readonly transfer?: Transferable[];
    } = {},
  ): Promise<Extract<PanoramaWorkerReply, { kind: Kind }>> {
    if (signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    this.worker ??= this.start();
    const requestId = this.lastId += 1;
    return new Promise((resolve, reject) => {
      const cancel = () => this.dispose();
      const end = () => { this.asked.delete(requestId); signal?.removeEventListener('abort', cancel); };
      const fail = (error: Error) => { end(); reject(error); };
      this.asked.set(requestId, {
        fail,
        receive: (reply) => {
          if (reply.kind === 'error') fail(new Error(reply.message));
          else if (reply.kind === answer) { end(); resolve(reply as Extract<PanoramaWorkerReply, { kind: Kind }>); }
          else meanwhile?.(reply);
        },
      });
      signal?.addEventListener('abort', cancel, { once: true });
      this.worker!.postMessage({ ...question, requestId }, transfer);
    });
  }

  /** Finds how the photos lie beside each other. The two calls below work on what this one found. */
  async analyze(
    inputs: readonly PanoramaPhotoInput[], limits: PanoramaLimits, signal: AbortSignal, onProgress: (progress: PanoramaProgress) => void,
  ): Promise<PanoramaFound> {
    return this.ask({ kind: 'analyze', inputs, limits }, 'analyzed', {
      signal,
      meanwhile: (reply) => { if (reply.kind === 'progress') onProgress(reply); },
      transfer: inputs.flatMap(({ exifHeader }) => exifHeader ? [exifHeader] : []),
    });
  }

  async preview(view: PanoramaView, sharp: boolean, signal?: AbortSignal): Promise<PanoramaPicture> {
    const reply = await this.ask({ kind: 'preview', view, sharp }, 'previewed', { signal });
    return { width: reply.width, height: reply.height, rgba: new Uint8Array(reply.rgba), sizeInfo: reply.sizeInfo };
  }

  async placeManual(placement: ManualShotPlacement | null, signal?: AbortSignal): Promise<PanoramaFound> {
    return this.ask({ kind: 'place-manual', placement }, 'analyzed', { signal });
  }

  /** Every pixel the photos hold, tile by tile, so that the whole picture is never in memory. What `onTile` throws ends it. */
  async build(
    view: PanoramaView,
    onTile: (tile: PanoramaTile, rgba: Uint8Array) => void | Promise<void>,
    signal: AbortSignal,
  ): Promise<void> {
    const refused: unknown[] = [];
    let chain: Promise<void> = Promise.resolve();
    await this.ask({ kind: 'build', view }, 'built', {
      signal,
      meanwhile: (reply) => {
        if (reply.kind !== 'tile') return;
        const rgba = new Uint8Array(reply.rgba);
        chain = chain.then(async () => {
          if (signal.aborted || refused.length > 0) return;
          try {
            await onTile(reply, rgba);
          } catch (error) {
            refused.push(error);
          }
        }).finally(() => {
          if (signal.aborted) return;
          this.worker?.postMessage({ kind: 'tile-done', requestId: reply.requestId, proceed: refused.length === 0 } satisfies PanoramaWorkerRequest);
        });
      },
    });
    await chain;
    if (refused.length > 0) throw refused[0];
  }

  /** False once the worker has failed: then the photos have to be joined again. */
  get isAlive(): boolean {
    return this.worker !== null;
  }

  dispose(): void {
    this.stop(new DOMException('Cancelled', 'AbortError'));
  }
}
