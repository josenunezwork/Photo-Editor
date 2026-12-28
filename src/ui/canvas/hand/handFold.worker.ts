import { findFold } from '@/tools/paint/healShade';
import type { FoundFold } from '@/tools/paint/healAlong';
import type { HandFoldAsk } from './handWorkerProtocol';

/** Finds the paper fold along a stroke that heals a line, with the shade beside it. Loaded with the first such stroke. */
const scope = self as unknown as { onmessage: ((event: MessageEvent<HandFoldAsk>) => void) | null; postMessage: (fold: FoundFold | null, transfer: Transferable[]) => void };

scope.onmessage = ({ data: { photo, way, radius } }) => {
  const fold = findFold(photo, way, radius);
  scope.postMessage(fold, [fold?.evened?.data.buffer, fold?.line?.cover.buffer].filter((buffer, i, all) => buffer !== undefined && all.indexOf(buffer) === i) as ArrayBuffer[]);
};
