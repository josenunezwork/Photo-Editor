import { useEffect, useRef, useState } from 'react';

import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
// Type-only: a value import from `project-methods-lazy/` would pull that on-demand folder into this chunk.
import type { RgbaPixels } from '@/ui/projects/project-methods-lazy/RgbaView';
import type { CatalogueCheckEntry } from './useCatalogueCheckQueue';

/** The draft's display size: small enough that a handful of them cost little, big enough to judge at strip size. */
export const DRAFT_EDGE = 360;
/** Drafts kept at once: the shown photo, the three read ahead, and two just left behind. */
export const DRAFT_CACHE_LIMIT = 6;

/**
 * A box-averaged display copy, byte-equal to `downscaleRgba` in `project-methods-lazy/RgbaView` (a test pins
 * that). Kept here because this hook ships with the install, and importing the lazy folder's copy pinned that
 * folder into it.
 */
export function downscaleDraftRgba(pixels: RgbaPixels, maxEdge: number): RgbaPixels {
  const scale = Math.min(1, maxEdge / Math.max(pixels.width, pixels.height));
  const width = Math.max(1, Math.round(pixels.width * scale)), height = Math.max(1, Math.round(pixels.height * scale));
  if (width === pixels.width && height === pixels.height) return pixels;
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.floor(x * pixels.width / width), x1 = Math.max(x0 + 1, Math.floor((x + 1) * pixels.width / width));
    const y0 = Math.floor(y * pixels.height / height), y1 = Math.max(y0 + 1, Math.floor((y + 1) * pixels.height / height));
    const sum = [0, 0, 0, 0];
    for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) for (let c = 0; c < 4; c++) sum[c]! += pixels.rgba[(sy * pixels.width + sx) * 4 + c]!;
    const count = (x1 - x0) * (y1 - y0);
    for (let c = 0; c < 4; c++) out[(y * width + x) * 4 + c] = Math.round(sum[c]! / count);
  }
  return { width, height, rgba: out };
}

export interface CatalogueCheckDraft {
  /** The downscaled draft, once read. */
  readonly pixels: RgbaPixels | null;
  /** The run left a draft for this photo and reading it has not failed, so the strip keeps a place for it. */
  readonly expected: boolean;
}

/**
 * The photos worth reading ahead for the one shown: the next two and the previous one among photos that have a draft,
 * wrapping like the strip's own arrows. Ordinals, nearest first.
 */
export function catalogueCheckDraftNeighbours(entries: readonly CatalogueCheckEntry[], shownIndex: number): number[] {
  if (shownIndex < 0 || shownIndex >= entries.length) return [];
  const count = entries.length;
  const at = (offset: number) => entries[((shownIndex + offset) % count + count) % count]!;
  const next: number[] = [];
  for (let offset = 1; offset < count && next.length < 2; offset++) {
    const item = at(offset);
    if (item.row.hasCandidate) next.push(item.row.ordinal);
  }
  for (let offset = 1; offset < count; offset++) {
    const item = at(-offset);
    if (!item.row.hasCandidate) continue;
    if (!next.includes(item.row.ordinal)) next.push(item.row.ordinal);
    break;
  }
  return next;
}

/** Downscaled drafts for one job, least recently shown dropped first. Never holds a full-size preview. */
export class CatalogueCheckDraftCache {
  private readonly pixels = new Map<number, RgbaPixels>();
  /** Ordinals whose read failed or found no preview: never read again, shown as the original alone. */
  readonly failed = new Set<number>();
  /** Ordinals with a read under way, so a second one never starts. */
  readonly reading = new Set<number>();
  /** Bumped by `clear`, so a read that started before it lands nowhere. */
  generation = 0;

  constructor(readonly jobId: string, readonly limit = DRAFT_CACHE_LIMIT) {}

  get size() { return this.pixels.size; }
  get(ordinal: number) { return this.pixels.get(ordinal) ?? null; }
  has(ordinal: number) { return this.pixels.has(ordinal); }
  /** The shown photo becomes the most recent, so it is the last to go. */
  touch(ordinal: number) {
    const pixels = this.pixels.get(ordinal);
    if (!pixels) return;
    this.pixels.delete(ordinal);
    this.pixels.set(ordinal, pixels);
  }
  put(ordinal: number, pixels: RgbaPixels, keep: number | null) {
    this.pixels.delete(ordinal);
    this.pixels.set(ordinal, pixels);
    for (const oldest of this.pixels.keys()) {
      if (this.pixels.size <= this.limit) break;
      if (oldest !== keep) this.pixels.delete(oldest);
    }
  }
  clear() {
    this.pixels.clear();
    this.failed.clear();
    this.reading.clear();
    this.generation++;
  }
}

/**
 * The run's own unfinished result for the shown photo, when it left one, read ahead for its neighbours so stepping
 * through the strip shows it at once. The shown photo is read first, the neighbours after it, one at a time; the run
 * is over, so reading slows nothing. A late result for a photo no longer near the shown one is dropped, not kept.
 */
export function useCatalogueCheckDraft(jobId: string, entries: readonly CatalogueCheckEntry[] | null, entry: CatalogueCheckEntry | null): CatalogueCheckDraft {
  const store = useRef<CatalogueCheckDraftCache | null>(null);
  // A different job's drafts are never shown: its cache goes with it, and its late reads land on the old one.
  if (store.current?.jobId !== jobId) store.current = new CatalogueCheckDraftCache(jobId);
  const cache = store.current;
  const [, setVersion] = useState(0);
  const ordinal = entry?.row.hasCandidate ? entry.row.ordinal : null;
  const index = entry && entries ? entries.indexOf(entry) : -1;
  const neighbourKey = entries && index >= 0 ? catalogueCheckDraftNeighbours(entries, index).join(',') : '';
  const wanted = useRef<ReadonlySet<number>>(new Set());
  const shown = useRef<number | null>(null);

  useEffect(() => () => cache.clear(), [cache]);
  useEffect(() => {
    const neighbours = neighbourKey ? neighbourKey.split(',').map(Number) : [];
    const order = ordinal === null ? neighbours : [ordinal, ...neighbours.filter(item => item !== ordinal)];
    wanted.current = new Set(order);
    shown.current = ordinal;
    if (ordinal !== null) cache.touch(ordinal);
    let active = true;
    const read = async (item: number) => {
      if (cache.has(item) || cache.failed.has(item) || cache.reading.has(item)) return;
      const generation = cache.generation;
      cache.reading.add(item);
      let pixels = null as RgbaPixels | null;
      try {
        const preview = (await automationJobsDatabase.readMethodCandidate(cache.jobId, item))?.candidate.preview;
        if (preview) pixels = downscaleDraftRgba(preview, DRAFT_EDGE);
      } catch { pixels = null; }
      if (cache.generation !== generation || store.current !== cache) return;
      cache.reading.delete(item);
      if (!pixels) cache.failed.add(item);
      else if (wanted.current.has(item)) cache.put(item, pixels, shown.current);
      else return;
      setVersion(version => version + 1);
    };
    // Kept or failed photos are skipped at once, so a quick key press still starts the next read in this effect.
    const todo = order.filter(item => !cache.has(item) && !cache.failed.has(item) && !cache.reading.has(item));
    void (async () => {
      for (const item of todo) {
        if (!active) return;
        await read(item);
      }
    })();
    return () => { active = false; };
  }, [cache, neighbourKey, ordinal]);

  return { pixels: ordinal === null ? null : cache.get(ordinal), expected: ordinal !== null && !cache.failed.has(ordinal) };
}
