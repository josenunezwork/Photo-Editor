import type { CloserLook } from '@/lib/automation/project/jobs/shownOutlinePlaces';
import type { ThingsLeftOut } from '@/lib/automation/generalImage/thingsLeftOut';
import type { FindObject, ShownBox, ShownPhoto } from '@/lib/automation/generalImage/shownOutline';

/** The look's background, null where it keeps the photo's own. */
export type LookBackground = readonly [number, number, number] | null;
type Found = Awaited<ReturnType<FindObject>> | null;
/** `leftOut`: the things drawn as left out when the person clicked; one of them is added as it was drawn. */
interface TouchGesture { readonly kind: 'touch'; readonly x: number; readonly y: number; readonly mask: Uint8Array; readonly box: ShownBox | null; readonly leftOut: Uint8Array | null }
export type ShowProductTask =
  | { readonly kind: 'photo'; readonly photo: ShownPhoto }
  | { readonly kind: 'found'; readonly id: number; readonly answer: Found }
  | { readonly kind: 'closer'; readonly full: ShownPhoto; readonly copy: ShownPhoto; readonly background: LookBackground }
  | { readonly kind: 'look'; readonly mask: Uint8Array }
  | { readonly kind: 'picture'; readonly mask: Uint8Array; readonly places: readonly ShownBox[] }
  | ({ readonly id: number; readonly finder: boolean } & (
    | { readonly kind: 'whole' }
    | { readonly kind: 'box'; readonly box: ShownBox }
    | TouchGesture));
export type ShowProductReply =
  | { readonly kind: 'photo'; readonly photo: ShownPhoto; readonly full: ShownPhoto }
  | { readonly kind: 'looked'; readonly look: CloserLook | null }
  | { readonly kind: 'pictured'; readonly picture: CutoutPicture | null }
  | { readonly kind: 'find'; readonly id: number; readonly piece: ShownPhoto }
  | { readonly kind: 'outline'; readonly id: number; readonly mask: Uint8Array | null }
  | { readonly kind: 'left-out'; readonly id: number; readonly things: ThingsLeftOut | null };
/** What an outline holds, small, on the look's background; the places are shares of that picture's sides. */
export interface CutoutPicture { readonly blob: Blob; readonly places: readonly ShownBox[] }
/** What the person did. */
export type ShowProductGesture = { readonly kind: 'box'; readonly box: ShownBox }
  | TouchGesture;

export interface ShowProductSession {
  /** The copy the outlines are drawn on. */
  readonly photo: ShownPhoto;
  /** The outline after a gesture, null where nothing was found. A later gesture takes an earlier one's place, which then never answers. */
  ask(gesture: ShowProductGesture, finder: boolean): Promise<Uint8Array | null>;
  /** The outline to begin with, found once. */
  whole(): Promise<Uint8Array | null>;
  /** What else stands in the person's box, known a moment after the outline. Null where there is nothing, or a later gesture came first. */
  leftOut(mask: Uint8Array): Promise<ThingsLeftOut | null>;
  /** The last check of this outline at full size, in a worker of its own so that clicks never wait for it. Null where a later one took its place. */
  look(mask: Uint8Array): Promise<CloserLook | null>;
  /** A small picture of what the outline holds. One at a time. */
  picture(mask: Uint8Array, places: readonly ShownBox[]): Promise<CutoutPicture | null>;
}

function openCloserLook(full: ShownPhoto, copy: ShownPhoto, background: LookBackground, signal: AbortSignal): Pick<ShowProductSession, 'look' | 'picture'> {
  type Asked = { readonly mask: Uint8Array; readonly settle: (look: CloserLook | null) => void };
  const worker = newWorker(), seen = new WeakMap<Uint8Array, Promise<CloserLook | null>>();
  let running = null as Asked | null, waiting = null as Asked | null, pictured = null as ((picture: CutoutPicture | null) => void) | null;
  signal.addEventListener('abort', () => worker.terminate(), { once: true });
  worker.postMessage({ kind: 'closer', full, copy, background } satisfies ShowProductTask, [full.rgba.buffer as ArrayBuffer]);
  const start = () => {
    if (running || !waiting) return;
    running = waiting; waiting = null;
    worker.postMessage({ kind: 'look', mask: running.mask } satisfies ShowProductTask);
  };
  const done = (look: CloserLook | null) => { running?.settle(look); running = null; start(); };
  worker.onmessage = ({ data }: MessageEvent<ShowProductReply>) => { if (data.kind === 'looked') done(data.look); else if (data.kind === 'pictured') pictured?.(data.picture); };
  worker.onerror = event => { event.preventDefault(); pictured?.(null); done(null); };
  const picture: ShowProductSession['picture'] = (mask, places) => new Promise(settle => { pictured = settle; worker.postMessage({ kind: 'picture', mask, places } satisfies ShowProductTask); });
  return { picture, look: mask => {
    if (waiting && waiting.mask !== mask) { seen.delete(waiting.mask); waiting.settle(null); waiting = null; }
    const known = seen.get(mask);
    if (known) return known;
    let settle: Asked['settle'] = () => undefined;
    const answer = new Promise<CloserLook | null>(resolve => { settle = resolve; });
    seen.set(mask, answer);
    waiting = { mask, settle };
    start();
    return answer;
  } };
}

const newWorker = () => new Worker(new URL('./showProduct.worker.ts', import.meta.url), { type: 'module' });

/** Opens one photo in workers of its own: a 24 MP photo is made small there, and outlines are found there. `signal` ends them. */
export function openShowProduct(source: ShownPhoto, background: LookBackground, signal: AbortSignal): Promise<ShowProductSession> {
  signal.throwIfAborted();
  const worker = newWorker();
  const send = (task: ShowProductTask, transfer: Transferable[] = []) => worker.postMessage(task, transfer);
  let latest = 0, answer = null as ((mask: Uint8Array | null) => void) | null, begun = null as Promise<Uint8Array | null> | null;
  const beside = new WeakMap<Uint8Array, Promise<ThingsLeftOut | null>>();
  let tellBeside: (things: ThingsLeftOut | null) => void = () => undefined;
  const ask = (gesture: ShowProductGesture | { readonly kind: 'whole' }, finder: boolean): Promise<Uint8Array | null> => {
    tellBeside(null);
    send({ ...gesture, id: latest += 1, finder });
    return new Promise(settle => { answer = settle; });
  };
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => { worker.terminate(); reject(signal.reason as Error); }, { once: true });
    worker.onerror = event => { event.preventDefault(); worker.terminate(); reject(new Error('The photo could not be opened.')); answer?.(null); };
    worker.onmessage = async ({ data }: MessageEvent<ShowProductReply>) => {
      if (data.kind === 'photo') {
        resolve({ photo: data.photo, ask, leftOut: async mask => await beside.get(mask) ?? null, whole: () => begun ??= ask({ kind: 'whole' }, true), ...openCloserLook(data.full, data.photo, background, signal) });
      } else if (data.kind === 'find') {
        const found: Found = await import('@/ui/canvas/segmentation-lazy/localObjectEvidence')
          .then(({ browserLocalObjectModel }) => browserLocalObjectModel(signal).segmentObject(data.piece))
          .then(({ alpha }) => ({ alpha, width: Math.sqrt(alpha.length), height: Math.sqrt(alpha.length) }), () => null);
        if (!signal.aborted) send({ kind: 'found', id: data.id, answer: found });
      } else if (data.kind === 'outline' && data.id === latest) {
        if (data.mask) beside.set(data.mask, new Promise(settle => { tellBeside = settle; }));
        answer?.(data.mask);
      } else if (data.kind === 'left-out' && data.id === latest) tellBeside(data.things);
    };
    send({ kind: 'photo', photo: { width: source.width, height: source.height, rgba: source.rgba } }, [source.rgba.buffer as ArrayBuffer]);
  });
}
