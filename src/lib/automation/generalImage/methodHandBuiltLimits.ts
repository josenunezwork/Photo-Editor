import { MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES } from '@/lib/library/projectDocumentAccess';
import type { Size } from '@/lib/marketplace/types';

export const HAND_BUILT_MIN_MARGIN = 0.05;
export const HAND_BUILT_MAX_MARGIN = 0.45;
export const HAND_BUILT_MAX_EDGE = 16384; // The method recipe protocol caps each edge independently.

export function validHandBuiltEdge(edge: number): boolean {
  return Number.isSafeInteger(edge) && edge >= 1 && edge <= HAND_BUILT_MAX_EDGE;
}

export function handBuiltSizeIssue({ width, height }: Size): 'edge' | 'area' | null {
  if (!validHandBuiltEdge(width) || !validHandBuiltEdge(height)) return 'edge';
  // The RGBA background and composite alone need eight bytes per output pixel.
  return width * height * 8 >= MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES ? 'area' : null;
}

export function validHandBuiltBackground(background: string): boolean {
  return /^#[a-f0-9]{6}$/i.test(background);
}
