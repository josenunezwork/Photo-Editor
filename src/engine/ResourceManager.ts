import { layerSourceSize, type Layer } from '@/model/Layer';
import type { SelectionBounds } from '@/model/Selection';

import type { GLTextureFormats } from './gl/context';
import {
  assertValidCheckpointTextureSnapshot,
  assertValidRawTextureSnapshot,
  captureCheckpointTextureSnapshot,
  captureCheckpointTextureSnapshotAsync,
  captureRawTextureSnapshot,
  captureRawTextureSnapshotAsync,
  checkedRawTextureSnapshotByteLength,
  checkpointTextureFloorByteLength,
  MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
  rawTextureStorageForInternalFormat,
  rawTextureMatchesSnapshot,
  restoreRawTextureSnapshot,
  snapshotStorageFitsTarget,
  validateRawSnapshotByteLimit,
  type CheckpointTextureSnapshot,
  type RawTextureSnapshot,
  type RawTextureSnapshotRole,
} from './gl/rawTextureSnapshot';
import { Texture } from './gl/texture';
import {
  beginAsyncRawTextureTilePairCapture,
  captureRawTextureTilePair,
  captureRawTextureTileAsync,
  captureRawTextureTiles,
  checkedTileRead,
  rawTextureTilesEqual,
  restoreRawTextureTiles,
  type AsyncRawTextureTilePairCapture,
  type CaptureRawTextureTilesOptions,
  type RawTextureTileSnapshot,
} from './gl/rawTextureTileSnapshot';
import { tilesMatchOnCard } from './gl/tilesMatchOnCard';
import { whenGpuCaughtUp } from './gl/waitGpuFence';
import { makeWholeTexture, newLayerPixels, requireGraphicsMemory } from './gl/wholeTexture';
import {
  normalizeAgentLayerResourceSnapshot,
  rawTextureSnapshotsEqual,
} from './agentResourceSnapshot';
import type {
  AgentDocumentGeometryResourceBundle,
  AgentDocumentGeometryResourcePlanEntry,
} from './agentDocumentGeometryResources';
import type { AgentDocumentGeometryResourceCodec } from './agentDocumentGeometryResourceCodec';
import type { DocumentResourcePage } from './documentResourcePage';
import { orderCopies } from './historyCopyOrder';
import type { ResidentCheckpointTargets } from './incrementalResourceCheckpoint';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Resource Types and Paging — Texture ownership, exact History identity, and local resource pages.
//   2. Layer Textures and Masks — Allocation, replacement, and mask lifecycle.
//   3. Tile Replay and Selection — Checked raster tile replay, mask uploads, and selection texture updates.
//   4. Snapshots and Geometry — Checked single-layer and document-wide capture and restoration.
//   5. Release and Restore Helpers — Resource retirement, allocation accounting, and texture restoration.
//   6. Snapshot Validation — Byte budgets, format checks, and pixel encoding helpers.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Resource Types and Paging ─────────────────────────────────────────────

type AgentDocumentGeometryResourceCodecFactory =
  typeof import('./agentDocumentGeometryResourceCodec')['createAgentDocumentGeometryResourceCodec'];

let loadedAgentDocumentGeometryResourceCodecFactory: AgentDocumentGeometryResourceCodecFactory | null = null;
let pendingAgentDocumentGeometryResourceCodecFactory: Promise<AgentDocumentGeometryResourceCodecFactory> | null = null;

function loadAgentDocumentGeometryResourceCodecFactory(): Promise<AgentDocumentGeometryResourceCodecFactory> {
  if (loadedAgentDocumentGeometryResourceCodecFactory) {
    return Promise.resolve(loadedAgentDocumentGeometryResourceCodecFactory);
  }
  if (pendingAgentDocumentGeometryResourceCodecFactory) {
    return pendingAgentDocumentGeometryResourceCodecFactory;
  }
  pendingAgentDocumentGeometryResourceCodecFactory = import('./agentDocumentGeometryResourceCodec').then(
    (module) => {
      loadedAgentDocumentGeometryResourceCodecFactory = module.createAgentDocumentGeometryResourceCodec;
      pendingAgentDocumentGeometryResourceCodecFactory = null;
      return loadedAgentDocumentGeometryResourceCodecFactory;
    },
    (error: unknown) => {
      pendingAgentDocumentGeometryResourceCodecFactory = null;
      throw error;
    },
  );
  return pendingAgentDocumentGeometryResourceCodecFactory;
}

export function sameStorage(a: Texture, b: Texture): boolean {
  return a.width === b.width && a.height === b.height && a.internalFormat === b.internalFormat && a.format === b.format && a.type === b.type;
}

export interface LayerResources {
  /** For a group or an adjustment layer, which has no pixels, one clear pixel stands in: see `createStandIn`. */
  texture: Texture;
  mask?: Texture;
  /** How large a layer without pixels is, while it has no mask to say so. */
  size?: LayerExtent;
}

interface LayerExtent { readonly width: number; readonly height: number }

/** A layer is as large as its texture, or as its mask where one pixel stands in for the texture. */
function layerExtent({ texture, mask, size }: LayerResources): LayerExtent {
  return texture.width === 1 && texture.height === 1 ? mask ?? size ?? texture : texture;
}

function isExtent(extent: LayerExtent | null, width: number, height: number): boolean {
  return extent !== null && extent.width === width && extent.height === height;
}

interface ResidentContentIdentity {
  readonly token: object;
  readonly sourceGeneration: number;
  readonly mask: Texture | undefined;
  readonly maskGeneration: number | undefined;
  readonly maskLifecycle: number;
}

/**
 * 2: RGBA16F colour is held as native half bits ('rgba16f-half', 8 B/px) instead of Float32, or as exact
 * 8-bit codes ('rgba16f-u8', 4 B/px) when every half value is one. A mask, live or a copy in History, is held as its
 * gray values ('rgba8-gray', 1 B/px) when it holds nothing else.
 */
export const RESOURCE_MANAGER_SNAPSHOT_VERSION = 2 as const;

export interface LayerResourceSnapshot {
  id: string;
  source: RawTextureSnapshot;
  mask: RawTextureSnapshot | null;
}

/** One resource inside a context checkpoint: each texture may be held in a form only a checkpoint knows. */
export interface CheckpointLayerResourceSnapshot {
  id: string;
  source: CheckpointTextureSnapshot;
  mask: CheckpointTextureSnapshot | null;
}

/**
 * A structured-clone-friendly recovery image of every retained GPU resource.
 * `resources` includes both live layer ids and ephemeral history/undo ids;
 * ResourceManager intentionally does not guess which ids are document layers.
 * `byteLength` counts stored bytes, so RGBA16F colour costs 8 B/px, or 4 B/px
 * when it was held as exact 8-bit codes.
 */
export interface ResourceManagerSnapshot {
  version: typeof RESOURCE_MANAGER_SNAPSHOT_VERSION;
  byteLength: number;
  resources: CheckpointLayerResourceSnapshot[];
  selection: RawTextureSnapshot | null;
  /** The layers of the open photos. Every other resource is a copy a step in History keeps, which the photo can do without. */
  photoIds?: readonly string[];
  /** Every such copy, those of the newest step first. */
  copiesNewestFirst?: readonly string[];
  /** Copies there was no room for. */
  leftOut?: readonly string[];
}

class RasterTileRollbackError extends Error {
  readonly causes: readonly unknown[];

  constructor(causes: readonly unknown[]) {
    super('Raster history restore and rollback both failed.');
    this.name = 'RasterTileRollbackError';
    this.causes = causes;
  }
}

export class ResourceManager {
  private readonly gl: WebGL2RenderingContext;
  private readonly formats: GLTextureFormats;
  private resources = new Map<string, LayerResources>();
  private pagedResources = new Map<string, DocumentResourcePage>();
  private residentContent = new WeakMap<LayerResources, ResidentContentIdentity>();
  private pagedContent = new WeakMap<DocumentResourcePage, object>();
  private backingPages = new Map<string, {
    page: DocumentResourcePage;
    resource: LayerResources;
    sourceGeneration: number;
    sourceRevision: number;
    maskGeneration: number | undefined;
    mask: Texture | undefined;
  }>();
  private pageSourceRevisions = new Map<string, number>();
  private documentPageResources = new Map<string, readonly string[]>();
  private pendingHydration = new Map<string, Promise<void>>();
  private pagingSuspended = false;
  private pagingStarted = false;

  documentResourceIds(documentId: string): readonly string[] | undefined { return this.documentPageResources.get(documentId); }
  rememberDocumentResourceIds(documentId: string, ids: readonly string[]): void { this.documentPageResources.set(documentId, ids); }

  /** Private History backups follow their tab; an unrelated resource visit must not steal an existing owner. */
  residentLayerResourceIds(documentId?: string): readonly string[] {
    if (documentId === undefined) return [...this.resources.keys()];
    const others = this.ownedByOthers(documentId);
    return [...this.resources.keys()].filter(id => !others.has(id));
  }

  private ownedByOthers(documentId: string): ReadonlySet<string> {
    return new Set([...this.documentPageResources].filter(([id]) => id !== documentId).flatMap(([, ids]) => ids));
  }

  isLayerResourcePaged(id: string): boolean { return this.pagedResources.has(id); }

  private contentIdentity(id: string, resource: LayerResources, token?: object): ResidentContentIdentity {
    return { token: token ?? Object.freeze({}), sourceGeneration: resource.texture.storageMutationGeneration,
      mask: resource.mask, maskGeneration: resource.mask?.storageMutationGeneration, maskLifecycle: this.getMaskGeneration(id) };
  }

  private currentContent(id: string, resource: LayerResources): ResidentContentIdentity | undefined {
    const identity = this.residentContent.get(resource);
    return identity && identity.sourceGeneration === resource.texture.storageMutationGeneration
      && identity.mask === resource.mask && identity.maskGeneration === resource.mask?.storageMutationGeneration
      && identity.maskLifecycle === this.getMaskGeneration(id) ? identity : undefined;
  }

  /** History can follow a checked local page across texture replacement. */
  captureHistoryResourceIdentity(id: string): object | null {
    const resource = this.resources.get(id);
    if (!resource) return null;
    const identity = this.currentContent(id, resource) ?? this.contentIdentity(id, resource);
    this.residentContent.set(resource, identity);
    return identity.token;
  }

  /** History requires a resident texture. A preflight can also verify the identity of its cold page. */
  historyResourceIdentityMatches(id: string, token: object, allowPaged = false): boolean {
    const resource = this.resources.get(id);
    if (resource) return this.currentContent(id, resource)?.token === token;
    const page = allowPaged ? this.pagedResources.get(id) : undefined;
    return page !== undefined && this.pagedContent.get(page) === token;
  }

  private publishResourcePage(id: string, resource: LayerResources, page: DocumentResourcePage) {
    const identity = this.currentContent(id, resource);
    if (identity) this.pagedContent.set(page, identity.token);
    else this.pagedContent.delete(page);
    this.dispose(id, true);
    this.pagedResources.set(id, page);
  }

  pagedResourceSignature(): string { return JSON.stringify([this.pagingStarted, ...[...this.pagedResources.keys()].sort()]); }

  suspendPaging(): void { this.pagingSuspended = true; }

  /** Context replacement transfers disk ownership without decoding or duplicating a photo. */
  transferPagedResourcesTo(target: ResourceManager): void {
    for (const id of this.pagedResources.keys()) {
      if (target.resources.has(id) || target.pagedResources.has(id)) throw new Error('The restored photo resources overlap a local page.');
    }
    this.pagingSuspended = true;
    target.pagingStarted = this.pagingStarted;
    for (const [id, page] of this.pagedResources) target.pagedResources.set(id, page);
    this.pagedResources.clear();
    for (const [id, revision] of this.pageSourceRevisions) target.pageSourceRevisions.set(id, revision);
    this.pageSourceRevisions.clear();
    for (const [id, resources] of this.documentPageResources) target.documentPageResources.set(id, resources);
    this.documentPageResources.clear();
  }

  /**
   * Publishes a cold page only after its local write completes; a failed write leaves the texture intact. `goesOn` is asked
   * before each strip: false leaves the layer loaded and answers false, so a write nobody waits for makes way at once.
   */
  async pageLayerResource(id: string, canRelease: () => boolean = () => true, sourceRevision = 0, goesOn: () => boolean = () => true): Promise<boolean> {
    if (this.pagingSuspended) throw new Error('The photo renderer is being replaced.');
    this.fillCopies?.(id, true);
    const resource = this.resources.get(id);
    if (!resource) return this.pagedResources.has(id);
    this.pagingStarted = true;
    const backing = this.backingPages.get(id);
    if (backing) {
      this.backingPages.delete(id);
      if (backing.sourceRevision === sourceRevision && backing.resource === resource && backing.sourceGeneration === resource.texture.storageMutationGeneration
        && backing.mask === resource.mask && backing.maskGeneration === resource.mask?.storageMutationGeneration && canRelease()) {
        this.publishResourcePage(id, resource, backing.page);
        return true;
      }
      void backing.page.remove().catch(() => {});
    }
    const sourceGeneration = resource.texture.storageMutationGeneration;
    const mask = resource.mask;
    const maskGeneration = mask?.storageMutationGeneration;
    const maskLifecycle = this.getMaskGeneration(id);
    const { writeDocumentResourcePage } = await import('./documentResourcePage');
    const metadata = (texture: Texture) => ({ width: texture.width, height: texture.height, storage: rawTextureStorageForInternalFormat(this.gl, texture.internalFormat) });
    let madeWay = false;
    const page = await writeDocumentResourcePage(metadata(resource.texture), mask ? metadata(mask) : null, async (kind, rect) => {
      await this.cardReady();
      if (!goesOn()) { madeWay = true; throw new Error('The photo stays loaded.'); }
      return captureRawTextureTileAsync(this.gl, kind === 'layer' ? resource.texture : mask!, kind === 'layer' ? 'resource-color' : 'resource-mask', rect);
    }).catch((error: unknown) => { if (madeWay) return null; throw error; });
    if (!page) return false;
    if (this.pagingSuspended || this.resources.get(id) !== resource || !canRelease() || this.gl.isContextLost()
      || sourceGeneration !== resource.texture.storageMutationGeneration || mask !== resource.mask
      || maskGeneration !== mask?.storageMutationGeneration || maskLifecycle !== this.getMaskGeneration(id)) { await page.remove(); return false; }
    this.publishResourcePage(id, resource, page);
    this.pageSourceRevisions.set(id, sourceRevision);
    return true;
  }

  /**
   * Each step of a photo's way to its local page and back asks the card something, and the answer waits for all the card
   * still has to do. So the page goes on until the card has caught up. A hidden window goes without: its timers run once a
   * second or less, and nobody sees it stand.
   */
  private async cardReady(): Promise<void> {
    if (!globalThis.document?.hidden) await whenGpuCaughtUp(this.gl);
  }

  async hydrateLayerResource(id: string): Promise<void> {
    if (this.pagingSuspended) throw new Error('The photo renderer is being replaced.');
    const pending = this.pendingHydration.get(id);
    if (pending) return pending;
    const page = this.pagedResources.get(id);
    if (!page) return;
    const hydration = (async () => {
      // Asked once before the empty textures are made, and again before each strip.
      const cardReady = () => this.cardReady();
      // Asked again after every wait: the layer or the whole renderer can go meanwhile, and then nothing more is written.
      const stillWanted = () => {
        if (this.pagingSuspended || this.gl.isContextLost() || this.pagedResources.get(id) !== page) throw new Error('The photo changed while loading its local page.');
      };
      await cardReady();
      stillWanted();
      // A full graphics card says so only when asked, and an empty texture in the photo's place would show as a black photo.
      const { source, mask } = page;
      // A History copy of a mask is an RGBA8 source, not a photo-format one: its tiles fit only the storage they were read from.
      const next: LayerResources = { texture: makeWholeTexture(this.gl, (keep) => { keep(source.storage === 'rgba8' ? this.createRgba8Texture(source.width, source.height)
        : new Texture(this.gl, {
          width: source.width, height: source.height, internalFormat: this.formats.internalFormat,
          format: this.gl.RGBA, type: this.formats.type, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
        })); }) };
      try {
        if (mask) next.mask = makeWholeTexture(this.gl, (keep) => { keep(this.createRgba8Texture(mask.width, mask.height)); });
        await page.restore((kind, tile) => {
          stillWanted();
          requireGraphicsMemory(this.gl, () => restoreRawTextureTiles(this.gl, kind === 'layer' ? next.texture : next.mask!,
            kind === 'layer' ? 'resource-color' : 'resource-mask', [tile]));
        }, cardReady);
        stillWanted();
        this.resources.set(id, next);
      } catch (error) { next.texture.destroy(); next.mask?.destroy(); throw error; }
      this.pagedResources.delete(id);
      const token = this.pagedContent.get(page);
      if (token) this.residentContent.set(next, this.contentIdentity(id, next, token));
      // An unchanged photo can page out again without another GPU readback or disk write.
      this.backingPages.set(id, { page, resource: next, sourceGeneration: next.texture.storageMutationGeneration,
        maskGeneration: next.mask?.storageMutationGeneration, mask: next.mask, sourceRevision: this.pageSourceRevisions.get(id) ?? 0 });
    })();
    this.pendingHydration.set(id, hydration);
    try { await hydration; } finally { this.pendingHydration.delete(id); }
  }

  private assertResourceResident(id: string): void {
    if (this.pagedResources.has(id)) throw new Error('Load the local photo page before reading its pixels.');
  }
  // ── 2. Layer Textures and Masks ────────────────────────────────────────────

  private selection: Texture | null = null;
  /**
   * What the selection texture holds outside zero: the bounds of the last upload into `texture`,
   * valid while the texture's storage generation is still the one that upload left. Anything else
   * (a new, restored or resized texture, another writer, unknown bounds) makes the next upload full.
   */
  private selectionUpload: { texture: Texture; generation: number; bounds: SelectionBounds } | null = null;
  private nextMaskGeneration = 0;
  /**
   * Per-layer stamp taken from the global nextMaskGeneration counter by every
   * mask lifecycle event, destruction included. Entries are deliberately kept
   * after dispose()/disposeAll(): getMaskGeneration() answers 0 for an unknown
   * id, so pruning a disposed layer's stamp would make a mask that lived and
   * died indistinguishable from one that never existed, and would render the
   * dispose bump that residency witnesses read unobservable. One string ->
   * number per layer id that ever owned a mask is the price of that exactness;
   * repeat mask edits overwrite one key rather than adding entries.
   */
  private maskGenerations = new Map<string, number>();
  /** The last layer an Undo took off the photo, whole, for its Redo. One at a time: this never holds more than one photo. */
  private setAside: { readonly id: string; readonly resource: LayerResources } | null = null;
  /** The layers of every open photo. A recovery copy must hold these; the copies History keeps only come along while there is room. */
  readPhotoLayerIds: (() => readonly string[]) | null = null;
  /** The copies the steps in History are known to keep, those of the newest step first. */
  readCopiesNewestFirst: (() => readonly string[]) | null = null;
  /** Copies for History that the last restored checkpoint did not bring back, until the steps that need them are gone. */
  private readonly lostCopies = new Set<string>();
  private agentDocumentGeometryResourceCodec: AgentDocumentGeometryResourceCodec | null;

  constructor(gl: WebGL2RenderingContext, formats: GLTextureFormats) {
    this.gl = gl;
    this.formats = formats;
    this.agentDocumentGeometryResourceCodec = loadedAgentDocumentGeometryResourceCodecFactory?.() ?? null;
  }

  /** Loads the fixed Agent geometry codec without exposing a caller-selected validation path. */
  async prepareAgentDocumentGeometryResources(): Promise<void> {
    if (this.agentDocumentGeometryResourceCodec) return;
    const factory = await loadAgentDocumentGeometryResourceCodecFactory();
    this.agentDocumentGeometryResourceCodec ??= factory();
  }

  createLayerTexture(layerId: string, width: number, height: number): Texture {
    this.dispose(layerId);
    const texture = newLayerPixels(this.gl, this.formats, width, height);
    this.resources.set(layerId, { texture });
    return texture;
  }

  /**
   * The entry a mask needs when its layer has no pixels: one clear pixel, not a picture of the layer's size, which would
   * take twice the memory of the mask and never be read. `ensureLayerTexture` makes the picture if the layer gets one.
   */
  createStandIn(layerId: string, width: number, height: number): Texture {
    const texture = this.createLayerTexture(layerId, 1, 1);
    this.resources.set(layerId, { texture, size: { width, height } });
    return texture;
  }

  /** How large a layer is, whether or not it has pixels. */
  getLayerExtent(layerId: string): LayerExtent | null {
    this.assertResourceResident(layerId);
    const resource = this.resources.get(layerId);
    return resource ? layerExtent(resource) : null;
  }

  /** True when one pixel stands in for the pixels this layer does not have. */
  hasStandIn(layerId: string): boolean {
    const texture = this.getTexture(layerId);
    return texture !== null && !isExtent(this.getLayerExtent(layerId), texture.width, texture.height);
  }

  /** Registers a recycled unmasked texture under an ephemeral backup id without reallocating VRAM. */
  adoptLayerTexture(layerId: string, texture: Texture): Texture {
    this.dispose(layerId);
    this.resources.set(layerId, { texture });
    return texture;
  }

  /** Detaches an unmasked backup texture for reuse without destroying its GL handle. */
  takeLayerTexture(layerId: string): Texture | null {
    const resource = this.resources.get(layerId);
    if (!resource || resource.mask) return null;
    this.resources.delete(layerId);
    // The handle survives, but the id's page ownership and backing page must not.
    this.dispose(layerId);
    return resource.texture;
  }

  /** Mask history keeps the drawable's RGBA8 storage so retained tiles can replay exactly. */
  createMaskBackupTexture(resourceId: string, width: number, height: number): Texture {
    this.dispose(resourceId);
    const texture = this.createRgba8Texture(width, height);
    this.resources.set(resourceId, { texture });
    return texture;
  }

  createLayerSourceTexture(layer: Layer): Texture {
    const { w, h } = layerSourceSize(layer);
    return layer.type === 'raster' ? this.createLayerTexture(layer.id, w, h) : this.createStandIn(layer.id, w, h);
  }

  ensureLayerTexture(layerId: string, width: number, height: number): Texture {
    const existing = this.getTexture(layerId);

    if (existing && existing.width === width && existing.height === height) {
      return existing;
    }

    const held = this.resources.get(layerId);
    if (held?.mask && isExtent(layerExtent(held), width, height)) {
      // A layer that had no pixels gets them now, and keeps its mask.
      const texture = newLayerPixels(this.gl, this.formats, width, height);
      this.resources.set(layerId, { texture, mask: held.mask });
      held.texture.destroy();
      return texture;
    }

    return this.createLayerTexture(layerId, width, height);
  }

  ensureLayerSourceTexture(layer: Layer): Texture {
    const { w, h } = layerSourceSize(layer);
    if (layer.type === 'raster') return this.ensureLayerTexture(layer.id, w, h);
    const held = this.getTexture(layer.id);
    return held && isExtent(this.getLayerExtent(layer.id), w, h) ? held : this.createStandIn(layer.id, w, h);
  }

  /**
   * Set by the renderer: gives a History copy that is filled on demand (`layerExchange.ts`) its pixels before anybody has it,
   * and with `ofIt` every copy that is filled from `id`. Throws, with nothing changed, when the graphics card refuses.
   */
  fillCopies: ((id: string, ofIt?: boolean) => void) | null = null;

  getTexture(layerId: string): Texture | null {
    this.assertResourceResident(layerId);
    this.fillCopies?.(layerId);
    return this.resources.get(layerId)?.texture ?? null;
  }

  /** The texture of an id whatever is in it by now; whoever wants the picture asks {@link getTexture}. */
  textureAsItIs(layerId: string): Texture | null {
    return this.resources.get(layerId)?.texture ?? null;
  }

  /** Swaps a fully admitted staging source into a live layer without exposing a partial upload. */
  replaceLayerSourceFromStage(targetId: string, stageId: string): boolean {
    const target = this.resources.get(targetId);
    const stage = this.resources.get(stageId);
    if (!target || !stage || targetId === stageId
      || target.texture.width !== stage.texture.width || target.texture.height !== stage.texture.height) return false;
    const next = new Map(this.resources);
    next.set(targetId, { texture: stage.texture, ...(target.mask ? { mask: target.mask } : {}) });
    next.delete(stageId);
    this.resources = next;
    try { target.texture.destroy(); } catch { /* the live map already holds the staged replacement */ }
    return true;
  }

  /**
   * Two ids exchange their pixels without a copy; each keeps its own mask. What `heldId` holds stays the same picture for
   * History, whose proof follows it onto the other texture. The caller sees to it that the texture gets those pixels.
   */
  exchangeLayerTextures(firstId: string, secondId: string, heldId?: string): boolean {
    const first = this.resources.get(firstId), second = this.resources.get(secondId);
    if (!first || !second || firstId === secondId || !sameStorage(first.texture, second.texture)) return false;
    const held = heldId === undefined ? undefined : this.resources.get(heldId);
    const token = held && this.currentContent(heldId!, held)?.token;
    const next = new Map(this.resources);
    next.set(firstId, { ...first, texture: second.texture });
    next.set(secondId, { ...second, texture: first.texture });
    this.resources = next;
    if (token) this.residentContent.set(next.get(heldId!)!, this.contentIdentity(heldId!, next.get(heldId!)!, token));
    return true;
  }

  /** The same picture written once more: a page or a checkpoint that is just being read from it starts again. */
  renewResource(id: string): void {
    const resource = this.resources.get(id);
    if (!resource) return;
    const token = this.currentContent(id, resource)?.token, next = { ...resource };
    this.resources.set(id, next);
    if (token) this.residentContent.set(next, this.contentIdentity(id, next, token));
  }

  setMask(layerId: string, mask: Texture | undefined): void {
    const resource = this.resources.get(layerId);

    if (!resource) {
      throw new Error(`Cannot set mask for missing layer resource "${layerId}".`);
    }

    this.bumpMaskGeneration(layerId);
    const { width, height } = layerExtent(resource);

    if (resource.mask && resource.mask !== mask) {
      resource.mask.destroy();
    }

    if (mask) {
      resource.mask = mask;
    } else {
      resource.size = { width, height };
      delete resource.mask;
    }
  }

  createMaskTexture(layerId: string, width: number, height: number): Texture {
    const resource = this.resources.get(layerId);

    if (!resource) {
      throw new Error(`Cannot create mask for missing layer resource "${layerId}".`);
    }

    // Allocate first: a failed allocation must leave the layer on its live mask, not on a deleted handle.
    const mask = this.createRgba8Texture(width, height);
    try {
      this.bumpMaskGeneration(layerId);
    } catch (error) {
      mask.destroy();
      throw error;
    }

    resource.mask?.destroy();
    resource.mask = mask;
    return mask;
  }

  getMask(layerId: string): Texture | null {
    this.assertResourceResident(layerId);
    return this.resources.get(layerId)?.mask ?? null;
  }

  getMaskGeneration(layerId: string): number {
    return this.maskGenerations.get(layerId) ?? 0;
  }

  // ── 3. Tile Replay and Selection ───────────────────────────────────────────

  /**
   * Stroke backups are ordinary transient resources, while the restore target
   * may be a mask attachment: a mask read names its own layer as the source,
   * and any other source id is a backup texture. Mask backups are allocated as
   * RGBA8 by `createMaskBackupTexture`, so before and after tiles share one storage.
   */
  private drawableTexture(layerId: string, kind: 'layer' | 'mask', sourceId: string): Texture | null {
    return kind === 'mask' && sourceId === layerId ? this.getMask(layerId) : this.getTexture(sourceId);
  }

  captureDrawableTiles(
    layerId: string,
    kind: 'layer' | 'mask',
    sourceId: string,
    rects: readonly { x: number; y: number; width: number; height: number }[],
    options?: CaptureRawTextureTilesOptions,
  ): RawTextureTileSnapshot[] {
    const texture = this.drawableTexture(layerId, kind, sourceId);
    if (!texture) throw new Error('Cannot capture raster history tiles from a missing drawable.');
    return checkedTileRead(this.gl, () => captureRawTextureTiles(this.gl, texture, drawableSnapshotRole(kind), rects, options));
  }

  captureDrawableTilePair(
    layerId: string,
    kind: 'layer' | 'mask',
    beforeSourceId: string,
    afterSourceId: string,
    rects: readonly { x: number; y: number; width: number; height: number }[],
    options?: CaptureRawTextureTilesOptions,
  ): { before: RawTextureTileSnapshot[]; after: RawTextureTileSnapshot[] } {
    const beforeTex = this.drawableTexture(layerId, kind, beforeSourceId);
    const afterTex = this.drawableTexture(layerId, kind, afterSourceId);
    if (!beforeTex || !afterTex) {
      throw new Error('Cannot capture raster history tiles from a missing drawable.');
    }
    return checkedTileRead(this.gl, () => captureRawTextureTilePair(
      this.gl,
      beforeTex,
      afterTex,
      drawableSnapshotRole(kind),
      rects,
      options,
    ));
  }

  beginCaptureDrawableTilePairAsync(
    layerId: string,
    kind: 'layer' | 'mask',
    beforeSourceId: string,
    afterSourceId: string,
    rects: readonly { x: number; y: number; width: number; height: number }[],
    options?: CaptureRawTextureTilesOptions,
  ): AsyncRawTextureTilePairCapture | null {
    const beforeTex = this.drawableTexture(layerId, kind, beforeSourceId);
    const afterTex = this.drawableTexture(layerId, kind, afterSourceId);
    if (!beforeTex || !afterTex) {
      return null;
    }
    return beginAsyncRawTextureTilePairCapture(
      this.gl,
      beforeTex,
      afterTex,
      drawableSnapshotRole(kind),
      rects,
      options,
    );
  }

  restoreDrawableTiles(layerId: string, kind: 'layer' | 'mask', tiles: readonly RawTextureTileSnapshot[]): void {
    const texture = kind === 'mask' ? this.getMask(layerId) : this.getTexture(layerId);
    if (!texture) throw new Error('Cannot restore raster history tiles to a missing drawable.');
    if (kind === 'mask') this.bumpMaskGeneration(layerId);
    restoreRawTextureTiles(this.gl, texture, drawableSnapshotRole(kind), tiles);
  }

  restoreDrawableTilesChecked(
    layerId: string,
    kind: 'layer' | 'mask',
    desired: readonly RawTextureTileSnapshot[],
    expectedCurrent: readonly RawTextureTileSnapshot[],
  ): void {
    const texture = kind === 'mask' ? this.getMask(layerId) : this.getTexture(layerId);
    if (!texture) throw new Error('Cannot restore raster history tiles to a missing drawable.');
    const role = drawableSnapshotRole(kind);
    const rects = expectedCurrent.map((tile) => ({ x: tile.x, y: tile.y, width: tile.width, height: tile.height }));
    // Validate both sets and know the whole preflight state before the first write.
    const live = tilesMatchOnCard(this.gl, texture, expectedCurrent) ? expectedCurrent : captureRawTextureTiles(this.gl, texture, role, rects, {
      preferHalfFloat: expectedCurrent[0]?.storage === 'rgba16f-half',
    });
    if (!rawTextureTilesEqual(live, expectedCurrent)) {
      throw new Error('Raster history restore refused because the drawable no longer matches its expected state.');
    }
    if (kind === 'mask') this.bumpMaskGeneration(layerId);
    try {
      restoreRawTextureTiles(this.gl, texture, role, desired);
      const sameRects = desired.length === rects.length && desired.every(({ x, y, width, height }, at) => {
        const rect = rects[at]!;
        return x === rect.x && y === rect.y && width === rect.width && height === rect.height;
      });
      if (sameRects && tilesMatchOnCard(this.gl, texture, desired)) return;
      const verified = captureRawTextureTiles(this.gl, texture, role, rects, {
        preferHalfFloat: desired[0]?.storage === 'rgba16f-half',
      });
      if (!rawTextureTilesEqual(verified, desired)) throw new Error('Raster history restore did not reproduce its desired tile state.');
    } catch (error) {
      try {
        restoreRawTextureTiles(this.gl, texture, role, live);
      } catch (rollbackError) {
        throw new RasterTileRollbackError([error, rollbackError]);
      }
      throw error;
    }
  }

  uploadMaskData(layerId: string, width: number, height: number, data: Float32Array): Texture {
    return this.uploadMaskRows(layerId, width, height, data, false);
  }

  /** Uploads upper-left-origin coverage from persisted image pixels. */
  uploadMaskDataTopDown(layerId: string, width: number, height: number, data: Float32Array): Texture {
    return this.uploadMaskRows(layerId, width, height, data, true);
  }

  private uploadMaskRows(layerId: string, width: number, height: number, data: Float32Array, topDown: boolean): Texture {
    const resource = this.resources.get(layerId);

    if (!resource) {
      throw new Error('Cannot upload mask for missing layer resource "' + layerId + '".');
    }

    if (topDown && (
      !Number.isSafeInteger(width) || width <= 0
      || !Number.isSafeInteger(height) || height <= 0
      || !Number.isSafeInteger(width * height)
      || !isExtent(layerExtent(resource), width, height)
      || !(data instanceof Float32Array) || data.length !== width * height
    )) {
      throw new Error('Persisted mask dimensions do not match its layer resource.');
    }

    const pixels = maskToRgba8(data, topDown ? width : undefined);

    if (!resource.mask || resource.mask.width !== width || resource.mask.height !== height) {
      const mask = this.createRgba8Texture(width, height);
      try {
        mask.uploadPixels(pixels, this.gl.RGBA, this.gl.UNSIGNED_BYTE);
        this.bumpMaskGeneration(layerId);
      } catch (error) {
        mask.destroy();
        throw error;
      }
      resource.mask?.destroy();
      resource.mask = mask;
      return mask;
    }

    this.bumpMaskGeneration(layerId);
    resource.mask.uploadPixels(pixels, this.gl.RGBA, this.gl.UNSIGNED_BYTE);
    return resource.mask;
  }

  /**
   * `bounds` is the selection's non-zero window (zero outside by contract, `Selection.bounds`).
   * With it, a same-texture update converts and uploads only the union of the previous and the
   * new bounds; without it (null or omitted) the whole mask is uploaded.
   */
  updateSelectionTexture(width: number, height: number, data: Float32Array | null, bounds?: SelectionBounds | null): void {
    if (!data) {
      this.selection?.destroy();
      this.selection = null;
      this.selectionUpload = null;
      return;
    }

    if (
      !this.selection
      || this.selection.width !== width
      || this.selection.height !== height
      || this.selection.internalFormat !== this.selectionInternalFormat()
    ) {
      // Allocate first: the compositor samples `selection` until it is replaced.
      const next = new Texture(this.gl, {
        ...this.selectionTextureOptions(width, height),
        filter: this.gl.NEAREST,
        wrap: this.gl.CLAMP_TO_EDGE,
      });
      this.selection?.destroy();
      this.selection = next;
      this.selectionUpload = null;
    }

    this.uploadSelection(this.selection, data, bounds);
  }

  getSelectionTexture(): Texture | null {
    return this.selection;
  }

  // ── 4. Snapshots and Geometry ──────────────────────────────────────────────

  captureLayerResourceSnapshot(layerId: string, maxBytes: number): LayerResourceSnapshot | null {
    this.assertResourceResident(layerId);
    const resource = this.resources.get(layerId);

    if (!resource) {
      return null;
    }

    const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
    const byteLength = textureSnapshotByteLength(this.gl, resource.texture, checkedLimit, 'Layer resource');
    const maskByteLength = resource.mask
      ? textureSnapshotByteLength(this.gl, resource.mask, checkedLimit, 'Layer mask')
      : 0;
    assertAggregateSnapshotByteLength(byteLength + maskByteLength, checkedLimit);

    return {
      id: layerId,
      source: captureRawTextureSnapshot(this.gl, resource.texture, 'resource-color', checkedLimit),
      mask: resource.mask
        ? captureRawTextureSnapshot(this.gl, resource.mask, 'resource-mask', checkedLimit)
        : null,
    };
  }

  restoreLayerResourceSnapshot(snapshot: LayerResourceSnapshot, maxBytes: number): void {
    const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
    assertValidLayerResourceSnapshot(snapshot, checkedLimit);
    // A texture installed beside a local page would be overwritten, undeleted, by the next hydration.
    this.assertResourceResident(snapshot.id);
    this.assertLayerSnapshotRestorable(snapshot);

    const next = this.createRestoredLayerResources(snapshot, checkedLimit);
    const previous = this.resources.get(snapshot.id);
    this.resources.set(snapshot.id, next);
    previous?.texture.destroy();
    previous?.mask?.destroy();
  }

  /**
   * Restores a constrained agent transaction snapshot transactionally, then
   * reads it back again to prove that the WebGL upload preserved every source
   * and mask channel. A failed verification restores the prior resource while
   * this transaction still owns the candidate.
   */
  restoreLayerResourceSnapshotChecked(snapshot: LayerResourceSnapshot, maxBytes: number): string {
    const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
    const checkedSnapshot = normalizeAgentLayerResourceSnapshot(snapshot, checkedLimit);
    this.assertResourceResident(checkedSnapshot.id);
    this.assertLayerSnapshotRestorable(checkedSnapshot);

    const next = this.createRestoredLayerResources(checkedSnapshot, checkedLimit);
    const previous = this.resources.get(checkedSnapshot.id);
    this.resources.set(checkedSnapshot.id, next);
    const retired = new Set<Texture>();
    const retireIfUnreferenced = (resource: LayerResources | undefined): void => {
      if (!resource) return;
      for (const texture of [resource.texture, resource.mask]) {
        if (!texture || retired.has(texture)) continue;
        let referenced = false;
        for (const item of this.resources.values()) {
          if (item.texture === texture || item.mask === texture) { referenced = true; break; }
        }
        if (!referenced) { retired.add(texture); texture.destroy(); }
      }
    };

    try {
      const compare = this.layerResourceSnapshotMatchesChecked;
      const matches = compare.call(this, checkedSnapshot, checkedLimit);
      if (this.layerResourceSnapshotMatchesChecked !== compare || this.resources.get(checkedSnapshot.id) !== next || !matches) {
        throw new Error('GPU resource restore did not exactly reproduce the requested source and mask snapshot.');
      }
    } catch (error) {
      const current = this.resources.get(checkedSnapshot.id);
      if (current === next) {
        if (previous) this.resources.set(checkedSnapshot.id, previous);
        else this.resources.delete(checkedSnapshot.id);
      }
      retireIfUnreferenced(next);
      retireIfUnreferenced(previous);
      throw error;
    }

    retireIfUnreferenced(previous);
    return checkedSnapshot.id;
  }

  /** Check the complete live native resource without retaining another full snapshot. */
  layerResourceSnapshotMatchesChecked(snapshot: LayerResourceSnapshot, maxBytes: number): boolean {
    const limit = validateRawSnapshotByteLimit(maxBytes);
    const checked = normalizeAgentLayerResourceSnapshot(snapshot, limit);
    this.assertLayerSnapshotRestorable(checked);
    const resource = this.resources.get(checked.id);
    if (!resource || !!resource.mask !== !!checked.mask) return false;
    const source = resource.texture, mask = resource.mask;
    const matches = rawTextureMatchesSnapshot(this.gl, source, checked.source, 'resource-color', limit)
      && (!checked.mask || (!!mask && rawTextureMatchesSnapshot(this.gl, mask, checked.mask, 'resource-mask', limit)));
    if (this.resources.get(checked.id) !== resource || resource.texture !== source || resource.mask !== mask || this.gl.isContextLost()) {
      throw new Error('Layer resource changed during native verification.');
    }
    return matches;
  }

  /** A geometry transaction owns exact disk checkpoints before releasing any predecessor texture. */
  replaceDocumentGeometryLayer(entry: AgentDocumentGeometryResourcePlanEntry, source: Texture | null, mask: Texture | null): void {
    const live = this.resources.get(entry.layerId);
    if (!live || !!live.mask !== entry.mask || !!source !== entry.source || !!mask !== entry.mask
      || (source && (source.width !== entry.width || source.height !== entry.height))
      || (mask && (mask.width !== entry.width || mask.height !== entry.height))) throw new Error('Geometry replacement does not match its plan.');
    if (mask) this.bumpMaskGeneration(entry.layerId);
    this.resources.set(entry.layerId, { texture: source ?? live.texture, ...(mask ? { mask } : {}) });
    if (source) live.texture.destroy();
    if (mask) live.mask?.destroy();
  }

  captureAgentDocumentGeometryResources(
    planInput: readonly AgentDocumentGeometryResourcePlanEntry[],
    maxBytes: number,
  ): AgentDocumentGeometryResourceBundle {
    const codec = this.requireAgentDocumentGeometryResourceCodec();
    const plan = codec.normalizePlan(planInput);
    const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
    let byteLength = 0;

    // Account for every texture before the first readback allocation.
    for (const entry of plan) {
      const resource = this.resources.get(entry.layerId);
      if (!resource || (entry.source && (resource.texture.width !== entry.width || resource.texture.height !== entry.height))
        || !!resource.mask !== entry.mask
        || (entry.mask && resource.mask && (resource.mask.width !== entry.width || resource.mask.height !== entry.height))) {
        throw new Error('Live document geometry resources do not match their admitted plan.');
      }
      if (entry.source) byteLength = addSnapshotByteLength(byteLength, textureSnapshotByteLength(this.gl, resource.texture, checkedLimit, 'Document geometry source'), checkedLimit);
      if (entry.mask && resource.mask) byteLength = addSnapshotByteLength(byteLength, textureSnapshotByteLength(this.gl, resource.mask, checkedLimit, 'Document geometry mask'), checkedLimit);
    }

    const entries: Array<{
      layerId: string;
      source: RawTextureSnapshot | null;
      mask: RawTextureSnapshot | null;
    }> = [];
    try {
      for (const entry of plan) {
        const resource = this.resources.get(entry.layerId)!;
        let source: RawTextureSnapshot | null = null;
        let mask: RawTextureSnapshot | null = null;
        try {
          source = entry.source ? captureRawTextureSnapshot(this.gl, resource.texture, 'resource-color', checkedLimit) : null;
          mask = entry.mask && resource.mask ? captureRawTextureSnapshot(this.gl, resource.mask, 'resource-mask', checkedLimit) : null;
        } catch (error) {
          source?.data.fill(0);
          mask?.data.fill(0);
          throw error;
        }
        entries.push({ layerId: entry.layerId, source, mask });
      }
      return codec.normalizeBundle(plan, { entries, byteLength }, checkedLimit);
    } catch (error) {
      for (const entry of entries) {
        entry.source?.data.fill(0);
        entry.mask?.data.fill(0);
      }
      throw error;
    }
  }

  /**
   * Stages and reads back the complete admitted subset before swapping any live
   * pointer. Mask-only entries preserve their existing internal source carrier.
   */
  restoreAgentDocumentGeometryResourcesChecked(
    planInput: readonly AgentDocumentGeometryResourcePlanEntry[],
    bundleInput: AgentDocumentGeometryResourceBundle,
    maxBytes: number,
  ): readonly string[] {
    const codec = this.requireAgentDocumentGeometryResourceCodec();
    const plan = codec.normalizePlan(planInput);
    const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
    const bundle = codec.normalizeBundle(plan, bundleInput, checkedLimit);
    const maskCount = plan.reduce((count, entry) => count + Number(entry.mask), 0);
    if (this.nextMaskGeneration > Number.MAX_SAFE_INTEGER - maskCount) {
      throw new Error('Mask resource generation exhausted.');
    }
    const staged: Array<{ layerId: string; source: Texture | null; mask: Texture | null }> = [];

    try {
      for (let index = 0; index < plan.length; index += 1) {
        const entry = plan[index]!;
        const snapshot = bundle.entries[index]!;
        const live = this.resources.get(entry.layerId);
        // Quarter turns intentionally replace WxH live textures with HxW
        // staged textures. Membership and mask presence must still be exact.
        if (!live || !!live.mask !== entry.mask) {
          throw new Error('Live document geometry resources changed before staged restore.');
        }
        let source: Texture | null = null;
        let mask: Texture | null = null;
        try {
          if (snapshot.source) {
            this.assertSnapshotFitsContext(snapshot.source);
            this.assertSnapshotStorageCompatible(snapshot.source, this.formats.internalFormat);
            source = this.createRestoredTexture(snapshot.source, this.formats.internalFormat, this.formats.type);
            restoreRawTextureSnapshot(this.gl, source, snapshot.source, 'resource-color', checkedLimit);
            const captured = captureRawTextureSnapshot(this.gl, source, 'resource-color', checkedLimit);
            try {
              if (!rawTextureSnapshotsEqual(snapshot.source, captured)) {
                throw new Error('Staged document geometry source readback did not match.');
              }
            } finally {
              captured.data.fill(0);
            }
          }
          if (snapshot.mask) {
            this.assertSnapshotFitsContext(snapshot.mask);
            this.assertSnapshotStorageCompatible(snapshot.mask, this.gl.RGBA8);
            mask = this.createRestoredTexture(snapshot.mask, this.gl.RGBA8, this.gl.UNSIGNED_BYTE);
            restoreRawTextureSnapshot(this.gl, mask, snapshot.mask, 'resource-mask', checkedLimit);
            const captured = captureRawTextureSnapshot(this.gl, mask, 'resource-mask', checkedLimit);
            try {
              if (!rawTextureSnapshotsEqual(snapshot.mask, captured)) {
                throw new Error('Staged document geometry mask readback did not match.');
              }
            } finally {
              captured.data.fill(0);
            }
          }
          staged.push({ layerId: entry.layerId, source, mask });
        } catch (error) {
          source?.destroy();
          mask?.destroy();
          throw error;
        }
      }
    } catch (error) {
      for (const entry of staged) { entry.source?.destroy(); entry.mask?.destroy(); }
      throw error;
    }

    const superseded: Texture[] = [];
    const nextResources = new Map(this.resources);
    const nextMaskGenerations = new Map(this.maskGenerations);
    let nextMaskGeneration = this.nextMaskGeneration;
    for (let index = 0; index < plan.length; index += 1) {
      const entry = plan[index]!;
      const next = staged[index]!;
      const live = this.resources.get(entry.layerId)!;
      if (next.source) superseded.push(live.texture);
      if (next.mask && live.mask) superseded.push(live.mask);
      nextResources.set(entry.layerId, {
        texture: next.source ?? live.texture,
        ...(entry.mask ? { mask: next.mask! } : live.mask ? { mask: live.mask } : {}),
      });
      if (entry.mask) {
        nextMaskGeneration += 1;
        nextMaskGenerations.set(entry.layerId, nextMaskGeneration);
      }
    }
    this.resources = nextResources;
    this.maskGenerations = nextMaskGenerations;
    this.nextMaskGeneration = nextMaskGeneration;
    for (const texture of superseded) {
      try { texture.destroy(); } catch { /* live pointers were already swapped atomically */ }
    }
    return plan.map((entry) => entry.layerId);
  }

  /**
   * Captures the complete retained resource map. Two checks bound the bytes:
   * before the first typed array is allocated, the floor (every texture in its
   * smallest checkpoint form) must fit, so a document that cannot fit
   * however it reads back fails without any readback; then the actual stored
   * total is checked after every texture, because whether colour downgrades to
   * 8-bit is only known once its bits are read. Either throws; nothing partial
   * is returned. The transient peak is the held total plus one texture's half
   * bits and their 8-bit copy.
   */
  captureSnapshot(maxBytes: number, options: { readonly residentOnly?: boolean } = {}): ResourceManagerSnapshot {
    if (this.pagedResources.size && !options.residentOnly) throw new Error('A resident-only checkpoint cannot cover paged photos.');
    const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
    this.residentSnapshotByteLength(checkedLimit);
    const resources: CheckpointLayerResourceSnapshot[] = [];
    let byteLength = 0;

    for (const [id, resource] of this.resources) {
      const source = captureCheckpointTextureSnapshot(this.gl, resource.texture, 'resource-color', checkedLimit);
      byteLength = addSnapshotByteLength(byteLength, source.data.byteLength, checkedLimit);
      const mask = resource.mask
        ? captureCheckpointTextureSnapshot(this.gl, resource.mask, 'resource-mask', checkedLimit)
        : null;
      if (mask) byteLength = addSnapshotByteLength(byteLength, mask.data.byteLength, checkedLimit);
      resources.push({ id, source, mask });
    }

    const selection = this.selection
      ? captureRawTextureSnapshot(this.gl, this.selection, 'selection-mask', checkedLimit)
      : null;
    if (selection) byteLength = addSnapshotByteLength(byteLength, selection.data.byteLength, checkedLimit);

    return {
      version: RESOURCE_MANAGER_SNAPSHOT_VERSION,
      byteLength,
      resources,
      selection,
    };
  }

  /**
   * Asynchronous PBO + fenceSync sibling of {@link captureSnapshot}. Verifies
   * that the resident resource map and texture generations did not change while
   * awaiting GPU fences or strip copies so stale partial snapshots never commit.
   */
  async captureSnapshotAsync(
    maxBytes: number,
    options: { readonly residentOnly?: boolean; readonly signal?: AbortSignal } = {},
  ): Promise<ResourceManagerSnapshot> {
    if (this.pagedResources.size && !options.residentOnly) throw new Error('A resident-only checkpoint cannot cover paged photos.');
    const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
    // Floor first, actual total per texture after (see captureSnapshot).
    this.residentSnapshotByteLength(checkedLimit);
    let byteLength = 0;

    const initialEntries: Array<{
      readonly id: string;
      readonly texture: Texture;
      readonly textureGen: number;
      readonly mask: Texture | undefined;
      readonly maskGen: number | undefined;
    }> = [];

    for (const [id, resource] of this.resources) {
      initialEntries.push({
        id,
        texture: resource.texture,
        textureGen: resource.texture.storageMutationGeneration,
        mask: resource.mask,
        maskGen: resource.mask?.storageMutationGeneration,
      });
    }

    const initialSelection = this.selection;
    const initialSelectionGen = initialSelection?.storageMutationGeneration;

    const stillMatches = () => {
      if (this.resources.size !== initialEntries.length || this.selection !== initialSelection) return false;
      if (initialSelection && initialSelection.storageMutationGeneration !== initialSelectionGen) return false;
      for (const entry of initialEntries) {
        const live = this.resources.get(entry.id);
        if (!live || live.texture !== entry.texture || live.mask !== entry.mask) return false;
        if (live.texture.storageMutationGeneration !== entry.textureGen) return false;
        if (live.mask && live.mask.storageMutationGeneration !== entry.maskGen) return false;
      }
      return true;
    };

    const resources: CheckpointLayerResourceSnapshot[] = [];
    for (const entry of initialEntries) {
      if (!stillMatches()) throw new Error('Resource map changed during async checkpoint capture.');
      const source = await captureCheckpointTextureSnapshotAsync(this.gl, entry.texture, 'resource-color', checkedLimit, options.signal);
      byteLength = addSnapshotByteLength(byteLength, source.data.byteLength, checkedLimit);
      if (!stillMatches()) throw new Error('Resource map changed during async checkpoint capture.');
      const mask = entry.mask
        ? await captureCheckpointTextureSnapshotAsync(this.gl, entry.mask, 'resource-mask', checkedLimit, options.signal)
        : null;
      if (mask) byteLength = addSnapshotByteLength(byteLength, mask.data.byteLength, checkedLimit);
      if (!stillMatches()) throw new Error('Resource map changed during async checkpoint capture.');
      resources.push({ id: entry.id, source, mask });
    }

    const selection = initialSelection
      ? await captureRawTextureSnapshotAsync(this.gl, initialSelection, 'selection-mask', checkedLimit, options.signal)
      : null;
    if (selection) byteLength = addSnapshotByteLength(byteLength, selection.data.byteLength, checkedLimit);
    if (!stillMatches()) throw new Error('Resource map changed during async checkpoint capture.');
    return { version: RESOURCE_MANAGER_SNAPSHOT_VERSION, byteLength, resources, selection };
  }

  /**
   * The resident textures a context checkpoint must hold, in snapshot order,
   * with the floor of the bytes a full snapshot of them holds (each in its
   * smallest form), or of the photo alone when {@link readPhotoLayerIds} names
   * it. Throws like {@link captureSnapshot} when even the floor exceeds
   * `maxBytes`; the capture must check the actual total itself.
   */
  residentCheckpointTargets(maxBytes: number): ResidentCheckpointTargets {
    const photoIds = this.readPhotoLayerIds ? new Set(this.readPhotoLayerIds()) : undefined;
    const byteLength = this.residentSnapshotByteLength(validateRawSnapshotByteLimit(maxBytes), photoIds);
    const resources = [...this.resources].map(([id, resource]) => ({ id, texture: resource.texture, mask: resource.mask }));
    return { byteLength, resources, selection: this.selection, ...(photoIds ? { photoIds, copiesNewestFirst: this.readCopiesNewestFirst?.() } : {}) };
  }

  /**
   * True while a step in History, or in the History of one photo, may still need a copy that did not come back.
   * {@link dispose} settles each one. A copy counts for every photo unless another one is known to own it; with `isKnown`
   * only for the photo known to own it.
   */
  hasLostCopies(documentId?: string, isKnown = false): boolean {
    if (this.lostCopies.size === 0 || documentId === undefined) return this.lostCopies.size > 0;
    if (isKnown) return this.documentResourceIds(documentId)?.some(id => this.lostCopies.has(id)) === true;
    const others = this.ownedByOthers(documentId);
    return [...this.lostCopies].some(id => !others.has(id));
  }

  forgetLostCopies(): void { this.lostCopies.clear(); }

  /**
   * Rebuilds all resources transactionally. Existing textures are retained
   * until every snapshot has validated and uploaded successfully. One layer of
   * a photo that cannot come back refuses the whole snapshot; a copy History
   * keeps (known by `photoIds`) is only noted as lost, see {@link hasLostCopies}.
   */
  restoreSnapshot(snapshot: ResourceManagerSnapshot, maxBytes: number): void {
    const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
    const photoIds = snapshot.photoIds && new Set(snapshot.photoIds);
    const isCopy = (id: string) => photoIds !== undefined && !photoIds.has(id);
    const lost = new Set(snapshot.leftOut);
    const usable = snapshot.resources.filter((resource) => {
      if (!isCopy(resource.id)) return true;
      try {
        checkpointLayerResourceSnapshotByteLength(resource, checkedLimit);
        this.assertLayerSnapshotRestorable(resource, true);
        return true;
      } catch {
        lost.add(resource.id);
        return false;
      }
    });
    // With a damaged copy left out the stored total says nothing; each entry that stays is still checked in full.
    assertValidResourceManagerSnapshot(usable.length === snapshot.resources.length ? snapshot : {
      ...snapshot, resources: usable, byteLength: usable.reduce((sum, { source, mask }) => sum + source.data.byteLength + (mask?.data.byteLength ?? 0), snapshot.selection?.data.byteLength ?? 0),
    }, checkedLimit);

    for (const resource of usable) {
      if (!isCopy(resource.id)) this.assertLayerSnapshotRestorable(resource);
    }

    if (snapshot.selection) {
      this.assertSnapshotFitsContext(snapshot.selection);
      this.assertSelectionSnapshotStorageCompatible(snapshot.selection);
    }

    const nextResources = new Map<string, LayerResources>();
    let nextSelection: Texture | null = null;

    try {
      // The photo first, so that no copy takes the last room on the card from it.
      for (const resource of usable) {
        if (!isCopy(resource.id)) nextResources.set(resource.id, this.createRestoredLayerResources(resource, checkedLimit));
      }

      if (snapshot.selection) {
        nextSelection = this.createRestoredSelectionTexture(snapshot.selection);
        restoreRawTextureSnapshot(
          this.gl,
          nextSelection,
          snapshot.selection,
          'selection-mask',
          checkedLimit,
        );
      }

      for (const resource of orderCopies(usable.filter(({ id }) => isCopy(id)), snapshot.copiesNewestFirst)) {
        try {
          nextResources.set(resource.id, this.createRestoredLayerResources(resource, checkedLimit));
        } catch (error) {
          if (this.gl.isContextLost()) throw error;
          lost.add(resource.id);
        }
      }
    } catch (error) {
      for (const resource of nextResources.values()) {
        resource.texture.destroy();
        resource.mask?.destroy();
      }

      nextSelection?.destroy();
      throw error;
    }

    this.disposeAll();
    this.lostCopies.clear();
    for (const id of lost) this.lostCopies.add(id);

    for (const { id } of usable) {
      const resource = nextResources.get(id);
      if (!resource) continue;
      this.resources.set(id, resource);
      if (resource.mask) this.bumpMaskGeneration(id);
    }

    this.selection = nextSelection;
    this.selectionUpload = null;
  }

  // ── 5. Release and Restore Helpers ─────────────────────────────────────────

  dispose(layerId: string, retainPageOwner = false, forRedo = false): void {
    if (!retainPageOwner) {
      this.lostCopies.delete(layerId);
      this.pageSourceRevisions.delete(layerId);
      for (const [documentId, ids] of this.documentPageResources) {
        const remaining = ids.filter(id => id !== layerId);
        if (remaining.length === 0) this.documentPageResources.delete(documentId);
        else if (remaining.length !== ids.length) this.documentPageResources.set(documentId, remaining);
      }
    }
    const backing = this.backingPages.get(layerId);
    this.backingPages.delete(layerId);
    if (backing) void backing.page.remove().catch(() => {});
    const page = this.pagedResources.get(layerId);
    this.pagedResources.delete(layerId);
    if (page) void page.remove().catch(() => {});
    const resource = this.resources.get(layerId);

    if (!resource) {
      return;
    }

    if (forRedo) {
      this.letGoOfSetAside();
      this.setAside = { id: layerId, resource };
    } else resource.texture.destroy();
    // The stamp outlives the resource on purpose: it is what proves to an
    // already-issued residency witness that this layer's mask was destroyed.
    // See the maskGenerations field for why it is not pruned here.
    if (resource.mask) this.bumpMaskGeneration(layerId);
    if (!forRedo) resource.mask?.destroy();
    this.resources.delete(layerId);
  }

  /** Puts a layer that was set aside for its Redo back as it was. Nothing could reach it meanwhile, so nothing is asked. */
  takeBack(layerId: string): boolean {
    const kept = this.setAside;
    if (kept?.id !== layerId || this.resources.has(layerId) || this.pagedResources.has(layerId) || this.gl.isContextLost()) return false;
    this.setAside = null;
    this.resources.set(layerId, kept.resource);
    if (kept.resource.mask) this.bumpMaskGeneration(layerId);
    return true;
  }

  /** Frees the layer that was set aside; with an id, only when it is that one. */
  letGoOfSetAside(layerId = this.setAside?.id): void {
    const kept = this.setAside;
    if (!kept || kept.id !== layerId) return;
    this.setAside = null;
    kept.resource.texture.destroy();
    kept.resource.mask?.destroy();
  }

  /** Counts all unique retained native textures, including non-document history IDs.
   * Format-based storage estimates exclude driver overhead and never expose resources. */
  allocationStats(): Readonly<{ textures: number; sourceBytes: number; maskBytes: number; selectionBytes: number; estimatedTextureBytes: number; unclassifiedTextures: number }> {
    const seen = new Set<Texture>(); let unclassifiedTextures = 0;
    const count = (texture: Texture | null | undefined): number => {
      if (!texture || seen.has(texture)) return 0; seen.add(texture);
      const format = texture.internalFormat;
      const bytes = format === this.gl.RGBA16F ? 8 : format === this.gl.RGBA8 ? 4 : format === this.gl.R16F ? 2 : format === this.gl.R8 ? 1 : 0;
      if (bytes === 0) unclassifiedTextures += 1;
      return texture.width * texture.height * bytes;
    };
    let sourceBytes = 0, maskBytes = 0;
    for (const resource of this.resources.values()) sourceBytes += count(resource.texture);
    for (const resource of this.resources.values()) maskBytes += count(resource.mask);
    sourceBytes += count(this.setAside?.resource.texture);
    maskBytes += count(this.setAside?.resource.mask);
    const selectionBytes = count(this.selection);
    return Object.freeze({ textures: seen.size, sourceBytes, maskBytes, selectionBytes, estimatedTextureBytes: sourceBytes + maskBytes + selectionBytes, unclassifiedTextures });
  }

  disposeAll(): void {
    this.letGoOfSetAside();
    for (const id of this.pagedResources.keys()) this.dispose(id);
    for (const layerId of this.resources.keys()) {
      this.dispose(layerId);
    }

    this.selection?.destroy();
    this.selection = null;
    this.selectionUpload = null;
  }

  /**
   * The fewest bytes a checkpoint of every resident texture and the selection
   * can hold: RGBA16F colour counted at its 4 B/px exact 8-bit form, everything
   * else at its stored size. Refuses a floor over the limit here, before the
   * first readback allocates; the capture checks the actual total as it reads.
   */
  private residentSnapshotByteLength(checkedLimit: number, photoIds?: ReadonlySet<string>): number {
    let byteLength = 0;

    for (const [id, resource] of this.resources) {
      if (photoIds && !photoIds.has(id)) continue;
      byteLength = addSnapshotByteLength(
        byteLength,
        checkpointTextureFloorByteLength(this.gl, resource.texture, checkedLimit, 'Layer resource'),
        checkedLimit,
      );

      if (resource.mask) {
        byteLength = addSnapshotByteLength(
          byteLength,
          checkpointTextureFloorByteLength(this.gl, resource.mask, checkedLimit, 'Layer mask'),
          checkedLimit,
        );
      }
    }

    if (this.selection) {
      byteLength = addSnapshotByteLength(
        byteLength,
        textureSnapshotByteLength(this.gl, this.selection, checkedLimit, 'Selection mask'),
        checkedLimit,
      );
    }

    return byteLength;
  }

  private bumpMaskGeneration(layerId: string): void {
    if (this.nextMaskGeneration >= Number.MAX_SAFE_INTEGER) throw new Error('Mask resource generation exhausted.');
    this.nextMaskGeneration += 1;
    this.maskGenerations.set(layerId, this.nextMaskGeneration);
  }

  private requireAgentDocumentGeometryResourceCodec(): AgentDocumentGeometryResourceCodec {
    if (!this.agentDocumentGeometryResourceCodec) {
      throw new Error('Agent document geometry resources have not been prepared.');
    }
    return this.agentDocumentGeometryResourceCodec;
  }

  private assertSnapshotFitsContext(snapshot: CheckpointTextureSnapshot): void {
    const maxTextureSize = this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;

    if (
      !Number.isFinite(maxTextureSize)
      || snapshot.width > maxTextureSize
      || snapshot.height > maxTextureSize
    ) {
      throw new Error(
        'Raw texture snapshot dimensions exceed this WebGL context\'s maximum texture size.',
      );
    }
  }

  private assertSnapshotStorageCompatible(snapshot: CheckpointTextureSnapshot, internalFormat: number): void {
    const storage = rawTextureStorageForInternalFormat(this.gl, internalFormat);

    if (!snapshotStorageFitsTarget(snapshot.storage, storage)) {
      throw new Error(
        'Raw texture snapshot precision is incompatible with this WebGL context; refusing a lossy restore.',
      );
    }
  }

  /** A History copy of a mask is an RGBA8 source without a mask of its own ({@link createMaskBackupTexture}). */
  private isMaskCopy({ source, mask }: LayerResourceSnapshot | CheckpointLayerResourceSnapshot): boolean {
    return !mask && snapshotStorageFitsTarget(source.storage, 'rgba8');
  }

  /**
   * A layer snapshot's source and mask must both fit this context and match its storage precision exactly. Only a copy in
   * History may be a mask copy: a layer of the photo in 8 bits on a 16-bit context would lose precision from then on.
   */
  private assertLayerSnapshotRestorable(snapshot: LayerResourceSnapshot | CheckpointLayerResourceSnapshot, isCopy = false): void {
    this.assertSnapshotFitsContext(snapshot.source);
    if (!isCopy || !this.isMaskCopy(snapshot)) this.assertSnapshotStorageCompatible(snapshot.source, this.formats.internalFormat);

    if (snapshot.mask) {
      this.assertSnapshotFitsContext(snapshot.mask);
      this.assertSnapshotStorageCompatible(snapshot.mask, this.gl.RGBA8);
    }
  }

  private assertSelectionSnapshotStorageCompatible(snapshot: RawTextureSnapshot): void {
    // Version-1 resource snapshots stored selections as RGBA8. Retain that
    // carrier verbatim on restore; the next live selection update migrates it
    // to the current single-channel format.
    if (snapshot.storage !== 'rgba8') {
      this.assertSnapshotStorageCompatible(snapshot, this.selectionInternalFormat());
    }
  }

  private createRestoredLayerResources(
    snapshot: LayerResourceSnapshot | CheckpointLayerResourceSnapshot,
    maxBytes: number,
  ): LayerResources {
    const texture = this.isMaskCopy(snapshot)
      ? this.createRgba8Texture(snapshot.source.width, snapshot.source.height)
      : this.createRestoredTexture(snapshot.source, this.formats.internalFormat, this.formats.type);
    let mask: Texture | undefined;

    try {
      restoreRawTextureSnapshot(this.gl, texture, snapshot.source, 'resource-color', maxBytes);

      if (snapshot.mask) {
        mask = this.createRestoredTexture(snapshot.mask, this.gl.RGBA8, this.gl.UNSIGNED_BYTE);
        restoreRawTextureSnapshot(this.gl, mask, snapshot.mask, 'resource-mask', maxBytes);
      }

      return mask ? { texture, mask } : { texture };
    } catch (error) {
      texture.destroy();
      mask?.destroy();
      throw error;
    }
  }

  /** The storage every layer mask, mask backup and legacy selection snapshot uses. */
  createRgba8Texture(width: number, height: number): Texture {
    return new Texture(this.gl, {
      width,
      height,
      internalFormat: this.gl.RGBA8,
      format: this.gl.RGBA,
      type: this.gl.UNSIGNED_BYTE,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
  }

  private createRestoredTexture(snapshot: CheckpointTextureSnapshot, internalFormat: number, type: number): Texture {
    return new Texture(this.gl, {
      width: snapshot.width,
      height: snapshot.height,
      internalFormat,
      format: this.gl.RGBA,
      type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
  }

  private selectionInternalFormat(): number {
    return this.formats.internalFormat === this.gl.RGBA16F ? this.gl.R16F : this.gl.R8;
  }

  private selectionTextureOptions(width: number, height: number) {
    const float = this.formats.internalFormat === this.gl.RGBA16F;
    return {
      width,
      height,
      internalFormat: float ? this.gl.R16F : this.gl.R8,
      format: this.gl.RED,
      type: float ? this.gl.HALF_FLOAT : this.gl.UNSIGNED_BYTE,
    };
  }

  private createRestoredSelectionTexture(snapshot: RawTextureSnapshot): Texture {
    if (snapshot.storage === 'rgba8') {
      return this.createRgba8Texture(snapshot.width, snapshot.height);
    }
    return new Texture(this.gl, {
      ...this.selectionTextureOptions(snapshot.width, snapshot.height),
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
  }

  private uploadSelection(texture: Texture, data: Float32Array, bounds: SelectionBounds | null | undefined): void {
    const { width, height } = texture;
    const next = bounds && data.length === width * height && isRasterWindow(bounds, width, height) ? bounds : null;
    const previous = this.selectionUpload;
    this.selectionUpload = null;
    const window = next && previous && previous.texture === texture
      && previous.generation === texture.storageMutationGeneration && !this.gl.isContextLost()
      ? unionWindow(previous.bounds, next)
      : null;
    const partial = window !== null && window.w * window.h < width * height;
    const float = texture.internalFormat === this.gl.R16F;
    const previousUnpackAlignment = this.gl.getParameter(this.gl.UNPACK_ALIGNMENT) as number;
    try {
      // Single-channel rows of odd width are not four-byte aligned.
      this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 1);
      if (partial) {
        // Texels outside both windows are zero before and after, so only the union changes.
        const { x, y, w, h } = window;
        if (float) texture.uploadSubPixels(x, y, w, h, float32ToHalfWindow(data, width, window), this.gl.RED, this.gl.HALF_FLOAT);
        else texture.uploadSubPixels(x, y, w, h, maskToR8Window(data, width, window), this.gl.RED, this.gl.UNSIGNED_BYTE);
      } else if (float) texture.uploadPixels(float32ToHalf(data), this.gl.RED, this.gl.HALF_FLOAT);
      else texture.uploadPixels(maskToR8(data), this.gl.RED, this.gl.UNSIGNED_BYTE);
    } finally {
      this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, previousUnpackAlignment);
    }
    if (next && !this.gl.isContextLost()) {
      this.selectionUpload = { texture, generation: texture.storageMutationGeneration, bounds: { ...next } };
    }
  }
}

// ── 6. Snapshot Validation ───────────────────────────────────────────────────

function textureSnapshotRoleForResource(isMask: boolean): RawTextureSnapshotRole {
  return isMask ? 'resource-mask' : 'resource-color';
}

function drawableSnapshotRole(kind: 'layer' | 'mask'): 'resource-mask' | 'resource-color' {
  return kind === 'mask' ? 'resource-mask' : 'resource-color';
}

function textureSnapshotByteLength(
  gl: Pick<WebGL2RenderingContext, 'R16F' | 'R8' | 'RGBA16F' | 'RGBA8'>,
  texture: Pick<Texture, 'height' | 'internalFormat' | 'width'>,
  maxBytes: number,
  label: string,
): number {
  return checkedRawTextureSnapshotByteLength(
    texture.width,
    texture.height,
    rawTextureStorageForInternalFormat(gl, texture.internalFormat),
    maxBytes,
    label,
  );
}

function assertAggregateSnapshotByteLength(byteLength: number, maxBytes: number): void {
  if (!Number.isSafeInteger(byteLength) || byteLength < 0 || byteLength > maxBytes) {
    throw new Error(
      'GPU resource snapshot requires '
        + byteLength.toLocaleString('en-US')
        + ' bytes; the configured limit is '
        + maxBytes.toLocaleString('en-US')
        + ' bytes.',
    );
  }
}

function addSnapshotByteLength(current: number, additional: number, maxBytes: number): number {
  const next = current + additional;
  assertAggregateSnapshotByteLength(next, maxBytes);
  return next;
}

function validateResourceId(id: string): void {
  if (typeof id !== 'string' || id.length === 0) {
    throw new Error('GPU resource snapshot ids must be non-empty strings.');
  }
}

export function layerResourceSnapshotByteLength(
  snapshot: LayerResourceSnapshot,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): number {
  const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
  validateResourceId(snapshot.id);
  assertValidRawTextureSnapshot(snapshot.source, textureSnapshotRoleForResource(false), checkedLimit);
  let byteLength = snapshot.source.data.byteLength;

  if (snapshot.mask) {
    assertValidRawTextureSnapshot(snapshot.mask, textureSnapshotRoleForResource(true), checkedLimit);
    byteLength = addSnapshotByteLength(byteLength, snapshot.mask.data.byteLength, checkedLimit);
  }

  assertAggregateSnapshotByteLength(byteLength, checkedLimit);
  return byteLength;
}

export function assertValidLayerResourceSnapshot(
  snapshot: LayerResourceSnapshot,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): void {
  layerResourceSnapshotByteLength(snapshot, maxBytes);
}

/** As {@link layerResourceSnapshotByteLength}, for a context checkpoint entry (half-bit colour allowed). */
export function checkpointLayerResourceSnapshotByteLength(
  snapshot: CheckpointLayerResourceSnapshot,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): number {
  const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
  validateResourceId(snapshot.id);
  assertValidCheckpointTextureSnapshot(snapshot.source, textureSnapshotRoleForResource(false), checkedLimit);
  let byteLength = snapshot.source.data.byteLength;

  if (snapshot.mask) {
    assertValidCheckpointTextureSnapshot(snapshot.mask, textureSnapshotRoleForResource(true), checkedLimit);
    byteLength = addSnapshotByteLength(byteLength, snapshot.mask.data.byteLength, checkedLimit);
  }

  assertAggregateSnapshotByteLength(byteLength, checkedLimit);
  return byteLength;
}

export function resourceManagerSnapshotByteLength(
  snapshot: ResourceManagerSnapshot,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): number {
  const checkedLimit = validateRawSnapshotByteLimit(maxBytes);

  if (snapshot.version !== RESOURCE_MANAGER_SNAPSHOT_VERSION) {
    throw new Error('Unsupported GPU resource snapshot version.');
  }

  const ids = new Set<string>();
  let byteLength = 0;

  for (const resource of snapshot.resources) {
    if (ids.has(resource.id)) {
      throw new Error('GPU resource snapshot contains duplicate resource id "' + resource.id + '".');
    }

    ids.add(resource.id);
    byteLength = addSnapshotByteLength(
      byteLength,
      checkpointLayerResourceSnapshotByteLength(resource, checkedLimit),
      checkedLimit,
    );
  }

  if (snapshot.selection) {
    assertValidRawTextureSnapshot(snapshot.selection, 'selection-mask', checkedLimit);
    byteLength = addSnapshotByteLength(byteLength, snapshot.selection.data.byteLength, checkedLimit);
  }

  if (snapshot.byteLength !== byteLength) {
    throw new Error('GPU resource snapshot byteLength does not match its retained pixel data.');
  }

  return byteLength;
}

export function assertValidResourceManagerSnapshot(
  snapshot: ResourceManagerSnapshot,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): void {
  resourceManagerSnapshotByteLength(snapshot, maxBytes);
}

function maskToR8(data: Float32Array): Uint8Array {
  const pixels = new Uint8Array(data.length);
  maskToR8Into(data, 0, data.length, pixels, 0);
  return pixels;
}

function maskToR8Into(data: Float32Array, start: number, count: number, out: Uint8Array, outOffset: number): void {
  for (let index = 0; index < count; index += 1) {
    // NaN survives min/max and stores as 0.
    out[outOffset + index] = Math.round(Math.min(1, Math.max(0, data[start + index] ?? 0)) * 255);
  }
}

/** `window` of a `rasterWidth`-wide mask as tightly packed R8 rows, converted like {@link maskToR8}. */
function maskToR8Window(data: Float32Array, rasterWidth: number, window: SelectionBounds): Uint8Array {
  const out = new Uint8Array(window.w * window.h);
  for (let row = 0; row < window.h; row += 1) {
    maskToR8Into(data, (window.y + row) * rasterWidth + window.x, window.w, out, row * window.w);
  }
  return out;
}

/** `window` of a `rasterWidth`-wide mask as tightly packed binary16 rows, converted like {@link float32ToHalf}. */
function float32ToHalfWindow(data: Float32Array, rasterWidth: number, window: SelectionBounds): Uint16Array {
  const out = new Uint16Array(window.w * window.h);
  for (let row = 0; row < window.h; row += 1) {
    float32ToHalfInto(data, (window.y + row) * rasterWidth + window.x, window.w, out, row * window.w);
  }
  return out;
}

/** True for an integer window wholly inside a `width` x `height` raster, with area. */
function isRasterWindow(window: SelectionBounds, width: number, height: number): boolean {
  const { x, y, w, h } = window;
  if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(w) || !Number.isInteger(h)) return false;
  return x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= width && y + h <= height;
}

function unionWindow(a: SelectionBounds, b: SelectionBounds): SelectionBounds {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

const LITTLE_ENDIAN_PACK = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
const MASK_BYTE_TO_RGBA32 = Uint32Array.from(
  { length: 256 },
  (_, value) => (0xff000000 | (value * 0x010101)) >>> 0,
);

function maskToRgba8(data: Float32Array, topDownWidth?: number): Uint8Array {
  const length = data.length;
  const pixels = new Uint8Array(length * 4);
  if (LITTLE_ENDIAN_PACK) {
    const pixels32 = new Uint32Array(pixels.buffer);
    if (topDownWidth === undefined) {
      for (let i = 0; i < length; i += 1) {
        const raw = data[i]!;
        if (raw <= 0) {
          pixels32[i] = 0xff000000;
        } else if (raw >= 1) {
          pixels32[i] = 0xffffffff;
        } else if (raw === raw) {
          pixels32[i] = MASK_BYTE_TO_RGBA32[Math.round(raw * 255)]!;
        } else {
          pixels32[i] = 0xff000000;
        }
      }
      return pixels;
    }
    const width = topDownWidth;
    const height = length / width;
    for (let row = 0; row < height; row += 1) {
      const sourceOffset = (height - row - 1) * width;
      const targetOffset = row * width;
      for (let column = 0; column < width; column += 1) {
        const raw = data[sourceOffset + column]!;
        if (raw <= 0) {
          pixels32[targetOffset + column] = 0xff000000;
        } else if (raw >= 1) {
          pixels32[targetOffset + column] = 0xffffffff;
        } else if (raw === raw) {
          pixels32[targetOffset + column] = MASK_BYTE_TO_RGBA32[Math.round(raw * 255)]!;
        } else {
          pixels32[targetOffset + column] = 0xff000000;
        }
      }
    }
    return pixels;
  }
  const width = topDownWidth ?? length;
  const height = topDownWidth ? length / topDownWidth : 1;
  for (let row = 0; row < height; row += 1) {
    const sourceOffset = (topDownWidth ? height - row - 1 : row) * width;
    const targetOffset = row * width;
    for (let column = 0; column < width; column += 1) {
      const value = Math.round(Math.min(1, Math.max(0, data[sourceOffset + column] ?? 0)) * 255);
      const offset = (targetOffset + column) * 4;
      pixels[offset] = value;
      pixels[offset + 1] = value;
      pixels[offset + 2] = value;
      pixels[offset + 3] = 255;
    }
  }
  return pixels;
}

const halfConversionScratch = new Float32Array(1);
const halfConversionBits = new Uint32Array(halfConversionScratch.buffer);

export function float32ToHalf(data: Float32Array): Uint16Array {
  const result = new Uint16Array(data.length);
  float32ToHalfInto(data, 0, data.length, result, 0);
  return result;
}

/** Converts `count` values of `data` from `start` into `out` from `outOffset`; zero-initialised `out` assumed. */
function float32ToHalfInto(data: Float32Array, start: number, count: number, out: Uint16Array, outOffset: number): void {
  const bitsView = new Uint32Array(data.buffer, data.byteOffset + start * 4, count);
  for (let offset = 0; offset < count; offset += 1) {
    const index = outOffset + offset;
    const bits = bitsView[offset] ?? 0;
    if (bits === 0) {
      continue;
    }
    if (bits === 0x3f800000) {
      out[index] = 0x3c00;
      continue;
    }
    const sign = (bits >>> 16) & 0x8000;
    const exponent = (bits >>> 23) & 0xff;
    const mantissa = bits & 0x7fffff;
    const halfExponent = exponent - 127 + 15;
    if (exponent === 0xff) {
      if (mantissa === 0) {
        out[index] = sign | 0x7c00;
      } else {
        halfConversionScratch[0] = data[start + offset] ?? 0;
        out[index] = ((halfConversionBits[0]! >>> 16) & 0x8000) | 0x7e00;
      }
    } else if (halfExponent >= 31) {
      out[index] = sign | 0x7c00;
    } else if (halfExponent <= 0) {
      if (halfExponent < -10) {
        out[index] = sign;
      } else {
        const shifted = mantissa | 0x800000;
        const shift = 14 - halfExponent;
        let halfMantissa = shifted >>> shift;
        const remainder = shifted & ((1 << shift) - 1);
        const halfway = 1 << (shift - 1);
        if (remainder > halfway || (remainder === halfway && (halfMantissa & 1) === 1)) {
          halfMantissa += 1;
        }
        out[index] = sign | halfMantissa;
      }
    } else {
      let halfMantissa = mantissa >>> 13;
      const remainder = mantissa & 0x1fff;
      if (remainder > 0x1000 || (remainder === 0x1000 && (halfMantissa & 1) === 1)) {
        halfMantissa += 1;
      }
      let roundedExponent = halfExponent;
      if (halfMantissa === 0x400) {
        halfMantissa = 0;
        roundedExponent += 1;
      }
      out[index] = roundedExponent >= 31
        ? sign | 0x7c00
        : sign | (roundedExponent << 10) | halfMantissa;
    }
  }
}
