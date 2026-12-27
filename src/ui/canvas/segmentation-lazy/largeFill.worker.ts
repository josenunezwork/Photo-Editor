/** Holds the large fill model (bigLamaNet.ts): its download, what is kept of it on the device, and its runs on the graphics card. */
import { sha256Bytes } from '@/lib/automation/core/digest';
import { findLamaCard, openLamaNet, timeLamaCard, type LamaNet } from '@/lib/fill/bigLamaNet';
import { lamaLayout, packLamaWeights } from '@/lib/fill/bigLamaWeights';
import { LARGE_FILL_FILE, LARGE_FILL_KEPT } from '@/lib/segmentation/largeFillModel';
import type { LargeFillReply, LargeFillRequest } from './largeFillProtocol';
import { PromptSegmentationUnavailableError, loadModelFiles } from './promptSegmentationRuntime';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<LargeFillRequest>) => void) | null;
  postMessage: (message: LargeFillReply, transfer?: Transferable[]) => void;
};

/** Nobody waits longer than this for a fill. */
const LONGEST_MS = 3000;
/** Gigabytes, where the browser tells: making the model ready takes a third of one. */
const LEAST_MEMORY = 4;

const card = findLamaCard();
let net: Promise<LamaNet> | null = null;

async function weights(mayDownload: boolean): Promise<Uint8Array<ArrayBuffer>> {
  const { byteLength } = lamaLayout(), kept = await caches.open(LARGE_FILL_KEPT.cache).catch(() => null);
  const found = await kept?.match(LARGE_FILL_KEPT.key).catch(() => undefined);
  if (found) {
    const bytes = new Uint8Array(await found.arrayBuffer());
    if (bytes.byteLength === byteLength && await sha256Bytes(bytes) === LARGE_FILL_KEPT.sha256) return bytes;
    await kept!.delete(LARGE_FILL_KEPT.key).catch(() => false);
  }
  const { file } = await loadModelFiles({ file: LARGE_FILL_FILE }, { caches: null, mayDownload, onProgress: (progress) => { scope.postMessage({ kind: 'progress', progress }); } });
  const packed = packLamaWeights(file as Uint8Array<ArrayBuffer>);
  // A full disk only costs the next visit another download.
  await kept?.put(LARGE_FILL_KEPT.key, new Response(packed)).catch(() => undefined);
  return packed;
}

function open(mayDownload: boolean): Promise<LamaNet> {
  net ??= (async () => {
    const found = await card;
    if (!found) throw new Error('No graphics card for it.');
    const opened = await openLamaNet(found, await weights(mayDownload));
    void opened.lost.then(() => { net = null; });
    return opened;
  })();
  net.catch(() => { net = null; });
  return net;
}

async function canRun(): Promise<boolean> {
  const memory = (navigator as { readonly deviceMemory?: number }).deviceMemory, found = await card;
  return found !== null && !(memory !== undefined && memory < LEAST_MEMORY) && await timeLamaCard(found) <= LONGEST_MS;
}

scope.onmessage = async ({ data: asked }) => {
  try {
    if (asked.kind === 'look') scope.postMessage({ kind: 'look', runs: await canRun().catch(() => false) });
    else if (asked.kind === 'open') { await open(asked.mayDownload); scope.postMessage({ kind: 'open' }); }
    else {
      const picture = await (await open(false)).fill(new Uint8Array(asked.view.buffer));
      scope.postMessage({ kind: 'fill', picture }, [picture.buffer]);
    }
  } catch (error) {
    scope.postMessage({ kind: 'failed', reason: error instanceof PromptSegmentationUnavailableError ? error.reason : 'graphics' });
  }
};
