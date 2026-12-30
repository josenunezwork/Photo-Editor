import { preprocessForSalientObject, type SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';

type Frame = Parameters<LocalObjectModelPorts['segmentPeople']>[0];
type ModelWork =
  /** `storedOnly`: answered by the model stored on this device or not at all, whatever the person has allowed. */
  | { readonly kind: 'object'; readonly input: Float32Array; readonly storedOnly?: boolean }
  | { readonly kind: 'people' | 'body-share'; readonly frame: Frame };

export type ObjectSegmentationRequest = ModelWork & { readonly id: number };
type ModelValue = SalientObjectProbability | Uint8Array | number | null;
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

  /** `input` as `preprocessForSalientObject` makes it; it goes over and is gone here. */
  async segmentPrepared(input: Float32Array, signal?: AbortSignal, storedOnly = false): Promise<SalientObjectProbability> {
    const result = await this.request({ kind: 'object', input, ...(storedOnly ? { storedOnly } : {}) }, [input.buffer], signal);
    if (!result || typeof result !== 'object' || !('alpha' in result)) throw new Error('Local object segmentation returned an invalid response.');
    return result;
  }

  model(signal?: AbortSignal, storedOnly = false): LocalObjectModelPorts {
    const askAboutPeople = (kind: 'people' | 'body-share', working: Frame) => {
      const rgba = working.rgba.slice();
      return this.request({ kind, frame: { ...working, rgba } }, [rgba.buffer], signal);
    };
    return {
      segmentObject: async source => {
        signal?.throwIfAborted();
        return this.segmentPrepared(preprocessForSalientObject(source.rgba, source.width, source.height), signal, storedOnly);
      },
      segmentPeople: async working => {
        const result = await askAboutPeople('people', working);
        if (result !== null && !(result instanceof Uint8Array)) throw new Error('Local person segmentation returned an invalid response.');
        return result;
      },
      readBodyShare: async working => {
        const result = await askAboutPeople('body-share', working);
        if (typeof result !== 'number') throw new Error('Local person segmentation returned an invalid response.');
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
