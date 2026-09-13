/**
 * Native Autopilot output preparation.
 *
 * This stays on the canvas side of the Agent Run boundary: an Autopilot run
 * gets a fresh editable document with new model and GL-resource identities
 * before the ordinary runner starts.  It deliberately never serializes a PNG
 * or a Library snapshot, because either would lose the source's working
 * precision and independently editable layer structure.
 */
import type { Compositor } from '@/engine/Compositor';
import { MAX_RAW_TEXTURE_SNAPSHOT_BYTES } from '@/engine/gl/rawTextureSnapshot';
import { assertValidLayerResourceSnapshot, layerResourceSnapshotByteLength, type LayerResourceSnapshot } from '@/engine/ResourceManager';
import { createDocument, createBlankDocument, type Document } from '@/model/Document';
import { createId, type Layer } from '@/model/Layer';
import type { DocumentLutAssets } from '@/model/LutAsset';
import { cloneSelection } from '@/model/Selection';

export interface AgentAutopilotOutputInputV1 {
  readonly sourceDocument: Document | null;
  readonly sourceTabId: string | null;
  readonly signal: AbortSignal;
}

export type AgentAutopilotOutputResultV1 =
  | Readonly<{ readonly code: 'prepared'; readonly tabId: string; readonly document: Document; readonly sourceDocumentId: string | null }>
  | Readonly<{ readonly code: 'cancelled' | 'source-stale' | 'tab-capacity-exceeded' | 'memory-capacity-exceeded' | 'publication-failed' | 'recovery-required' }>;

export interface PreparedAgentAutopilotOutputV1 {
  readonly document: Document;
  readonly resources: readonly LayerResourceSnapshot[];
  readonly sourceDocumentId: string | null;
}

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;
}

function cloneLayer(layer: Layer, ids: ReadonlyMap<string, string>, lutIds: ReadonlyMap<string, string>): Layer {
  // Layer values are data-only. structuredClone deliberately preserves typed
  // arrays in text/vector metadata while giving the output no shared mutable
  // arrays or nested effect/style parameter records.
  const cloned = structuredClone(layer) as Layer;
  const vector = cloned.vector
    ? { ...cloned.vector, shapes: cloned.vector.shapes.map((shape) => ({ ...shape, id: createId('vector-shape') })) }
    : undefined;
  return {
    ...cloned,
    id: ids.get(layer.id) ?? createId('layer'),
    parentId: layer.parentId ? ids.get(layer.parentId) ?? null : null,
    effects: cloned.effects.map((effect) => ({
      ...effect,
      id: createId('effect'),
      params: effect.type === '3d-lut' && typeof effect.params.assetId === 'string'
        ? { ...structuredClone(effect.params), assetId: lutIds.get(effect.params.assetId) ?? effect.params.assetId }
        : structuredClone(effect.params),
    })),
    styles: cloned.styles.map((style) => ({ ...style, id: createId('style'), params: structuredClone(style.params) })),
    ...(vector ? { vector } : {}),
  };
}

/** Produces an independent revision-1 editable model, retaining every native feature. */
export function cloneAgentAutopilotOutputDocumentV1(source: Document): { readonly document: Document; readonly layerIds: ReadonlyMap<string, string> } {
  const layerIds = new Map(source.layers.map((layer) => [layer.id, createId('layer')]));
  const lutIds = new Map(Object.keys(source.lutAssets).map((id) => [id, createId('lut')]));
  const lutAssets = Object.freeze(Object.fromEntries(Object.entries(source.lutAssets).map(([id, asset]) => {
    const nextId = lutIds.get(id) ?? createId('lut');
    return [nextId, { ...asset, id: nextId, data: asset.data.slice() }];
  }))) as DocumentLutAssets;
  const cloned = structuredClone(source) as Document;
  const layers = source.layers.map((layer) => cloneLayer(layer, layerIds, lutIds));
  const document = createDocument({
    ...cloned,
    id: createId('doc'),
    name: `${source.name} — Autopilot`,
    layers,
    activeLayerId: source.activeLayerId ? layerIds.get(source.activeLayerId) ?? null : null,
    lutAssets,
    guides: source.guides.map((guide) => ({ ...guide, id: createId('guide') })),
    annotations: source.annotations.map((annotation) => ({ ...annotation, id: createId('annotation') })),
    layoutFrames: source.layoutFrames.map((frame) => ({ ...structuredClone(frame), id: createId('layout-frame') })),
  });
  return {
    document: {
      ...document,
      selection: source.selection ? cloneSelection(source.selection) : null,
      revision: 1,
    },
    layerIds,
  };
}

/**
 * Captures exact native source/mask snapshots and rewrites only their resource
 * identity. ResourceManager's checked restore verifies the upload byte-for-byte
 * at the renderer's actual texture precision.
 */
export function prepareAgentAutopilotOutputV1(
  source: Document | null,
  compositor: Pick<Compositor, 'captureLayerResourceSnapshot'>,
): PreparedAgentAutopilotOutputV1 | null {
  if (!source) {
    return frozen({ document: createBlankDocument(1600, 1000, 'Autopilot output'), resources: [], sourceDocumentId: null });
  }
  const { document, layerIds } = cloneAgentAutopilotOutputDocumentV1(source);
  const resources: LayerResourceSnapshot[] = [];
  let totalSnapshotBytes = 0;
  for (const layer of source.layers) {
    const snapshot = compositor.captureLayerResourceSnapshot(layer.id, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
    // Raster sources are always native resources; group/adjustment layers own
    // one when they carry a mask. A missing source would turn this into a
    // partially flattened/incorrect output, so fail before publishing any tab.
    if (!snapshot) {
      if (layer.type === 'raster' || layer.hasMask) return null;
      continue;
    }
    if (layer.hasMask !== (snapshot.mask !== null)) return null;
    try {
      assertValidLayerResourceSnapshot(snapshot, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
      totalSnapshotBytes += layerResourceSnapshotByteLength(snapshot, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
      if (!Number.isSafeInteger(totalSnapshotBytes) || totalSnapshotBytes > MAX_RAW_TEXTURE_SNAPSHOT_BYTES) return null;
    } catch { return null; }
    const id = layerIds.get(layer.id);
    if (!id) return null;
    resources.push({ ...snapshot, id });
  }
  return frozen({ document, resources: Object.freeze(resources), sourceDocumentId: source.id });
}

/** Installs prepared resources in order and removes every owned allocation in reverse on failure. */
export function installPreparedAgentAutopilotOutputV1(
  prepared: PreparedAgentAutopilotOutputV1,
  compositor: Pick<Compositor, 'restoreLayerResourceSnapshotChecked' | 'disposeLayerResource'>,
): boolean {
  const installed: string[] = [];
  try {
    for (const resource of prepared.resources) {
      compositor.restoreLayerResourceSnapshotChecked(resource, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
      installed.push(resource.id);
    }
    return true;
  } catch {
    for (let index = installed.length - 1; index >= 0; index -= 1) {
      try { compositor.disposeLayerResource(installed[index]!); } catch { /* caller quarantines uncertain publication */ }
    }
    return false;
  }
}
