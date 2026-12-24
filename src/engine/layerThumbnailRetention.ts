/**
 * Layer-thumbnail retention. GL-free on purpose — the caller supplies the
 * resource proof and the readback, so the retention rules stay unit-testable
 * in Node while CompositorReadback is exercised in a real browser.
 *
 * {@link CompositorReadback.captureThumbnail} is a synchronous `readPixels`
 * plus an `ImageData` copy and a PNG encode, and
 * a committed document revision advances for selection-only and metadata-only
 * edits that move no pixel source at all. Re-reading every layer on every
 * revision is therefore mostly waste. This planner keeps each encoded image
 * next to the resource proof it was read under and re-reads only the entries
 * whose proof no longer holds.
 */

/** Four times a row's 32 px tile, so the panel can show a small layer's content alone and still have pixels for it. */
const THUMBNAIL_LONG_EDGE = 128;
const THUMBNAIL_SHORT_EDGE = 4;

/** Capture size in the source's own proportions, so no layer is drawn squashed. */
export function layerThumbnailSize(source: { readonly w: number; readonly h: number }): { width: number; height: number } {
  const scale = THUMBNAIL_LONG_EDGE / Math.max(1, source.w, source.h);
  const edge = (length: number) => Math.max(THUMBNAIL_SHORT_EDGE, Math.round(length * scale));
  return { width: edge(source.w), height: edge(source.h) };
}

/** The encoded images the layers panel shows for one layer. */
export interface RetainedThumbnailImage {
  layer?: string;
  mask?: string;
}

/** One retained image and the resource proof it was read under. */
export interface RetainedLayerThumbnail<Witness> {
  witness: Witness | null;
  image: RetainedThumbnailImage;
}

export interface LayerThumbnailRetentionPorts<Witness> {
  /**
   * A proof of the layer's current pixel sources, or `null` when none can be
   * taken. `null` means "unprovable", never "unchanged": an entry retained
   * under a null witness is always re-read.
   */
  captureWitness(layerId: string): Witness | null;
  /** True only while `witness` still proves its layer's sources are unwritten. */
  witnessCurrent(witness: Witness): boolean;
  /** The synchronous GPU readback this planner exists to avoid repeating. */
  captureImage(layerId: string): RetainedThumbnailImage;
}

export interface LayerThumbnailRetentionResult {
  /** The full id → image map for the requested layers. */
  images: Record<string, RetainedThumbnailImage>;
  /** True when an image or the id set changed, so the caller must publish. */
  changed: boolean;
  /** The layers that were actually read back — the cost this planner reports. */
  readbackLayerIds: readonly string[];
}

function retainedThumbnailImagesEqual(left: RetainedThumbnailImage, right: RetainedThumbnailImage): boolean {
  return left.layer === right.layer && left.mask === right.mask;
}

/**
 * Records one fresh readback and returns true when it changed the published image. Identical pixels
 * under a fresh proof (a layer with no pixel source to prove, or a re-encode that reproduced the same
 * PNG) keep the published object, so an unchanged panel is not asked to re-render.
 */
function settleReadback<Witness>(
  retained: Map<string, RetainedLayerThumbnail<Witness>>,
  images: Record<string, RetainedThumbnailImage>,
  layerId: string,
  entry: RetainedLayerThumbnail<Witness> | undefined,
  witness: Witness | null,
  image: RetainedThumbnailImage,
): boolean {
  if (entry && retainedThumbnailImagesEqual(entry.image, image)) {
    entry.witness = witness;
    images[layerId] = entry.image;
    return false;
  }

  retained.set(layerId, { witness, image });
  images[layerId] = image;
  return true;
}

/** Drops entries for ids that left the document; returns true when any was dropped. */
function dropDepartedLayers<Witness>(retained: Map<string, RetainedLayerThumbnail<Witness>>, live: ReadonlySet<string>): boolean {
  let dropped = false;
  for (const layerId of [...retained.keys()]) {
    if (!live.has(layerId)) {
      retained.delete(layerId);
      dropped = true;
    }
  }
  return dropped;
}

/**
 * Re-reads only the thumbnails whose resource proof no longer holds, drops
 * entries for ids that left the document, and reports whether anything the
 * caller published has actually changed. `retained` is updated in place.
 */
export function retainLayerThumbnails<Witness>(
  layerIds: readonly string[],
  retained: Map<string, RetainedLayerThumbnail<Witness>>,
  ports: LayerThumbnailRetentionPorts<Witness>,
): LayerThumbnailRetentionResult {
  const images: Record<string, RetainedThumbnailImage> = {};
  const readbackLayerIds: string[] = [];
  const live = new Set<string>();
  let changed = false;

  for (const layerId of layerIds) {
    live.add(layerId);
    const entry = retained.get(layerId);

    if (entry && entry.witness !== null && ports.witnessCurrent(entry.witness)) {
      images[layerId] = entry.image;
      continue;
    }

    readbackLayerIds.push(layerId);
    // The proof is taken before the readback so it describes the sources the
    // readback is about to read. Taking it afterwards could retain an image
    // under a proof for a state the image does not show.
    const witness = ports.captureWitness(layerId);
    const image = ports.captureImage(layerId);
    changed = settleReadback(retained, images, layerId, entry, witness, image) || changed;
  }

  changed = dropDepartedLayers(retained, live) || changed;
  return { images, changed, readbackLayerIds };
}

export interface AsyncLayerThumbnailRetentionPorts<Witness> {
  captureWitness(layerId: string): Witness | null;
  witnessCurrent(witness: Witness): boolean;
  captureImage(layerId: string): Promise<RetainedThumbnailImage>;
}

/**
 * Asynchronous sibling of {@link retainLayerThumbnails} for PBO + fenceSync
 * readbacks. Returns `null` if aborted before completion without mutating
 * `retained`.
 */
export async function retainLayerThumbnailsAsync<Witness>(
  layerIds: readonly string[],
  retained: Map<string, RetainedLayerThumbnail<Witness>>,
  ports: AsyncLayerThumbnailRetentionPorts<Witness>,
  signal?: AbortSignal,
): Promise<LayerThumbnailRetentionResult | null> {
  const images: Record<string, RetainedThumbnailImage> = {};
  const readbackLayerIds: string[] = [];
  const live = new Set<string>();
  const pending: Array<{
    layerId: string;
    entry: RetainedLayerThumbnail<Witness> | undefined;
    witness: Witness | null;
    promise: Promise<RetainedThumbnailImage | null>;
  }> = [];
  let changed = false;

  for (const layerId of layerIds) {
    live.add(layerId);
    const entry = retained.get(layerId);

    if (entry && entry.witness !== null && ports.witnessCurrent(entry.witness)) {
      images[layerId] = entry.image;
      continue;
    }

    readbackLayerIds.push(layerId);
    const witness = ports.captureWitness(layerId);
    pending.push({
      layerId,
      entry,
      witness,
      // One layer that cannot be read must not take the other rows' pictures with it.
      promise: ports.captureImage(layerId).catch(() => null),
    });
  }

  const resolvedImages = await Promise.all(pending.map((item) => item.promise));
  if (signal?.aborted) {
    return null;
  }

  for (let index = 0; index < pending.length; index += 1) {
    const { layerId, entry, witness } = pending[index]!;
    const image = resolvedImages[index];
    if (image) {
      changed = settleReadback(retained, images, layerId, entry, witness, image) || changed;
    } else if (entry) {
      // The row keeps its last picture, and without a proof it is read again at the next change.
      retained.set(layerId, { witness: null, image: entry.image });
      images[layerId] = entry.image;
    }
  }

  changed = dropDepartedLayers(retained, live) || changed;
  return { images, changed, readbackLayerIds };
}
