import { rebindGeneralImageKeep, sameGeneralImageCapture, type GeneralImageKeepRequest } from '@/lib/automation/generalImage/keepAgain';
import type { GeneralImageCanvasPort, GeneralImageCapture, GeneralImageCaptureOptions, GeneralImageDeferredResource, GeneralImagePublication } from '@/lib/automation/generalImage/types';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

/** One landed Keep, held so its result can be published again after its Undo. It outlives the task that made it. */
export interface GeneralImageKeepAgain {
  readonly documentId: string;
  /** The layer the newest Keep of this result added. */
  readonly layerId: () => string;
  /** False once a Keep again could not be confirmed: the result may already be on the photo. */
  readonly available: () => boolean;
  /**
   * Publishes the received pixels as one new History command. Refused as `stale` unless the open photo is byte for byte
   * the one the result was made from and the last Keep of it is off the photo. A result made from a crop or a reduced copy
   * is held to the very document it was kept on. No worker is reached.
   */
  readonly publish: () => Promise<GeneralImagePublication>;
}

export interface GeneralImageKeepAgainCanvas {
  readonly canvas: GeneralImageCanvasPort;
  /** Remembers how a capture taken outside `canvas` was made; without it that capture's Keep cannot be repeated. */
  readonly adopt: (capture: GeneralImageCapture, options: GeneralImageCaptureOptions) => void;
  /** The newest Keep `canvas` published. */
  readonly last: () => GeneralImageKeepAgain | null;
}

export function createGeneralImageKeepAgainCanvas(host: GeneralImageCanvasPort): GeneralImageKeepAgainCanvas {
  const captures = new WeakMap<object, Readonly<{ capture: GeneralImageCapture; options: GeneralImageCaptureOptions | undefined }>>();
  /**
   * A Keep again leaves the same photo its first Keep left, under a new source key. Captures of it answer with the
   * first key, or the task would refuse to refine its own kept result as a photo that changed.
   */
  const sourceKeys = new Map<string, string>();
  let last: GeneralImageKeepAgain | null = null;

  const holdKeep = (request: GeneralImageKeepRequest, made: GeneralImageCapture, options: GeneralImageCaptureOptions | undefined,
    region: GeneralImageDeferredResource | null, photo: WeakRef<Document> | null, first: Extract<GeneralImagePublication, { status: 'published' }>): GeneralImageKeepAgain => {
    let layerId = first.layerId, publishing = false, unconfirmed = false;
    const documentId = made.binding.documentId;
    // A crop or a reduced copy cannot show every edit of the full photo, so equal capture pixels prove nothing there.
    const partial = made.areaEdit !== undefined || made.scaledPhoto?.downscaled === true;
    const publish = async (): Promise<GeneralImagePublication> => {
      const signal = new AbortController().signal;
      const open = useEditorStore.getState().document;
      if (open?.id !== documentId || findLayerById(open.layers, layerId)) return { status: 'stale' };
      if (partial && photo?.deref() !== open) return { status: 'stale' };
      const current = await host.capture(signal, options);
      if (!current) return { status: 'unavailable' };
      if (current.binding.documentId !== documentId || !sameGeneralImageCapture(current, made)) return { status: 'stale' };
      const canonicalRegionKey = !request.canonicalRegionKey ? null
        : request.canonicalRegionKey === made.canonicalRegionKey ? current.canonicalRegionKey ?? null
          : await region?.(current.binding, signal) ?? null;
      if (request.canonicalRegionKey && !canonicalRegionKey) return { status: 'unavailable' };
      const live = rebindGeneralImageKeep({ ...request, signal }, made, current, canonicalRegionKey);
      return live ? host.publish(live) : { status: 'invalid' };
    };
    return {
      documentId,
      layerId: () => layerId,
      available: () => !unconfirmed,
      publish: async () => {
        if (publishing || unconfirmed) return { status: 'invalid' };
        publishing = true;
        try {
          const result = await publish();
          if (result.status === 'uncertain') unconfirmed = true;
          if (result.status === 'published') {
            layerId = result.layerId;
            if (result.sourceKey && first.sourceKey) sourceKeys.set(result.sourceKey, first.sourceKey);
          }
          return result;
        } catch {
          unconfirmed = true;
          return { status: 'uncertain' };
        } finally { publishing = false; }
      },
    };
  };

  return {
    canvas: {
      ...host,
      capture: async (signal, options) => {
        const taken = await host.capture(signal, options);
        if (!taken) return taken;
        captures.set(taken.binding, { capture: taken, options });
        const firstKey = taken.sourceKey === null ? undefined : sourceKeys.get(taken.sourceKey);
        return firstKey === undefined ? taken : { ...taken, sourceKey: firstKey };
      },
      publish: async (request, mutation) => {
        const made = captures.get(request.binding);
        const photo = useEditorStore.getState().document;
        // The host resolves a region key only while its capture is live, so it is held before the Keep changes the photo.
        const region = made && request.canonicalRegionKey && request.canonicalRegionKey !== made.capture.canonicalRegionKey
          ? await host.deferCanonicalRegion?.(request.binding, request.canonicalRegionKey) ?? null : null;
        const result = await host.publish(request, mutation);
        if (result.status === 'published') last = made ? holdKeep(request, made.capture, made.options, region, photo && new WeakRef(photo), result) : null;
        return result;
      },
    },
    adopt: (capture, options) => { captures.set(capture.binding, { capture, options }); },
    last: () => last,
  };
}
