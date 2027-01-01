/** SAM 3.1 of the Mac app, asked as `cutOut` asks it: for one photo, for a set and for a project alike. */
import type { SamFinder } from '@/lib/automation/cutTool/samLooks';
import type { DesktopSegmentReply, DesktopSegmentRequest } from '@/lib/platform/host/desktopBridgeContract';
import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { hasFinderByName } from '@/lib/segmentation/finderByName';

/** Its first answer waits for the model to load. */
const LONGEST_MS = 90_000;
type Asked = Pick<DesktopSegmentRequest, 'box' | 'text'>;

/** Null where SAM is not set up: then the free finder works alone, and a cut that is not clean says so. It starts and fetches nothing. `longestMs`: null where whoever runs the model ends by himself what takes too long. */
export async function samCutFinder(host: PlatformHost = getPlatformHost(), longestMs: number | null = LONGEST_MS): Promise<SamFinder | null> {
  const { models } = host;
  if (!models || !await hasFinderByName(host)) return null;
  const segment = async ({ data, height, width }: Parameters<SamFinder['byName']>[0], asked: Asked, signal: AbortSignal): Promise<DesktopSegmentReply | null> => {
    signal.throwIfAborted();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { if (longestMs !== null) timer = setTimeout(() => { resolve(null); }, longestMs); });
    try {
      const reply = await Promise.race([models.segment({ model: 'sam31', width, height, rgba: new Uint8Array(data), ...asked }).catch(() => null), late]);
      signal.throwIfAborted();
      return reply?.ok && reply.value.width === width && reply.value.height === height ? reply.value : null;
    } finally { clearTimeout(timer); }
  };
  return {
    byName: async (part, text, signal) => { const said = await segment(part, { text }, signal); return said?.named ? { outlines: said.named, all: said.alpha } : null; },
    inBox: async (part, { bottom, left, right, top }, signal) => {
      const x0 = Math.max(0, Math.floor(left)), y0 = Math.max(0, Math.floor(top)), said = await segment(part, { box: { x0, y0, x1: Math.min(part.width, Math.max(x0 + 1, Math.ceil(right))), y1: Math.min(part.height, Math.max(y0 + 1, Math.ceil(bottom))) } }, signal);
      return said?.masks ? { outlines: said.masks } : null;
    },
  };
}
