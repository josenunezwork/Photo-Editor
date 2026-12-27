// Native segmentation through the desktop shell's `models` section, for a person's editor action only. When the shell
// is absent, does not list the model, answers `{ ok: false }`, throws, or runs past the deadline, the caller's web
// path runs instead, silently, and its answer is exactly today's. On the web `host.models` is null and nothing here
// runs. Automation and saved Methods never use this file: their object model stays the LiteRT WASM worker
// (`connectObjectSegmentation` in AutomationJobCoordinatorProvider.tsx, `ObjectSegmentationPort` in projectMethodBatch.worker.ts,
// `openLocalModelRunner` in scripts/marketplaceBatch/localObjectModel.ts),
// so Method output does not change on desktop.

import type { DesktopModel } from '@/lib/platform/host/desktopBridgeContract';
import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { SALIENT_OBJECT_SIZE, type SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';

/** Past this the web path runs; a first native call includes the child's start. */
export const NATIVE_SEGMENT_TIMEOUT_MS = 90_000;

export interface NativeSegmentInput {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly points?: readonly { readonly x: number; readonly y: number; readonly positive: boolean }[];
}

export interface NativeMask { readonly width: number; readonly height: number; readonly alpha: Uint8Array }

/** The native answer, or null for "use the web path". Never throws except for the caller's own abort. */
export async function nativeSegment(
  model: DesktopModel,
  input: NativeSegmentInput,
  options: { readonly host?: PlatformHost; readonly signal?: AbortSignal; readonly timeoutMs?: number } = {},
): Promise<NativeMask | null> {
  const models = (options.host ?? getPlatformHost()).models;
  if (models === null) return null;
  options.signal?.throwIfAborted();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), options.timeoutMs ?? NATIVE_SEGMENT_TIMEOUT_MS); });
  try {
    const attempt = (async (): Promise<NativeMask | null> => {
      const status = await models.status({});
      if (!status.ok || !status.value.available.includes(model)) return null;
      const reply = await models.segment({ model, width: input.width, height: input.height, rgba: input.rgba, ...(input.points ? { points: input.points } : {}) });
      return reply.ok ? reply.value : null;
    })().catch(() => null);
    const answer = await Promise.race([attempt, deadline]);
    options.signal?.throwIfAborted();
    return answer;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The editor's object model with IS-Net run natively when the shell offers it. What reads people is always the web
 * path's. A native plane of any other size than the model's own is ignored.
 */
export function withNativeObjectModel(web: LocalObjectModelPorts, options: { readonly host?: PlatformHost; readonly signal?: AbortSignal; readonly timeoutMs?: number } = {}): LocalObjectModelPorts {
  return {
    segmentObject: async (source): Promise<SalientObjectProbability> => {
      const native = await nativeSegment('isnet', source, options);
      if (native !== null && native.width === SALIENT_OBJECT_SIZE && native.height === SALIENT_OBJECT_SIZE && native.alpha.length === SALIENT_OBJECT_SIZE ** 2) {
        return { width: native.width, height: native.height, alpha: native.alpha };
      }
      return web.segmentObject(source);
    },
    segmentPeople: working => web.segmentPeople(working),
    readBodyShare: web.readBodyShare,
  };
}
