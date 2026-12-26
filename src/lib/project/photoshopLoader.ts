import type { AiMade } from '@/lib/aiMadeType';
import type { Document } from '@/model/Document';

import { photoshopSupportCopy } from './photoshopCopy';

type PhotoshopModule = typeof import('./photoshop');

export class PhotoshopSupportUnavailableError extends Error {
  constructor(cause: unknown) {
    super(photoshopSupportCopy.unavailable, { cause });
    this.name = 'PhotoshopSupportUnavailableError';
  }
}

function withDocumentAiMark(
  document: Document,
  aiMade: AiMade | undefined,
  embeddedAiMark: (blob: Blob | undefined) => AiMade | undefined,
  visibleLayers: (doc: Document) => readonly Document['layers'][number][],
  visibleAiMade: (doc: Document) => AiMade | undefined,
): Document {
  let next = document;
  const embedded = document.originalEmbeddedSources;
  if (embedded) {
    let changed = false;
    const layers = next.layers.map((layer) => {
      if (layer.aiMade || !layer.smartObject?.originalSourceId) return layer;
      const mark = embeddedAiMark(embedded[layer.smartObject.originalSourceId]);
      if (!mark) return layer;
      changed = true;
      return { ...layer, aiMade: mark };
    });
    if (changed) next = { ...next, layers };
  }
  if (!aiMade || visibleAiMade(next)) return next;
  const visibleRasters = visibleLayers(next).filter((layer) => layer.type === 'raster' && layer.opacity > 0);
  const targets = aiMade === 'all' ? visibleRasters : visibleRasters.slice(-1);
  if (targets.length === 0) return next;
  const ids = new Set(targets.map((layer) => layer.id));
  return { ...next, layers: next.layers.map((layer) => (ids.has(layer.id) ? { ...layer, aiMade } : layer)) };
}

/** Keep fetch failures separate from decode errors, and never retain a rejected load. */
export function createPhotoshopLoader(importModule: () => Promise<PhotoshopModule>) {
  return async (): Promise<PhotoshopModule> => {
    try {
      const [module, { readFileAiMark }, { embeddedSourceAiMarkOf }, { effectivelyVisibleLayers }, { aiMadeIn }] = await Promise.all([
        importModule(),
        import('@/lib/export/metadata'),
        import('./photoshopEmbeddedSources'),
        import('@/lib/stampVisible'),
        import('@/lib/layer/aiMade'),
      ]);
      if (!module) throw new TypeError('Photoshop module preload returned no module.');
      if (typeof module.parsePhotoshopBuffer !== 'function') return module;
      return {
        ...module,
        parsePhotoshopBuffer(bytes, options) {
          const parsed = module.parsePhotoshopBuffer(bytes, options);
          const document = withDocumentAiMark(parsed.document, readFileAiMark(bytes), embeddedSourceAiMarkOf, effectivelyVisibleLayers, aiMadeIn);
          return document === parsed.document ? parsed : { ...parsed, document };
        },
        async parsePhotoshopFile(file, options) {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const parsed = module.parsePhotoshopBuffer(bytes, { ...options, sourceName: file.name });
          const document = withDocumentAiMark(parsed.document, readFileAiMark(bytes), embeddedSourceAiMarkOf, effectivelyVisibleLayers, aiMadeIn);
          return document === parsed.document ? parsed : { ...parsed, document };
        },
      };
    } catch (error) {
      throw new PhotoshopSupportUnavailableError(error);
    }
  };
}

export const loadPhotoshop = createPhotoshopLoader(() => import('./photoshop'));
