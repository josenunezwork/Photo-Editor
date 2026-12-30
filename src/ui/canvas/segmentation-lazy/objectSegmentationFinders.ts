/**
 * Several cut-out models side by side, for work over many photos: the page's own and more workers like it. A model gives
 * the same mask whichever of them runs it. The further ones never download anything: they hold no yes of the person.
 */
import type { ObjectSegmentationConnection, ObjectSegmentationControl } from '@/lib/segmentation/objectSegmentationPort';

import { createLiteRtWorker } from './createLiteRtWorker';
import workerUrl from './objectSegmentation.worker?worker&url';
import { connectObjectSegmentation } from './objectSegmentationClient';

interface Finder { readonly connect: (onFailure: () => void) => ObjectSegmentationConnection; readonly close: () => void; users: number; isBroken: boolean }
export interface FinderConnection extends ObjectSegmentationConnection { /** It gave an answer: the model is on this device. */ readonly worked: () => void }
export interface ObjectFinders { /** The one with the least to do; its port may be handed to a worker. */ readonly connect: (onFailure: () => void) => FinderConnection; readonly close: () => void }

function furtherFinder(): Finder {
  const worker = createLiteRtWorker(workerUrl, { threads: true }), failures = new Map<number, () => void>();
  let last = 0;
  const finder: Finder = {
    users: 0, isBroken: false,
    connect(onFailure) {
      const { port1, port2 } = new MessageChannel(), id = last += 1;
      failures.set(id, onFailure);
      worker.postMessage({ kind: 'attach', id, port: port1, wasmUrl: new URL('litert-wasm/', document.baseURI).href } satisfies ObjectSegmentationControl, [port1]);
      return { port: port2, disconnect: () => { port2.close(); if (failures.delete(id)) worker.postMessage({ kind: 'detach', id } satisfies ObjectSegmentationControl); } };
    },
    close: () => { failures.clear(); worker.terminate(); },
  };
  const broken = (): void => { finder.isBroken = true; const all = [...failures.values()]; failures.clear(); worker.terminate(); for (const fail of all) fail(); };
  worker.onerror = broken;
  worker.onmessageerror = broken;
  return finder;
}

/** Up to `most` of them; a further one starts only when all before it are busy and the model is known to be here, and one that breaks is not used again. */
export function objectFinders(most: number): ObjectFinders {
  const all: Finder[] = [{ connect: connectObjectSegmentation, close: () => undefined, users: 0, isBroken: false }];
  let isHere = false;
  return {
    connect(onFailure) {
      const [own, ...more] = all, live = [own!, ...more.filter(({ isBroken }) => !isBroken)];
      let finder = live.reduce((least, one) => (one.users < least.users ? one : least));
      if (isHere && finder.users > 0 && all.length < most) { finder = furtherFinder(); all.push(finder); }
      const used = finder, { disconnect, port } = used.connect(onFailure);
      let isOpen = true;
      used.users += 1;
      return { port, worked: () => { isHere = true; }, disconnect: () => { if (!isOpen) return; isOpen = false; used.users -= 1; disconnect(); } };
    },
    close: () => { for (const one of all) one.close(); },
  };
}
