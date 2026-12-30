/** The page's cut-out model for work over many photos, which wants it in bursts and sends or asks in between. */
import type { ObjectSegmentationConnection } from '@/lib/segmentation/objectSegmentationPort';

import { connectObjectSegmentation, retireIdleWorker } from './objectSegmentationClient';

/** The model holds more memory than all else of the page. When nobody has asked for so long it is given back, and loads again in about a second. */
const REST_MS = 4000;

export interface RestingFinder { /** Its port may be handed to a worker. */ readonly connect: (onFailure: () => void) => ObjectSegmentationConnection; readonly close: () => void }
export function restingFinder(): RestingFinder {
  let users = 0, rest: ReturnType<typeof setTimeout> | undefined;
  return {
    connect(onFailure) {
      clearTimeout(rest);
      const { disconnect, port } = connectObjectSegmentation(onFailure);
      let isOpen = true;
      users += 1;
      return { port, disconnect: () => { if (!isOpen) return; isOpen = false; users -= 1; disconnect(); if (!users) rest = setTimeout(retireIdleWorker, REST_MS); } };
    },
    close: () => { clearTimeout(rest); retireIdleWorker(); },
  };
}
