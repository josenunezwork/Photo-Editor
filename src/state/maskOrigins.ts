/**
 * Where each layer mask came from and which History entries wrote its pixels since. The document model holds a mask's
 * settings but not its pixels, so a mask painted over looks unchanged there; the canvas's own mask token does not.
 */
import type { Document } from '@/model/Document';
import type { Command } from './history';
import type { LayerResourceBridge } from './layerResourceBridge';

export interface MaskOrigin {
  readonly layerId: string;
  /** The document the mask was made on. The command's own Undo already holds it. */
  readonly before: Document;
  /** False when the area was reviewed elsewhere and is not `before.selection`. */
  readonly fromSelection: boolean;
}

type TokenReader = Pick<LayerResourceBridge, 'maskPixelToken'> | null;

const origins = new WeakMap<Command, MaskOrigin>();
const writes = new WeakMap<Command, ReadonlySet<string>>();
const tokens = new Map<string, string | null>();
let pending: MaskOrigin | null = null;

/** Called just before the command that gives `layerId` a mask of an area is published. */
export function noteMaskFromArea(origin: MaskOrigin): void {
  pending = origin;
}

const maskedIds = (document: Document | null): string[] => document?.layers.filter((layer) => layer.hasMask).map((layer) => layer.id) ?? [];

/** Called for every new History entry. A mask that is new without a noted area, or whose token cannot be read, counts as written. */
export function recordMaskWrites(command: Command, before: Document | null, after: Document | null, bridge: TokenReader): void {
  const had = new Set(maskedIds(before));
  const written = new Set<string>();
  const origin = pending;
  pending = null;
  for (const id of maskedIds(after)) {
    const token = bridge?.maskPixelToken?.(id) ?? null;
    if (!had.has(id) && origin?.layerId === id && origin.before === before) origins.set(command, origin);
    else if (!had.has(id) || token === null || tokens.get(id) !== token) written.add(id);
    tokens.set(id, token);
  }
  if (written.size > 0) writes.set(command, written);
}

/** Undo and Redo write masks too, but the entries they leave behind already say what they changed. */
export function refreshMaskTokens(document: Document | null, bridge: TokenReader): void {
  for (const id of maskedIds(document)) tokens.set(id, bridge?.maskPixelToken?.(id) ?? null);
}

export function maskOriginOf(command: Command): MaskOrigin | null {
  return origins.get(command) ?? null;
}

export function commandWroteMask(command: Command, layerId: string): boolean {
  return writes.get(command)?.has(layerId) ?? false;
}
