/**
 * The layer whose row the pointer rests on in Layers, for the outline on the photo. A plain variable, not store
 * state: the canvas overlay reads it once a frame, and a pointer crossing the list must not render anything.
 */
let pointedLayerId: string | null = null;

export function readPointedLayerRow(): string | null {
  return pointedLayerId;
}

export function setPointedLayerRow(layerId: string | null): void {
  pointedLayerId = layerId;
}
