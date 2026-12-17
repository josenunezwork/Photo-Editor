// SAM 3.1 point/box select through the desktop shell's `models` section, for the editor's SAM dialog only.
// It speaks the same SamSelectionClient interface as the paired-worker client so SamSelectionHost keeps
// its checks (request id, source digest, size) unchanged. Saved methods keep the paired worker:
// `segmentSubject` refuses here. On the web `host.models` is null and nothing here runs.
//
// The contract is imported for types only (as platformHost.ts does); its limits are pinned below.

import type { DESKTOP_MAX_SEGMENT_EDGE, DESKTOP_MAX_SEGMENT_MASKS, DesktopModel, DesktopSegmentBox, DesktopSegmentPoint } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import {
  SAM_SELECTION_CHECKPOINT_SHA256,
  SAM_SELECTION_MODEL_ID,
  SAM_SELECTION_VERSION,
  type SamSelectionPrompts,
  type SamSelectionStatus,
} from '@/lib/segmentation/samSelectionProtocol';

import type { SamSelectionClient } from './samSelectionClient';

export const DESKTOP_SAM_MODEL = 'sam31' satisfies DesktopModel;
/** Pinned to the contract's literal at compile time without importing its runtime. */
export const DESKTOP_SAM_MAX_EDGE: typeof DESKTOP_MAX_SEGMENT_EDGE = 16_384;
export const DESKTOP_SAM_MAX_MASKS: typeof DESKTOP_MAX_SEGMENT_MASKS = 4;
/** The bridge's transfer cap (DESKTOP_MAX_TRANSFER_BYTES); a test pins it to the contract's value. */
export const DESKTOP_SAM_MAX_TRANSFER_BYTES = 512 * 1024 * 1024;

type DesktopModels = NonNullable<PlatformHost['models']>;

/** True when the shell lists SAM 3.1. Never throws: any refusal or failure is "not here". */
export async function desktopSamAvailable(models: DesktopModels | null): Promise<boolean> {
  if (models === null) return false;
  try {
    const status = await models.status({});
    return status.ok && status.value.available.includes(DESKTOP_SAM_MODEL);
  } catch { return false; }
}

function pixel(value: number, size: number): number {
  return Math.min(size - 1, Math.max(0, Math.floor(value * size)));
}

/** Normalised prompts as whole pixels: foreground points, then background points, each in their own order. */
export function desktopSamPrompts(prompts: SamSelectionPrompts, width: number, height: number): { readonly points: readonly DesktopSegmentPoint[]; readonly box?: DesktopSegmentBox } {
  const points = [
    ...prompts.foreground.map(([x, y]) => ({ x: pixel(x, width), y: pixel(y, height), positive: true })),
    ...prompts.background.map(([x, y]) => ({ x: pixel(x, width), y: pixel(y, height), positive: false })),
  ];
  if (!prompts.box) return { points };
  const [[left, top], [right, bottom]] = prompts.box;
  const x0 = pixel(left, width), y0 = pixel(top, height);
  const x1 = Math.min(width, Math.max(x0 + 1, Math.ceil(right * width)));
  const y1 = Math.min(height, Math.max(y0 + 1, Math.ceil(bottom * height)));
  return { points, box: { x0, y0, x1, y1 } };
}

function base64Bytes(value: string): Uint8Array {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

function bytesBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 32_768) chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 32_768)));
  return btoa(chunks.join(''));
}

function validScore(score: number): boolean {
  return Number.isFinite(score) && score >= 0 && score <= 1;
}

export function createDesktopSamSelectionClient(host: Pick<PlatformHost, 'models'>): SamSelectionClient {
  const models = host.models;
  return {
    async status(signal) {
      const ready = await desktopSamAvailable(models);
      signal.throwIfAborted();
      const status: SamSelectionStatus = { version: SAM_SELECTION_VERSION, state: ready ? 'ready' : 'unavailable', modelId: SAM_SELECTION_MODEL_ID, checkpointSha256: SAM_SELECTION_CHECKPOINT_SHA256, backend: null };
      return status;
    },
    async segment(input, signal) {
      if (models === null) throw new Error('The desktop app does not offer SAM 3.1.');
      const { width, height } = input.source;
      if (width > DESKTOP_SAM_MAX_EDGE || height > DESKTOP_SAM_MAX_EDGE || width * height * 4 > DESKTOP_SAM_MAX_TRANSFER_BYTES) throw new Error('The picture is too large for the desktop model.');
      const rgba = base64Bytes(input.source.rgbaBase64);
      if (rgba.byteLength !== width * height * 4) throw new Error('The SAM source does not match its size.');
      signal.throwIfAborted();
      const started = performance.now();
      const reply = await models.segment({ model: DESKTOP_SAM_MODEL, width, height, rgba, ...desktopSamPrompts(input.prompts, width, height) });
      signal.throwIfAborted();
      if (!reply.ok) throw new Error('The desktop model refused the request.');
      const { value } = reply;
      if (value.width !== width || value.height !== height || value.alpha.byteLength !== width * height) throw new Error('The desktop model returned an invalid mask.');
      // A reply without `masks` carries no model score: mark it unscored rather than inventing 100%.
      const masks = value.masks?.map(mask => ({ ...mask, scoreKind: 'predicted-iou' as const })) ?? [{ alpha: value.alpha, score: 0, scoreKind: 'none' as const }];
      if (masks.length === 0 || masks.length > DESKTOP_SAM_MAX_MASKS || masks.some(mask => mask.alpha.byteLength !== width * height || !validScore(mask.score))) throw new Error('The desktop model returned an invalid mask.');
      return {
        version: SAM_SELECTION_VERSION, requestId: input.requestId, sourceSha256: input.source.sha256, width, height,
        modelId: SAM_SELECTION_MODEL_ID, checkpointSha256: SAM_SELECTION_CHECKPOINT_SHA256, backend: 'mps',
        masks: masks.map(mask => ({ alpha8Base64: bytesBase64(mask.alpha), score: mask.score, scoreKind: mask.scoreKind })),
        elapsedMs: { encode: 0, decode: Math.max(0, performance.now() - started) },
      };
    },
    segmentSubject() {
      return Promise.reject(new Error('Saved methods use the paired worker.'));
    },
  };
}
