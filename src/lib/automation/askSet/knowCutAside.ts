/** `knowCut` in workers of their own, several at once: the window waits for none of them, and the memory of each goes with it. */
import type { ObjectSegmentationConnection } from '@/lib/segmentation/objectSegmentationPort';

import type { FromKnowWorker, SamCall, ToKnowWorker } from './knowCutCalls';
import type { KeptCut } from './keptCuts';
import type { CutHands } from './productCut';
import type { SetHands } from './setPorts';
import { places } from './sideBySide';

interface Finder extends ObjectSegmentationConnection { readonly worked: () => void }
export type KnowWorker = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;
const start = (): KnowWorker => new Worker(new URL('./knowCut.worker.ts', import.meta.url), { type: 'module' });

export interface KnowAsideHands { readonly most: number; readonly connect: (onFailure: () => void) => Finder; readonly sam: CutHands['sam'] }
export function knowCutAside({ connect, most, sam }: KnowAsideHands, open: () => KnowWorker = start): NonNullable<SetHands['know']> {
  const inTurn = places(most);
  return (ask, load, signal) => inTurn(async () => {
    signal.throwIfAborted();
    const photo = await load();
    signal.throwIfAborted();
    const worker = open();
    let stop = (): void => undefined, finder: Finder | null = null;
    try {
      return await new Promise<KeptCut>((resolve, reject) => {
        const say = (said: ToKnowWorker, given: Transferable[] = []): void => { worker.postMessage(said, given); }, failed = (): void => { reject(new Error('Cutting it out broke off.')); };
        stop = () => { reject(signal.reason as Error); };
        signal.addEventListener('abort', stop, { once: true });
        worker.onerror = (event) => { event.preventDefault(); failed(); };
        worker.onmessage = ({ data }: MessageEvent<FromKnowWorker>) => {
          if ('kept' in data) { finder?.worked(); resolve(data.kept); }
          else if ('why' in data) reject(new Error(data.why));
          else {
            const { call, given, what } = data, hand = sam![what as SamCall] as (...all: unknown[]) => Promise<unknown>;
            hand(...given, signal).then((value) => { if (!signal.aborted) say({ answers: call, value }); }, (error: unknown) => { if (!signal.aborted) say({ answers: call, why: error instanceof Error ? error.message : String(error) }); });
          }
        };
        finder = connect(failed);
        say({ start: { ask, photo, finder: finder.port, hasSam: Boolean(sam) } }, [finder.port, photo.data.buffer]);
      });
    } finally { signal.removeEventListener('abort', stop); worker.terminate(); (finder as Finder | null)?.disconnect(); }
  });
}
