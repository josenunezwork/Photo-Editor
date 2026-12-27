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
  /** Gives copies that are still filled on demand their pixels before either id changes. */
  completeCopies(layerId: string, copyId: string): void;
  /** From here on `copyId` is filled from the layer: a part before the layer changes there, the rest when it is asked for. */
  fillOnDemand(copyId: string, layerId: string): void;
  /** How `copyId` is filled: not on demand, by a brush stroke, or by an Undo or Redo here. */
  filledBy(copyId: string): 'stroke' | 'step' | null;
  whenIdle(): Promise<void>;
  sourceRevision(id: string): number;
  bumpSourceRevision(id: string): void;
  dispose(id: string): void;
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
  exchange(layerId: string, copyId: string, heldId?: string): boolean {
    const { host } = this;
    if (host.gone()) return false;
    host.completeCopies(layerId, copyId);
    const ids = [layerId, copyId] as const;
    const boxes = ids.map(id => {
      const known = host.pixelBounds.get(id), texture = host.resources.getTexture(id);
      return known && texture && known.texture === texture && known.revision === host.sourceRevision(id)
        && known.generation === texture.storageMutationGeneration ? known.box : undefined;
    });
    if (!host.resources.exchangeLayerTextures(layerId, copyId, heldId)) return false;
    for (const [at, id] of ids.entries()) {
      // What is held for History is the same picture as before, so nobody who counts its changes may see one.
      if (id !== heldId) host.bumpSourceRevision(id);
      const box = boxes[1 - at];
      if (box === undefined) host.pixelBounds.delete(id);
      else this.noteBounds(id, box);
    }
    return true;
  }

  /**
   * Undo and Redo: the layer takes the kept copy itself, so there is nothing to copy or check, and the copy is made again
   * from it on the texture the layer had, once the card is idle. Null when this cannot be done; nothing has changed then.
   */
  takeKept(copyId: string, layerId: string): boolean | null {
    const { host } = this;
    if (!host.readback || copyId === layerId || host.filledBy(copyId) === 'stroke') return null;
    const kept = host.resources.getTexture(copyId), replaced = host.resources.getTexture(layerId);
    if (!kept || !replaced || !sameStorage(kept, replaced) || !this.exchange(layerId, copyId, copyId)) return null;
    host.fillOnDemand(copyId, layerId);
    const known = host.pixelBounds.get(layerId);
    if (known) this.noteBounds(copyId, known.box);
    void this.makeCopyAgain(copyId, layerId, kept, replaced);
    return true;
  }

  private async makeCopyAgain(copyId: string, layerId: string, kept: Texture, copy: Texture): Promise<void> {
    const { host } = this, revision = host.sourceRevision(layerId);
    const current = () => !host.gone() && !host.resources.isLayerResourcePaged(layerId) && !host.resources.isLayerResourcePaged(copyId)
      && host.resources.getTexture(layerId) === kept && host.sourceRevision(layerId) === revision && host.resources.getTexture(copyId) === copy;
    await host.whenIdle();
    if (!current() || host.filledBy(copyId) !== 'step') return;
    host.completeCopies(layerId, copyId);
    // A copy that did not come out right is made once more, and let go when that fails too: its step then says it cannot be done.
    if (!current() || await host.readback.texturesMatchBitExactAsync(kept, copy) || !current()) return;
    host.fillOnDemand(copyId, layerId);
    host.completeCopies(layerId, copyId);
    if (current() && !await host.readback.texturesMatchBitExactAsync(kept, copy) && current()) host.dispose(copyId);
  }

  private noteBounds(id: string, box: RegionRect | null): void {
    const { host } = this;
    const texture = host.resources.getTexture(id)!;
    host.pixelBounds.set(id, { texture, revision: host.sourceRevision(id), generation: texture.storageMutationGeneration, box });
  }
}
