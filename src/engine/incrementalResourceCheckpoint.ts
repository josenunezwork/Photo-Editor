/**
 * Incremental context-loss checkpoint.
 *
 * A full checkpoint reads every resident texture back from the GPU. This keeps
 * the last committed snapshot of each texture and, on the next capture, reads
 * only what changed: nothing for an untouched texture, one rectangle for a
 * texture whose every change since then reported its region, the whole texture
 * otherwise. The snapshot it returns must equal a full capture byte for byte.
 *
 * What proves a texture unchanged is the pair the crash-recovery writer already
 * relies on (`Compositor.getLayerPixelRevisionToken`): the same `Texture`
 * object with the same storage generation, under the same source revision. A
 * pixel write that advances neither would also go unseen by crash recovery.
 */

import {
  captureCheckpointTextureSnapshotAsync,
  captureRawTextureSnapshotAsync,
  checkpointTextureFloorByteLength,
  stageRawTextureSnapshotRegionAsync,
  type CheckpointTextureSnapshot,
  type RawTextureSnapshotRole,
} from './gl/rawTextureSnapshot';
import type { Texture } from './gl/texture';
import { whenGpuCaughtUp } from './gl/waitGpuFence';
import { orderCopies } from './historyCopyOrder';
import {
  RESOURCE_MANAGER_SNAPSHOT_VERSION,
  type CheckpointLayerResourceSnapshot,
  type ResourceManagerSnapshot,
} from './ResourceManager';

type DrawableKind = 'layer' | 'mask';
type CheckpointTexture = Pick<Texture, 'format' | 'handle' | 'height' | 'internalFormat' | 'type' | 'width' | 'storageMutationGeneration'>;

export interface CheckpointRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface ResidentCheckpointTargets {
  /**
   * The fewest bytes a full snapshot of these textures can hold (RGBA16F colour
   * at its exact 8-bit size); already checked against the caller's limit. The
   * capture checks the actual stored total, known only after readback.
   */
  readonly byteLength: number;
  readonly resources: ReadonlyArray<{
    readonly id: string;
    readonly texture: CheckpointTexture;
    readonly mask: CheckpointTexture | undefined;
  }>;
  readonly selection: CheckpointTexture | null;
  /** The layers of the open photos; every other resource is a copy History keeps. Absent when nobody can tell them apart. */
  readonly photoIds?: ReadonlySet<string>;
  /** The copies History is known to keep, those of the newest step first. */
  readonly copiesNewestFirst?: readonly string[];
}

/** What one capture cost, for measurement and tests. */
export interface IncrementalCheckpointStats {
  readonly bytesRead: number;
  readonly texturesKept: number;
  readonly texturesPatched: number;
  readonly texturesRead: number;
}

interface TextureWitness {
  readonly texture: CheckpointTexture;
  readonly generation: number;
  readonly width: number;
  readonly height: number;
}

interface CachedTexture<S extends CheckpointTextureSnapshot = CheckpointTextureSnapshot> {
  readonly witness: TextureWitness;
  readonly snapshot: S;
}

interface CachedResource {
  readonly revision: number;
  /** RGBA16F colour is held as native half bits, like a full checkpoint capture. */
  readonly source: CachedTexture;
  readonly mask: CachedTexture | null;
}

/**
 * What a capture learned about one resource's stored size, kept after a refusal
 * (which keeps no pixels) so an unchanged document is refused before readback.
 */
interface KnownSize {
  readonly revision: number;
  readonly source: TextureWitness;
  readonly mask: TextureWitness | null;
  readonly bytes: number;
}

/** A run of region-only revision bumps: `count` bumps starting at `baseRevision`, with their union per kind. */
interface RegionRun {
  baseRevision: number;
  count: number;
  layer: CheckpointRect | null;
  mask: CheckpointRect | null;
}

function unionRect(a: CheckpointRect | null, b: CheckpointRect): CheckpointRect {
  if (!a) return { x: b.x, y: b.y, w: b.w, h: b.h };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

function witnessOf(texture: CheckpointTexture): TextureWitness {
  return { texture, generation: texture.storageMutationGeneration, width: texture.width, height: texture.height };
}

function witnessHolds(witness: TextureWitness, texture: CheckpointTexture | undefined): boolean {
  return witness.texture === texture
    && texture.storageMutationGeneration === witness.generation
    && texture.width === witness.width
    && texture.height === witness.height;
}

export class IncrementalResourceCheckpoint {
  private cached = new Map<string, CachedResource>();
  private readonly regionRuns = new Map<string, RegionRun>();
  private readonly knownSizes = new Map<string, KnownSize>();

  /**
   * Records a revision bump that changed only `rect` (top-down source pixels)
   * of one drawable. `revisionBefore` is the revision the bump replaced: a run
   * continues only when it picks up exactly where the last recorded bump left
   * off, so any bump that reported no region in between ends the run and the
   * next capture reads the whole texture.
   */
  noteRegion(id: string, kind: DrawableKind, rect: CheckpointRect, revisionBefore: number): void {
    let run = this.regionRuns.get(id);
    if (!run || run.baseRevision + run.count !== revisionBefore) {
      run = { baseRevision: revisionBefore, count: 0, layer: null, mask: null };
      this.regionRuns.set(id, run);
    }
    run.count += 1;
    if (kind === 'mask') run.mask = unionRect(run.mask, rect);
    else run.layer = unionRect(run.layer, rect);
  }

  /**
   * Must be called whenever a resource's revision counter is reset or removed:
   * a restarted counter can climb back to a recorded run's end and make a
   * whole-texture change look like the tail of that run.
   */
  forget(id: string): void {
    this.regionRuns.delete(id);
    this.cached.delete(id);
    this.knownSizes.delete(id);
  }

  clear(): void {
    this.regionRuns.clear();
    this.cached.clear();
    this.knownSizes.clear();
  }

  /** Regions covering every change between `sinceRevision` and `currentRevision`, or null when one of them had no region. */
  private regionsSince(id: string, sinceRevision: number, currentRevision: number): RegionRun | null {
    const run = this.regionRuns.get(id);
    return run && run.baseRevision <= sinceRevision && run.baseRevision + run.count === currentRevision ? run : null;
  }

  /**
   * Captures `readTargets()` and returns a snapshot equal to a full capture.
   *
   * The returned snapshot shares its pixel arrays with this cache, and a later
   * call that patches a region rewrites them in place. Patches are read back
   * first and written only once every read, the byte limit and the unchanged
   * check have passed, so a call that throws (over the limit, a resource
   * changed while reads were pending, abort, context loss) leaves an earlier
   * result untouched and commits nothing.
   *
   * `onRewritePrevious` runs once, synchronously, just before those writes; it
   * also opts in to keeping this cache through a refusal (the caller then
   * still holds the same arrays as its last checkpoint). Without it a refusal
   * drops the cache, as a caller that already dropped its checkpoint expects.
   *
   * When the targets name their `photoIds`, a photo that fits is never refused
   * for its History: the photo goes first, then the copies from the newest back
   * while there is room, and the rest are named in `leftOut`. Without
   * `photoIds`, everything fits or nothing is kept.
   */
  async capture(
    gl: WebGL2RenderingContext,
    readTargets: () => ResidentCheckpointTargets,
    revisionOf: (id: string) => number,
    maxBytes: number,
    signal?: AbortSignal,
    onRewritePrevious?: () => void,
  ): Promise<{ readonly snapshot: ResourceManagerSnapshot; readonly stats: IncrementalCheckpointStats }> {
    // No capture rewrites the cache before it succeeds, so it still equals the last result:
    // kept when the caller keeps that result too, otherwise not held for nothing.
    const refuse = (error: Error): Error => {
      if (!onRewritePrevious) this.cached.clear();
      return error;
    };
    let targets: ResidentCheckpointTargets;
    try {
      targets = readTargets();
    } catch (error) {
      throw refuse(error as Error);
    }
    const { copiesNewestFirst, photoIds } = targets;
    const liveIds = new Set(targets.resources.map((resource) => resource.id));
    for (const id of [...this.cached.keys()]) {
      if (!liveIds.has(id)) this.cached.delete(id);
    }
    for (const id of [...this.regionRuns.keys()]) {
      if (!liveIds.has(id)) this.regionRuns.delete(id);
    }
    for (const id of [...this.knownSizes.keys()]) {
      if (!liveIds.has(id)) this.knownSizes.delete(id);
    }

    const started = targets.resources.map((resource) => ({
      id: resource.id,
      revision: revisionOf(resource.id),
      source: witnessOf(resource.texture),
      mask: resource.mask ? witnessOf(resource.mask) : null,
    }));
    const selectionWitness = targets.selection ? witnessOf(targets.selection) : null;
    const assertUnchanged = () => {
      const now = readTargets();
      let same = now.resources.length === started.length
        && (selectionWitness ? witnessHolds(selectionWitness, now.selection ?? undefined) : now.selection === null);
      for (let index = 0; same && index < started.length; index += 1) {
        const before = started[index]!;
        const live = now.resources[index]!;
        same = live.id === before.id
          && revisionOf(before.id) === before.revision
          && witnessHolds(before.source, live.texture)
          && (before.mask ? witnessHolds(before.mask, live.mask) : live.mask === undefined);
      }
      if (!same) throw new Error('Resource map changed during async checkpoint capture.');
    };

    let bytesRead = 0;
    let texturesKept = 0;
    let texturesPatched = 0;
    let texturesRead = 0;
    const patches: Array<() => void> = [];
    const refresh = async <S extends CheckpointTextureSnapshot>(
      texture: CheckpointTexture,
      role: RawTextureSnapshotRole,
      previous: CachedTexture<S> | null | undefined,
      revisionUnchanged: boolean,
      regions: RegionRun | null,
      kind: DrawableKind,
      read: () => Promise<S>,
    ): Promise<{ readonly cached: CachedTexture<S>; readonly bytes: number }> => {
      const witness = witnessOf(texture);
      if (previous && witnessHolds(previous.witness, texture)) {
        const rect = kind === 'mask' ? regions?.mask : regions?.layer;
        if (revisionUnchanged || (regions && !rect)) {
          texturesKept += 1;
          return { cached: previous, bytes: previous.snapshot.data.byteLength };
        }
        if (regions && rect) {
          await whenGpuCaughtUp(gl, signal);
          assertUnchanged();
          const staged = await stageRawTextureSnapshotRegionAsync(gl, texture, previous.snapshot, role, rect, signal);
          if (staged) patches.push(() => staged.apply());
          bytesRead += staged?.readBytes ?? 0;
          texturesPatched += 1;
          return { cached: previous, bytes: staged?.byteLength ?? previous.snapshot.data.byteLength };
        }
      }
      // The first question of a read would otherwise hold the page until the card has done everything before it.
      await whenGpuCaughtUp(gl, signal);
      assertUnchanged();
      const snapshot = await read();
      bytesRead += snapshot.data.byteLength;
      texturesRead += 1;
      return { cached: { witness, snapshot }, bytes: snapshot.data.byteLength };
    };

    const overLimit = (bytes: number) => new Error(
      'GPU resource snapshot requires at least '
        + bytes.toLocaleString('en-US')
        + ' bytes; the configured limit is '
        + maxBytes.toLocaleString('en-US')
        + ' bytes.',
    );
    // Before any readback: the stored sizes an earlier capture saw for resources that have not
    // changed since are a lower bound on this total, so a document an earlier capture refused
    // after readback, and that is still over, is refused here with no readback at all.
    let knownBytes = 0;
    const isPhoto = (id: string) => !photoIds || photoIds.has(id);
    for (let index = 0; index < started.length; index += 1) {
      const before = started[index]!;
      const target = targets.resources[index]!;
      const known = this.knownSizes.get(before.id);
      if (known && known.revision === before.revision && witnessHolds(known.source, target.texture)
        && (known.mask ? witnessHolds(known.mask, target.mask) : target.mask === undefined)) {
        if (isPhoto(before.id)) knownBytes += known.bytes;
      } else {
        this.knownSizes.delete(before.id);
      }
    }
    if (knownBytes > maxBytes) throw refuse(overLimit(knownBytes));

    // Actual stored bytes, checked as each texture lands: a colour texture that is not
    // exact 8-bit holds twice its floor, so the floor check alone does not bound the total.
    let byteLength = 0;
    const hold = (bytes: number) => {
      byteLength += bytes;
      if (byteLength > maxBytes) throw refuse(overLimit(byteLength));
    };
    const next = new Map<string, CachedResource>();
    const captured = new Map<string, CheckpointLayerResourceSnapshot>();
    const leftOut: string[] = [];
    const roomForCopies = maxBytes - (targets.selection ? checkpointTextureFloorByteLength(gl, targets.selection) : 0);
    const places = started.map(({ id }, index) => ({ id, index }));
    const copies = orderCopies(places.filter(({ id }) => !isPhoto(id)), copiesNewestFirst);
    for (const { index } of [...places.filter(({ id }) => isPhoto(id)), ...copies]) {
      const before = started[index]!;
      const target = targets.resources[index]!;
      const isCopy = !isPhoto(before.id);
      // An older copy is of no use without the newer ones: Undo passes those first.
      if (isCopy && (leftOut.length > 0 || byteLength + (this.knownSizes.get(before.id)?.bytes
        ?? checkpointTextureFloorByteLength(gl, target.texture) + (target.mask ? checkpointTextureFloorByteLength(gl, target.mask) : 0)) > roomForCopies)) {
        leftOut.push(before.id);
        continue;
      }
      const patchesBefore = patches.length;
      const previous = this.cached.get(before.id);
      const revisionUnchanged = previous?.revision === before.revision;
      const regions = previous && !revisionUnchanged
        ? this.regionsSince(before.id, previous.revision, before.revision)
        : null;
      assertUnchanged();
      const source = await refresh(target.texture, 'resource-color', previous?.source, revisionUnchanged, regions, 'layer',
        () => captureCheckpointTextureSnapshotAsync(gl, target.texture, 'resource-color', maxBytes, signal));
      assertUnchanged();
      const targetMask = target.mask;
      const mask = targetMask
        ? await refresh(targetMask, 'resource-mask', previous?.mask, revisionUnchanged, regions, 'mask',
          () => captureCheckpointTextureSnapshotAsync(gl, targetMask, 'resource-mask', maxBytes, signal))
        : null;
      const resourceBytes = source.bytes + (mask?.bytes ?? 0);
      this.knownSizes.set(before.id, {
        revision: before.revision,
        source: source.cached.witness,
        mask: mask?.cached.witness ?? null,
        bytes: resourceBytes,
      });
      if (isCopy && byteLength + resourceBytes > roomForCopies) {
        patches.length = patchesBefore;
        leftOut.push(before.id);
        continue;
      }
      hold(resourceBytes);
      assertUnchanged();
      next.set(before.id, { revision: before.revision, source: source.cached, mask: mask?.cached ?? null });
      captured.set(before.id, { id: before.id, source: source.cached.snapshot, mask: mask?.cached.snapshot ?? null });
    }
    const resources = started.flatMap(({ id }) => captured.get(id) ?? []);

    // The selection has no revision of its own, so it is read whole every time.
    const selection = targets.selection
      ? await captureRawTextureSnapshotAsync(gl, targets.selection, 'selection-mask', maxBytes, signal)
      : null;
    if (selection) {
      bytesRead += selection.data.byteLength;
      texturesRead += 1;
      hold(selection.data.byteLength);
    }
    assertUnchanged();

    // Every check has passed and nothing below can throw: only now is the previous result rewritten.
    if (patches.length > 0) {
      onRewritePrevious?.();
      for (const apply of patches) apply();
    }
    this.cached = next;
    // Every captured resource now matches its revision, so earlier runs are spent.
    this.regionRuns.clear();
    return {
      snapshot: { version: RESOURCE_MANAGER_SNAPSHOT_VERSION, byteLength, resources, selection, ...(photoIds ? { photoIds: [...photoIds], copiesNewestFirst: copies.map(({ id }) => id), leftOut } : {}) },
      stats: { bytesRead, texturesKept, texturesPatched, texturesRead },
    };
  }
}
