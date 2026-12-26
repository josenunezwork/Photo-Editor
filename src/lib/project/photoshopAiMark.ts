import type { AiMade } from '@/lib/aiMadeType';
import { readBlobAiMark } from '@/lib/export/blobAiMark';
import { readFileAiMark } from '@/lib/export/fileAiMark';
import { aiMadeIn } from '@/lib/layer/aiMade';
import { effectivelyVisibleLayers } from '@/lib/stampVisible';
import type { Document } from '@/model/Document';

import type { ParsedPhotoshopDocument } from './photoshop';
import { embeddedSourceAiMarkOf } from './photoshopEmbeddedSources';

type PhotoshopModule = typeof import('./photoshop');

/** The document with the mark of the whole file on its visible pictures, and the marks of the files its Smart Objects hold on those. */
function markedDocument(document: Document, aiMade: AiMade | undefined): Document {
  const embedded = document.originalEmbeddedSources;
  let next = document;
  if (embedded) {
    const layers = document.layers.map((layer) => {
      const mark = layer.aiMade || !layer.smartObject?.originalSourceId ? undefined : embeddedSourceAiMarkOf(embedded[layer.smartObject.originalSourceId]);
      return mark ? { ...layer, aiMade: mark } : layer;
    });
    if (layers.some((layer, index) => layer !== document.layers[index])) next = { ...document, layers };
  }
  if (!aiMade || aiMadeIn(next)) return next;
  const pictures = effectivelyVisibleLayers(next).filter((layer) => layer.type === 'raster' && layer.opacity > 0);
  const ids = new Set((aiMade === 'all' ? pictures : pictures.slice(-1)).map((layer) => layer.id));
  return ids.size === 0 ? next : { ...next, layers: next.layers.map((layer) => (ids.has(layer.id) ? { ...layer, aiMade } : layer)) };
}

function marked(parsed: ParsedPhotoshopDocument, aiMade: AiMade | undefined): ParsedPhotoshopDocument {
  const document = markedDocument(parsed.document, aiMade);
  return document === parsed.document ? parsed : { ...parsed, document };
}

/** The Photoshop reader whose documents also carry what the file says about AI. */
export function withAiMark(module: PhotoshopModule): PhotoshopModule {
  return {
    ...module,
    parsePhotoshopBuffer: (bytes, options) => marked(module.parsePhotoshopBuffer(bytes, options), readFileAiMark(bytes)),
    // The reader opens the file itself, because it refuses one over the size limit before reading it. The mark comes from small parts.
    parsePhotoshopFile: async (file, options) =>
      marked(await module.parsePhotoshopFile(file, options), await readBlobAiMark(file).catch(() => undefined)),
  };
}
