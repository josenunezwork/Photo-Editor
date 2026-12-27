import type { FindObject, ShownBox, ShownPhoto } from '@/lib/automation/generalImage/shownOutline';

type Found = Awaited<ReturnType<FindObject>> | null;
export type ShowProductTask =
  | { readonly kind: 'photo'; readonly photo: ShownPhoto }
  | { readonly kind: 'found'; readonly id: number; readonly answer: Found }
  | ({ readonly id: number; readonly finder: boolean } & (
    | { readonly kind: 'whole' }
    | { readonly kind: 'box'; readonly box: ShownBox }
    | { readonly kind: 'touch'; readonly x: number; readonly y: number; readonly mask: Uint8Array; readonly box: ShownBox | null }));
export type ShowProductReply =
  | { readonly kind: 'photo'; readonly photo: ShownPhoto }
  | { readonly kind: 'find'; readonly id: number; readonly piece: ShownPhoto }
  | { readonly kind: 'outline'; readonly id: number; readonly mask: Uint8Array | null };
/** What the person did, or `whole`: the outline to begin with. */
export type ShowProductGesture = { readonly kind: 'whole' } | { readonly kind: 'box'; readonly box: ShownBox }
  | { readonly kind: 'touch'; readonly x: number; readonly y: number; readonly mask: Uint8Array; readonly box: ShownBox | null };

export interface ShowProductSession {
  /** The copy the outlines are drawn on. */
  readonly photo: ShownPhoto;
  /** The outline after a gesture, null where nothing was found. A later gesture takes an earlier one's place, which then never answers. */
  ask(gesture: ShowProductGesture, finder: boolean): Promise<Uint8Array | null>;
  close(): void;
}

/** Opens one photo in a worker of its own: a 24 MP photo is made small there, and outlines are found there. */
export function openShowProduct(source: ShownPhoto, signal: AbortSignal): Promise<ShowProductSession> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./showProduct.worker.ts', import.meta.url), { type: 'module' });
  const send = (task: ShowProductTask, transfer: Transferable[] = []) => worker.postMessage(task, transfer);
  let latest = 0, answer = null as ((mask: Uint8Array | null) => void) | null;
  return new Promise((resolve, reject) => {
    const close = () => worker.terminate();
    signal.addEventListener('abort', () => { close(); reject(signal.reason as Error); }, { once: true });
    worker.onerror = event => { event.preventDefault(); close(); reject(new Error('The photo could not be opened.')); answer?.(null); };
    worker.onmessage = async ({ data }: MessageEvent<ShowProductReply>) => {
      if (data.kind === 'photo') {
        resolve({ photo: data.photo, close, ask(gesture, finder) {
          const id = latest += 1;
          send({ ...gesture, id, finder });
          return new Promise(settle => { answer = settle; });
        } });
      } else if (data.kind === 'find') {
        const found: Found = await import('@/ui/canvas/segmentation-lazy/localObjectEvidence')
          .then(({ browserLocalObjectModel }) => browserLocalObjectModel(signal).segmentObject(data.piece))
          .then(({ alpha }) => ({ alpha, width: Math.sqrt(alpha.length), height: Math.sqrt(alpha.length) }), () => null);
        if (!signal.aborted) send({ kind: 'found', id: data.id, answer: found });
      } else if (data.id === latest) answer?.(data.mask);
    };
    send({ kind: 'photo', photo: { width: source.width, height: source.height, rgba: source.rgba } }, [source.rgba.buffer as ArrayBuffer]);
  });
}
