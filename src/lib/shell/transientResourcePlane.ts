import { findLayerById, type Layer } from '@/model/Layer';
import type { Document } from '@/model/Document';

/**
 * CR7 Cut 0 — the caller-neutral transient *resource* plane.
 *
 * CR1's lease (`transientDocumentPreview.ts`) is Document-only: a caller hands
 * the Canvas a speculative `Document` and the compositor renders it. That is
 * enough for an effect on a layer that already exists, and not enough for a
 * frame whose whole point is pixels the ResourceManager has never seen — a
 * layer duplicated only in the preview, or a mask whose bytes exist only in
 * the reviewed selection. The compositor resolves both through the
 * ResourceManager (`Compositor.getMask(layer.id)`), so a preview `Document`
 * carrying a freshly invented `hasMask: true` renders with *no* mask, i.e. the
 * adjustment over the whole layer — the opposite of the reviewed region.
 *
 * This module is the missing half, and it is deliberately the *smaller* half:
 * it describes what a preview needs and validates it. It performs no upload,
 * holds no state, and calls no WebGL. It imports no store, no executor, no
 * caller-specific module and no React, exactly like its CR1 sibling, so the
 * eager Canvas gains a seam rather than a dependency.
 *
 * **Holding a lease authorises nothing.** These entries live for one preview
 * lease and are never written to the Document, the ResourceManager of record,
 * History, a receipt, a checkpoint, or any durable store. Transient resources
 * are presentation, not authority: approval is a labelled action somewhere
 * else entirely, and every caller re-checks its own bindings there.
 */

/**
 * One GPU-side entry a speculative frame needs.
 *
 * The pair is closed on purpose: a duplicate raster (the clone the reviewed
 * composite would create) and a mask carrying real bytes. There is no
 * arbitrary-texture install, no readback, no export, and no uniform-fill mask
 * — a mask request that cannot name its bytes is not a preview of a reviewed
 * region, so it is not expressible here.
 */
export type TransientLayerResourceRequestV1 =
  | Readonly<{ kind: 'duplicate-raster'; layerId: string; sourceLayerId: string }>
  | Readonly<{ kind: 'mask'; layerId: string; width: number; height: number; data: Float32Array }>;

export interface TransientResourcePlaneRequestV1 {
  readonly ownerToken: string;
  /** The exact token CR1's `{kind:'show'}` returned. Never minted by a caller. */
  readonly leaseToken: string;
  readonly resources: readonly TransientLayerResourceRequestV1[];
}

export type TransientResourcePlaneReleaseRequestV1 = Readonly<{
  kind: 'release';
  ownerToken: string;
  leaseToken: string;
}>;

/**
 * The closed result of one `previewTransientResources` call.
 *
 * `stale` means the lease is not the installed one (the CR1 StrictMode rule,
 * or a second install without an intervening release); `unavailable` means
 * there is no resource bridge, or its identity moved mid-install, and nothing
 * partial survives; `rejected` means the request never described an
 * installable plane and no bridge call was made at all.
 */
export type TransientResourcePlaneResultV1 =
  | Readonly<{ code: 'installed'; installedLayerIds: readonly string[] }>
  | Readonly<{ code: 'released' | 'stale' | 'unavailable' | 'rejected' }>;

/**
 * The canonical source grid of a raster layer, mirroring
 * `layerTransform.ts`'s private `sourceSizeForGeometry` and the flooring
 * `documentSelectionToSource` applies to it. It is duplicated rather than
 * exported across because that module is the resampler's, and this is a
 * six-line predicate that must not drag the resampler's graph onto the eager
 * path with it.
 */
function transientSourceGridSize(layer: Layer): Readonly<{ width: number; height: number }> {
  const rawWidth = Number.isFinite(layer.sourceSize?.w) ? layer.sourceSize.w : layer.size.w;
  const rawHeight = Number.isFinite(layer.sourceSize?.h) ? layer.sourceSize.h : layer.size.h;
  const width = rawWidth > 0 ? rawWidth : Math.max(0, Number.isFinite(layer.size.w) ? layer.size.w : 0);
  const height = rawHeight > 0 ? rawHeight : Math.max(0, Number.isFinite(layer.size.h) ? layer.size.h : 0);
  return { width: Math.max(0, Math.floor(width)), height: Math.max(0, Math.floor(height)) };
}

/**
 * The plane's second non-negotiable property, as a predicate.
 *
 * Every id the plane installs against must be absent from the **committed**
 * document. Installing a duplicate's raster over a real layer's texture, or a
 * reviewed mask over a real layer's mask, silently corrupts a layer the person
 * owns — and it corrupts it through the very bridge the store writes, so no
 * later fence catches it. This is refused before the first bridge call, not
 * detected afterwards.
 */
export function transientLayerIdIsUncommitted(sourceDocument: Document, layerId: string): boolean {
  return findLayerById(sourceDocument.layers, layerId) === undefined;
}

/** A raster-family layer is the only thing `duplicateLayer` can clone from. */
function isRasterFamily(layer: Layer): boolean {
  return layer.type === 'raster';
}

/**
 * Validates one plane request against the exact pair of documents CR1's lease
 * already admitted, and returns the resources to install in order — or `null`,
 * which the Canvas action reports as `rejected` **before** touching the bridge.
 *
 * `previewDocument` is what the compositor will render; `sourceDocument` is
 * the committed document CR1's lease is bound to. Every rule below exists so
 * that an install can only ever add GPU entries the committed document has no
 * claim on, and only ever ones the preview will actually sample.
 */
export function planTransientResources(
  previewDocument: Document,
  sourceDocument: Document,
  request: TransientResourcePlaneRequestV1,
): readonly TransientLayerResourceRequestV1[] | null {
  try {
    if (typeof request.ownerToken !== 'string' || request.ownerToken.length === 0) return null;
    if (typeof request.leaseToken !== 'string' || request.leaseToken.length === 0) return null;
    const resources = request.resources;
    if (!Array.isArray(resources) || resources.length === 0) return null;

    const seenByKind = new Map<string, Set<string>>();

    for (const resource of resources) {
      if (!resource || typeof resource.layerId !== 'string' || resource.layerId.length === 0) return null;

      // At most once per kind: two installs against one id would leave the
      // release list unable to say what it actually created.
      const seen = seenByKind.get(resource.kind) ?? new Set<string>();
      if (seen.has(resource.layerId)) return null;
      seen.add(resource.layerId);
      seenByKind.set(resource.kind, seen);

      // CR7_MUTATION_GUARD_TRANSIENT_LAYER_ID
      if (!transientLayerIdIsUncommitted(sourceDocument, resource.layerId)) return null;

      const previewLayer = findLayerById(previewDocument.layers, resource.layerId);
      if (!previewLayer) return null;

      if (resource.kind === 'duplicate-raster') {
        if (typeof resource.sourceLayerId !== 'string' || resource.sourceLayerId.length === 0) return null;
        if (!isRasterFamily(previewLayer)) return null;
        const sourceLayer = findLayerById(sourceDocument.layers, resource.sourceLayerId);
        if (!sourceLayer || !isRasterFamily(sourceLayer)) return null;
        continue;
      }

      // A mask entry must land on a layer the preview will actually sample it
      // through, at exactly the grid the compositor reads.
      if (!previewLayer.hasMask || !previewLayer.maskEnabled) return null;
      const grid = transientSourceGridSize(previewLayer);
      if (grid.width === 0 || grid.height === 0) return null;
      if (resource.width !== grid.width || resource.height !== grid.height) return null;
      if (!(resource.data instanceof Float32Array)) return null;
      if (resource.data.length !== grid.width * grid.height) return null;
    }

    return Object.freeze([...resources]);
  } catch {
    return null;
  }
}

/**
 * True while the plane's lease is still the one the caller is addressing.
 *
 * Both tokens must match, for the same reason CR1's clear requires both: a
 * StrictMode cleanup holding the previous lease must not be able to release
 * the plane a re-admission just installed.
 */
export function transientResourcePlaneMatchesLease(
  installed: Readonly<{ ownerToken: string; leaseToken: string }> | null,
  ownerToken: string,
  leaseToken: string,
): boolean {
  return installed !== null
    && installed.ownerToken === ownerToken
    && installed.leaseToken === leaseToken;
}
