/** Brings the app's larger fill to this Mac for the Python desk, after a yes: fetched once, by the app's own code and from the address it uses, or from a file of it that is here already. */
import { readFileSync } from 'node:fs';

import { LARGE_FILL_FILE } from '@/lib/segmentation/largeFillModel';
import { loadModelFiles } from '@/ui/canvas/segmentation-lazy/promptSegmentationRuntime';

import { isLargeFillSound, keepLargeFill, largeFillAt } from './deskLargeFill';

const MB = (bytes: number): string => `${Math.round(bytes / 1_000_000).toString()} MB`;

export interface Bringing {
  /** Where a file of it lies; null: it is fetched. */
  readonly from: string | null;
  /** The person's yes. It is asked for where something has to be fetched, and nothing is fetched without it. */
  readonly isAgreed: (question: string) => Promise<boolean>;
  readonly say: (line: string) => void;
  readonly fetch?: typeof fetch;
}
/** True when it is here at the end. */
export async function bringLargeFill({ fetch, from, isAgreed, say }: Bringing): Promise<boolean> {
  const { byteLength, path } = largeFillAt();
  if (isLargeFillSound()) { say(`The larger fill is on this Mac: ${path}`); return true; }
  if (from === null && !await isAgreed(`The larger fill of the app is fetched once from ${new URL(LARGE_FILL_FILE.url).hostname} (${MB(LARGE_FILL_FILE.byteLength)}) and stays on this Mac (${MB(byteLength)}). Nothing about a photo is sent. Fetch it?`)) { say('Nothing was fetched.'); return false; }
  let tenths = 0;
  const onProgress = ({ loaded, total }: { readonly loaded: number; readonly total: number }): void => { const now = Math.floor(loaded / total * 10); if (now > tenths) { tenths = now; say(`${(now * 10).toString()} %`); } };
  const file = from === null ? (await loadModelFiles({ file: LARGE_FILL_FILE }, { caches: null, mayDownload: true, onProgress, ...(fetch ? { fetch } : {}) })).file : readFileSync(from);
  keepLargeFill(new Uint8Array(file));
  say(`cg.clear fills with it from now on: ${path}`);
  return true;
}
