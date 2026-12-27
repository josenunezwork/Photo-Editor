/**
 * `openDocument()` / `photoPixels(maxEdge)`: what is open, read from the document itself, so that a check of an edit
 * (`scripts/agent-exam/`) never has to believe the report of whoever made the edit. Reads only.
 */
import { useEditorStore } from '@/state/editorStore';

import type { DriverPart, DriverPhotoPixels } from '@/driver/driverApi';
import { requireCanvasActions } from './navigate.part';

function base64(bytes: Uint8Array | Uint8ClampedArray): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

/** Mean of the selection in each of 16 by 16 fields, row by row from the top left. */
function selectionFields(selection: { readonly width: number; readonly height: number; readonly data: Float32Array }): number[] {
  const sums = new Float64Array(256), counts = new Float64Array(256);
  for (let y = 0; y < selection.height; y += 1) {
    for (let x = 0; x < selection.width; x += 1) {
      const field = Math.floor((y * 16) / selection.height) * 16 + Math.floor((x * 16) / selection.width);
      sums[field]! += selection.data[y * selection.width + x]!;
      counts[field]! += 1;
    }
  }
  return Array.from(sums, (sum, field) => (counts[field]! > 0 ? sum / counts[field]! : 0));
}

function photoPixels(maxEdge: number): DriverPhotoPixels | null {
  const pixels = requireCanvasActions().sampleMergedPixels(maxEdge);
  return pixels && { width: pixels.width, height: pixels.height, rgba: base64(pixels.data) };
}

const part: DriverPart = {
  name: 'openDocument',
  install: () => ({
    openDocument: () => {
      const { document, history, activeTool } = useEditorStore.getState();
      if (!document) return null;
      const { selection } = document;
      return {
        id: document.id,
        name: document.name,
        width: document.width,
        height: document.height,
        revision: document.revision,
        activeTool,
        activeLayerId: document.activeLayerId,
        guides: structuredClone(document.guides),
        layers: structuredClone(document.layers),
        selection: selection && { bounds: selection.bounds, feather: selection.feather, fields: selectionFields(selection) },
        undo: history.undoStack.map((step) => step.label),
        redo: history.redoStack.map((step) => step.label),
      };
    },
    photoPixels,
  }),
};
export default part;
