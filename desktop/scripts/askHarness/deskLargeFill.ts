/** The app's large fill model for a process without a page. It is kept as the app keeps it, half its size, in the folder of the models that the command line fetches; `npm run desk:models` brings it there. */
import { statSync } from 'node:fs';
import { join } from 'node:path';

import { lamaLayout } from '@/lib/fill/bigLamaWeights';
import { LARGE_FILL_KEPT_SHA256 } from '@/lib/segmentation/largeFillModel';

import { localModelCacheDirectory } from '../../../scripts/marketplaceBatch/liteRtNode';
import type { DrawView } from './fillHere';
import type { FileAt } from './graphicsAsked';
import { graphicsRun } from './graphicsModels';

export const largeFillAt = (): FileAt => ({ path: join(localModelCacheDirectory(), `big-lama-${LARGE_FILL_KEPT_SHA256.slice(0, 12)}.bin`), byteLength: lamaLayout().byteLength, sha256: LARGE_FILL_KEPT_SHA256 });

export interface DeskLargeFill {
  /** Asked before each call: it may be brought in the middle of a wish. */
  readonly isHere: () => boolean;
  /** False where nothing can bring it, so that nobody is told how. In the Mac app the desk opens no page for the graphics chip (buildDeskHost.mjs answers for this file). */
  readonly canBring?: boolean;
  /** Throws where it does not run. */
  readonly draw: (view: Parameters<DrawView>[0], signal: AbortSignal) => ReturnType<DrawView>;
}
const { run } = graphicsRun(() => ({ is: 'fill', files: [largeFillAt()] }));
export const largeFillHere: DeskLargeFill = {
  isHere: () => { const { byteLength, path } = largeFillAt(); try { return statSync(path).size === byteLength; } catch { return false; } },
  draw: async (view, signal) => {
    const { buffer, byteLength, byteOffset } = await run(new Uint8Array(view.buffer, view.byteOffset, view.byteLength), signal);
    return new Uint8ClampedArray(buffer, byteOffset, byteLength);
  },
};
