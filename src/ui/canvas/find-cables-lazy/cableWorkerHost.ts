import type { CableFind, CablePoint, CableSearch } from '@/lib/cables/findCables';
import type { CableHealPatch } from '@/lib/cables/removeCables';
import type { FoundFold } from '@/tools/paint/healAlong';
import type { HealRect } from '@/tools/paint/healRect';
import { runOverlayWorker } from '@/ui/canvas/pixelOps/findOverlayLayer';
import FindCablesWorker from './findCables.worker?worker';

export interface CableSelectionMaskTransfer { readonly rect: HealRect; readonly alpha: ArrayBuffer }
export interface ManualSnapChunkTransfer { readonly rect: HealRect; readonly pixels: ArrayBuffer; readonly points: readonly CablePoint[] }
/** A stroke of the Healing Brush, and the photo around it. */
interface FoldRequest { readonly width: number; readonly height: number; readonly pixels: ArrayBuffer; readonly way: readonly { readonly x: number; readonly y: number }[]; readonly radius: number }
export type CableWorkerRequest =
  | (FoldRequest & { readonly kind: 'fold' })
  | { readonly kind: 'find'; readonly width: number; readonly height: number; readonly pixels: ArrayBuffer }
  | { readonly kind: 'snap'; readonly id: string; readonly layerWidth: number; readonly layerHeight: number; readonly reachPx: number; readonly roughFallback: readonly CablePoint[]; readonly chunks: readonly ManualSnapChunkTransfer[] }
  | { readonly kind: 'remove'; readonly width: number; readonly height: number; readonly pixels: ArrayBuffer; readonly cables: readonly CableFind[]; readonly selectionMask: CableSelectionMaskTransfer | null };
export type CableWorkerResponse =
  | { readonly kind: 'found'; readonly search: CableSearch }
  | { readonly kind: 'snapped'; readonly find: CableFind | null }
  | { readonly kind: 'progress'; readonly fraction: number }
  | { readonly kind: 'removed'; readonly patches: readonly CableHealPatch[] }
  | { readonly kind: 'folded'; readonly fold: FoundFold | null }
  | { readonly kind: 'failed' };

const ask = <K extends 'found' | 'snapped' | 'removed' | 'folded'>(req: CableWorkerRequest, answer: K, transfers: Transferable[], signal: AbortSignal, onProgress?: (f: number) => void) =>
  runOverlayWorker<CableWorkerRequest, CableWorkerResponse, K>(() => new FindCablesWorker(), req, answer, transfers, signal, 'The cable finder worker did not finish.', onProgress);

/** Finds the paper fold or scratch along a stroke. This worker heals cables along their way with the same code; that of old photos has no room for it. */
export const findFoldInWorker = async (request: FoldRequest, signal: AbortSignal) =>
  (await ask({ kind: 'fold', ...request }, 'folded', [request.pixels], signal))?.fold ?? null;
export const searchForCables = async (width: number, height: number, pixels: ArrayBuffer, signal: AbortSignal) =>
  (await ask({ kind: 'find', width, height, pixels }, 'found', [pixels], signal))?.search ?? null;
export const snapManualCableInWorker = async (id: string, layerWidth: number, layerHeight: number, reachPx: number, roughFallback: readonly CablePoint[], chunks: readonly ManualSnapChunkTransfer[], signal: AbortSignal) =>
  (await ask({ kind: 'snap', id, layerWidth, layerHeight, reachPx, roughFallback, chunks }, 'snapped', chunks.map((c) => c.pixels), signal))?.find ?? null;
export const removeFoundCables = async (width: number, height: number, pixels: ArrayBuffer, cables: readonly CableFind[], selectionMask: CableSelectionMaskTransfer | null, signal: AbortSignal, onProgress: (f: number) => void) =>
  (await ask({ kind: 'remove', width, height, pixels, cables, selectionMask }, 'removed', selectionMask ? [pixels, selectionMask.alpha] : [pixels], signal, onProgress))?.patches ?? null;
