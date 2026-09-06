import { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';
import { projectLookRehearsalTileSizeV1 } from '@/lib/automation/agent/project/agentProjectRehearsal';
import {
  createProjectLookRehearsalHostV1,
  type ProjectLookRehearsalHostV1,
  type ProjectLookRehearsalSourceV1,
} from './agentProjectRehearsalHost';

/** A bounded point sample preserves straight-alpha bytes; the actual nodes run in GL. */
export function projectSeriesRehearsalSampleV1(source: ProjectLookRehearsalSourceV1): ProjectLookRehearsalSourceV1 {
  if (!Number.isSafeInteger(source.width) || !Number.isSafeInteger(source.height)
    || source.width < 1 || source.height < 1 || source.data.byteLength !== source.width * source.height * 4) {
    throw new Error('Invalid rehearsal source.');
  }
  const { width, height } = projectLookRehearsalTileSizeV1(source.width, source.height);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(source.height - 1, Math.floor((y + 0.5) * source.height / height));
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(source.width - 1, Math.floor((x + 0.5) * source.width / width));
      const from = (sourceY * source.width + sourceX) * 4;
      const to = (y * width + x) * 4;
      data[to] = source.data[from]; data[to + 1] = source.data[from + 1];
      data[to + 2] = source.data[from + 2]; data[to + 3] = source.data[from + 3];
    }
  }
  return { width, height, data };
}

/** First-use only. Never installs a document in the editor or writes the Library. */
export function createProjectSeriesRehearsalHostV1(): ProjectLookRehearsalHostV1 {
  let compositor: Compositor | null = null;
  let rasterId: string | null = null;
  return createProjectLookRehearsalHostV1({
    createCompositor: () => {
      try { compositor = new Compositor(document.createElement('canvas')); }
      catch { return null; }
      const owned = compositor;
      return {
        renderTile: (tile) => owned.readCompositePixelsSrgb(tile),
        isContextLost: () => owned.isContextLost(),
        dispose: () => { owned.dispose(); compositor = null; rasterId = null; },
      };
    },
    loadComposite: loadProjectDocumentComposite,
    createTileDocument: (source, title) => {
      if (!compositor) throw new Error('Rehearsal compositor unavailable.');
      if (rasterId) compositor.disposeLayerResource(rasterId);
      rasterId = null;
      const sample = projectSeriesRehearsalSampleV1(source);
      const tile = createBlankDocument(sample.width, sample.height, title);
      const layer = tile.layers[0];
      if (!layer || !compositor.installLayerPixelsChecked(layer, sample.width, sample.height, sample.data)) {
        throw new Error('Rehearsal resource unavailable.');
      }
      rasterId = layer.id;
      return tile;
    },
    encodeTileUrl: async (pixels) => URL.createObjectURL(new Blob([new Uint8Array(encodeRgba8Png(pixels))], { type: 'image/png' })),
    revokeUrl: (url) => URL.revokeObjectURL(url),
    scheduleIdle: (callback) => {
      if (typeof window.requestIdleCallback === 'function') {
        const id = window.requestIdleCallback(callback);
        return () => window.cancelIdleCallback(id);
      }
      const id = window.requestAnimationFrame(callback);
      return () => window.cancelAnimationFrame(id);
    },
  });
}

/** Read one immutable saved version for human comparison, without opening or changing it. */
export async function loadProjectSeriesComparisonUrlV1(tileDocumentId: string): Promise<string | null> {
  const source = await loadProjectDocumentComposite(tileDocumentId);
  if (!source) return null;
  const sample = projectSeriesRehearsalSampleV1(source);
  return URL.createObjectURL(new Blob([new Uint8Array(encodeRgba8Png(sample))], { type: 'image/png' }));
}
