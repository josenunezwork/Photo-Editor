import type { Document } from '@/model/Document';

export interface SubjectPhotoRenderer {
  getSourceRevision(layerId: string): number;
  readonly resources: { getTexture(layerId: string): unknown; getMaskGeneration(layerId: string): number; isLayerResourcePaged?(layerId: string): boolean };
}

const modelKeyCache = new WeakMap<Document, { selectionIdentity: string | null; key: string }>();
const binaryTokens = new WeakMap<object, number>();
let nextBinaryToken = 1;

function binaryToken(value: object): number {
  let token = binaryTokens.get(value);
  if (token === undefined) {
    token = nextBinaryToken++;
    binaryTokens.set(value, token);
  }
  return token;
}

function visualJsonReplacer(_key: string, value: unknown): unknown {
  if (value !== null && typeof value === 'object' && ArrayBuffer.isView(value)) {
    return { view: value.constructor.name, byteLength: value.byteLength, token: binaryToken(value) };
  }
  return value;
}

/**
 * Hashes only the document properties that change rendered output or starter
 * compilation, so layer renames, active-layer switches, guides, DPI and store
 * viewport/tool ticks never re-render starter thumbnails.
 */
export function subjectPhotoModelKey(document: Document, selectionIdentity: string | null = null): string {
  const cached = modelKeyCache.get(document);
  if (cached?.selectionIdentity === selectionIdentity) return cached.key;
  const key = JSON.stringify({
    id: document.id,
    width: document.width,
    height: document.height,
    selection: selectionIdentity,
    lutAssets: document.lutAssets ?? null,
    layers: document.layers.map((layer, index) => ({
      id: layer.id,
      type: layer.type,
      parentId: layer.parentId,
      visible: layer.visible,
      opacity: layer.opacity,
      blendMode: layer.blendMode,
      clipToBelow: layer.clipToBelow,
      blendIf: layer.blendIf,
      offset: layer.offset,
      size: layer.size,
      sourceSize: layer.sourceSize,
      rotation: layer.rotation,
      quad: layer.quad ?? null,
      hasMask: layer.hasMask,
      maskEnabled: layer.maskEnabled,
      maskLinked: layer.maskLinked,
      maskProperties: layer.maskProperties ?? null,
      adjustmentScope: layer.adjustmentScope,
      adjustmentSelection: layer.adjustmentSelection ?? null,
      // A locked single-layer S2 document refuses effect attachment on click; keep the tile honest.
      baseLocked: index === 0 && document.layers.length === 1 && layer.effects.length > 0 ? layer.locked : false,
      effects: layer.effects,
      styles: layer.styles,
      text: layer.text ?? null,
      vector: layer.vector ?? null,
      smartObject: layer.smartObject ?? null,
    })),
  }, visualJsonReplacer);
  modelKeyCache.set(document, { selectionIdentity, key });
  return key;
}

export function subjectPhotoContentKey(
  document: Document,
  renderer: SubjectPhotoRenderer,
  selectionIdentity: string | null = null,
): string {
  const layerRevisions = document.layers
    .map(layer => `${layer.id}:${renderer.resources.isLayerResourcePaged?.(layer.id) ? 'paged' : renderer.resources.getTexture(layer.id) ? 1 : 0}:${renderer.getSourceRevision(layer.id)}:${renderer.resources.getMaskGeneration(layer.id)}`)
    .join('|');
  return `${subjectPhotoModelKey(document, selectionIdentity)}#${layerRevisions}`;
}

