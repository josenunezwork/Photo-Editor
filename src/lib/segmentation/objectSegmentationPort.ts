import { preprocessForSalientObject, type SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';

type Frame = Parameters<LocalObjectModelPorts['segmentPeople']>[0];
type ModelWork =
  | { readonly kind: 'object'; readonly input: Float32Array }
  | { readonly kind: 'people'; readonly frame: Frame };

export type ObjectSegmentationRequest = ModelWork & { readonly id: number };
type ModelValue = SalientObjectProbability | Uint8Array | null;
export type ObjectSegmentationReply =
  | { readonly id: number; readonly value: ModelValue }
  | { readonly id: number; readonly error: string };

export type ObjectSegmentationControl =
  | { readonly kind: 'attach'; readonly id: number; readonly port: MessagePort; readonly wasmUrl: string }
  | { readonly kind: 'detach'; readonly id: number };

export interface ObjectSegmentationConnection {
  readonly port: MessagePort;
  disconnect(): void;
}

export type OpenObjectSegmentation = (onFailure: () => void, signal: AbortSignal) => Promise<ObjectSegmentationConnection>;

/** Direct transfers keep full resolution sources in the owner that needs them for the method. */
export class ObjectSegmentationPort {
  private nextRequest = 0;
  private readonly pending = new Map<number, (reply: ObjectSegmentationReply) => void>();
  private closed = false;
  constructor(private readonly port: MessagePort) {
    port.onmessage = ({ data }: MessageEvent<ObjectSegmentationReply>) => this.pending.get(data.id)?.(data);
    port.onmessageerror = () => this.close();
  }

  private request(work: ModelWork, transfer: Transferable[], signal?: AbortSignal): Promise<ModelValue> {
    signal?.throwIfAborted();
    if (this.closed) return Promise.reject(new Error('Local object segmentation is unavailable.'));
    const id = ++this.nextRequest;
    return new Promise((resolve, reject) => {
      const finish = () => {
        this.pending.delete(id);
        signal?.removeEventListener('abort', abort);
      };
      const abort = () => { finish(); reject(signal?.reason); };
      this.pending.set(id, reply => {
        finish();
        if ('error' in reply) reject(new Error(reply.error));
        else resolve(reply.value);
      });
      signal?.addEventListener('abort', abort, { once: true });
      try { this.port.postMessage({ ...work, id } satisfies ObjectSegmentationRequest, transfer); }
      catch (error) { finish(); reject(error); }
    });
  }

  model(signal?: AbortSignal): LocalObjectModelPorts {
    return {
      segmentObject: async source => {
        signal?.throwIfAborted();
        const input = preprocessForSalientObject(source.rgba, source.width, source.height);
        const result = await this.request({ kind: 'object', input }, [input.buffer], signal);
        if (!result || !('alpha' in result)) throw new Error('Local object segmentation returned an invalid response.');
        return result;
      },
      segmentPeople: async working => {
        const rgba = working.rgba.slice();
        const result = await this.request({ kind: 'people', frame: { ...working, rgba } }, [rgba.buffer], signal);
        if (result !== null && !(result instanceof Uint8Array)) throw new Error('Local person segmentation returned an invalid response.');
        return result;
      },
    };
  }

  close(): void {
    this.closed = true;
    this.port.close();
    for (const [id, settle] of this.pending) settle({ id, error: 'Local object segmentation is unavailable.' });
  }
}
