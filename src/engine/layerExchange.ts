import type { CompositorReadback } from './CompositorReadback';
import type { RegionRect } from './compositeDirtyRegion';
import { glWorkAccepted } from './gl/glErrorPolicy';
import type { Texture } from './gl/texture';
import { sameStorage, type ResourceManager } from './ResourceManager';

export interface KnownPixelBounds { texture: Texture; revision: number; generation: number; box: RegionRect | null }

export interface LayerExchangeHost {
  readonly gl: WebGL2RenderingContext;
  readonly resources: ResourceManager;
  readonly readback: CompositorReadback;
  readonly pixelBounds: Map<string, KnownPixelBounds>;
  /** Disposed, or without its graphics context. */
  gone(): boolean;
  copyTexture(source: Texture, destination: Texture): void;
  /** Gives the copies that are still filled from the layer their pixels before it changes: all, or only those of a brush stroke. */
  completeCopies(layerId: string, which?: 'stroke'): void;
  /** From here on `copyId` is filled from the layer: before the layer changes, or when somebody asks for the copy. */
  fillOnDemand(copyId: string, layerId: string): void;
  /** Fills a copy now. Throws when the graphics card refuses; the copy then stays on demand. */
  fill(copyId: string): void;
  /** The copy an Undo or Redo here left to be filled from the layer; there is never more than one. */
  filledFrom(layerId: string): string | undefined;
  noLongerFilled(copyId: string): void;
  /** How `copyId` is filled: not on demand, by a brush stroke, or by an Undo or Redo here. */
  filledBy(copyId: string): 'stroke' | 'step' | null;
  whenIdle(): Promise<void>;
  sourceRevision(id: string): number;
  bumpSourceRevision(id: string): void;
}

/**
 * Whole-layer edits, Undo and Redo without a wait for the graphics card: the layer and a copy that was checked behind a
 * fence exchange their textures. Nothing is copied, asked or read at the moment the step lands.
 */
export class LayerExchange {
  constructor(private readonly host: LayerExchangeHost) {}

  /** `finalId` holds a checked result: `backupId` gets the same, checked bit for bit against it, for the layer to take. */
  async readyCopy(finalId: string, backupId: string, visible: RegionRect | null, signal?: AbortSignal): Promise<boolean> {
    const { host } = this;
    try {
      await host.readback.bitExactCheckReady(signal);
      const final = host.resources.getTexture(finalId);
      if (!final || signal?.aborted || host.gone()) return false;
      if (!glWorkAccepted(host.gl, () => { host.copyTexture(final, host.resources.ensureLayerTexture(backupId, final.width, final.height)); })) return false;
      host.bumpSourceRevision(backupId);
      const next = host.resources.getTexture(backupId);
      if (!next || !(await host.readback.texturesMatchBitExactAsync(final, next)) || signal?.aborted || host.gone()) return false;
      for (const id of [backupId, finalId]) this.noteBounds(id, visible);
      return true;
    } catch {
      return false;
    }
  }

  /** The layer and one of its copies exchange their pixels, and what is known of where those are visible. */
  exchange(layerId: string, copyId: string): boolean {
    const { host } = this, { resources } = host;
    const layer = resources.textureAsItIs(layerId), copy = resources.textureAsItIs(copyId);
    if (host.gone() || layerId === copyId || !layer || !copy || !sameStorage(layer, copy)) return false;
    if (host.filledBy(copyId)) host.fill(copyId);
    host.completeCopies(layerId);
    return this.swap(layerId, copyId);
  }

  /**
   * Undo and Redo: the layer takes the kept copy itself, so there is nothing to copy or check, and the copy is made again
   * from it on the texture the layer had, once the card is idle. Null when this cannot be done; nothing has changed then.
   */
  takeKept(copyId: string, layerId: string): boolean | null {
    const { host } = this, { resources } = host;
    if (!host.readback || copyId === layerId || host.gone() || resources.isLayerResourcePaged(copyId) || resources.isLayerResourcePaged(layerId)
      || host.filledBy(copyId) === 'stroke') return null;
    // Still filled from this very layer: the layer has not changed since it took this copy.
    if (host.filledFrom(layerId) === copyId) return true;
    if (host.filledBy(copyId)) host.fill(copyId);
    const kept = resources.textureAsItIs(copyId), replaced = resources.textureAsItIs(layerId);
    if (!kept || !replaced || !sameStorage(kept, replaced)) return null;
    // Pressed again before the last copy was made: that copy takes the pixels the layer has, so no press waits or is refused.
    this.leaveToCopy(layerId);
    if (!this.swap(layerId, copyId, copyId)) return null;
    host.fillOnDemand(copyId, layerId);
    const known = host.pixelBounds.get(layerId);
    if (known) this.noteBounds(copyId, known.box);
    void this.makeCopyAgain(copyId, layerId);
    return true;
  }

  /** The copy that is filled from this layer takes the layer's own pixels. The layer must be replaced or let go right after. */
  leaveToCopy(layerId: string): void {
    const { host } = this;
    host.completeCopies(layerId, 'stroke');
    const copyId = host.filledFrom(layerId);
    if (copyId === undefined || host.gone()) return;
    host.noLongerFilled(copyId);
    this.swap(layerId, copyId, copyId);
  }

  /** `heldId` is held for History: the same picture as before, so nobody who counts its changes may see one. */
  private swap(layerId: string, copyId: string, heldId?: string): boolean {
    const { host } = this, ids = [layerId, copyId] as const;
    const boxes = ids.map(id => {
      const known = host.pixelBounds.get(id), texture = host.resources.textureAsItIs(id);
      return known && texture && known.texture === texture && known.revision === host.sourceRevision(id)
        && known.generation === texture.storageMutationGeneration ? known.box : undefined;
    });
    if (!host.resources.exchangeLayerTextures(layerId, copyId, heldId)) return false;
    for (const [at, id] of ids.entries()) {
      if (id !== heldId) host.bumpSourceRevision(id);
      const box = boxes[1 - at];
      if (box === undefined) host.pixelBounds.delete(id);
      else this.noteBounds(id, box);
    }
    return true;
  }

  private async makeCopyAgain(copyId: string, layerId: string): Promise<void> {
    const { host } = this, { resources } = host, revision = host.sourceRevision(layerId);
    const kept = resources.textureAsItIs(layerId)!, copy = resources.textureAsItIs(copyId)!;
    const current = () => !host.gone() && resources.textureAsItIs(layerId) === kept && host.sourceRevision(layerId) === revision
      && resources.textureAsItIs(copyId) === copy;
    await host.whenIdle();
    if (!current() || host.filledBy(copyId) !== 'step') return;
    try {
      host.fill(copyId);
      if (await host.readback.texturesMatchBitExactAsync(kept, copy) || !current()) return;
      // It did not come out right, or could not be compared: made once more, and whoever has begun to read it starts again.
      host.fillOnDemand(copyId, layerId);
      host.fill(copyId);
      resources.renewResource(copyId);
      host.bumpSourceRevision(copyId);
    } catch { /* The card has no room just now: the copy stays on demand. */ }
  }

  private noteBounds(id: string, box: RegionRect | null): void {
    const { host } = this;
    const texture = host.resources.textureAsItIs(id)!;
    host.pixelBounds.set(id, { texture, revision: host.sourceRevision(id), generation: texture.storageMutationGeneration, box });
  }
}
