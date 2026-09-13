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
import type { LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import { createDocument, createBlankDocument, type Document } from '@/model/Document';
import { createId, type Layer } from '@/model/Layer';
import type { DocumentLutAssets } from '@/model/LutAsset';
import { cloneSelection } from '@/model/Selection';

export interface AgentAutopilotOutputInputV1 {
  readonly sourceDocument: Document | null;
  readonly sourceTabId: string | null;
  readonly signal: AbortSignal;
}
declare const AUTOPILOT_OUTPUT_RECEIPT: unique symbol;
export interface AgentAutopilotOutputReceiptV1 { readonly [AUTOPILOT_OUTPUT_RECEIPT]: true; }

export type AgentAutopilotOutputResultV1 =
  | Readonly<{ readonly code: 'prepared'; readonly tabId: string; readonly document: Document; readonly sourceDocumentId: string | null; readonly receipt: AgentAutopilotOutputReceiptV1; readonly stopped: boolean }>
  | Readonly<{ readonly code: 'recovery-required'; readonly outputDocument: Document | null; readonly tabId: string | null }>
  | Readonly<{ readonly code: 'cancelled' | 'source-stale' | 'tab-capacity-exceeded' | 'memory-capacity-exceeded' | 'publication-failed' }>;

export interface PreparedAgentAutopilotOutputV1 {
  readonly document: Document;
  readonly sourceLayers: readonly Layer[];
  readonly sourceDocumentId: string | null;
}

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;
}

function cloneLayer(layer: Layer, ids: ReadonlyMap<string, string>, lutIds: ReadonlyMap<string, string>): Layer {
  // Layer values are data-only. Clone each layer exactly once: its text,
  // vector and effect/style metadata can contain nested mutable records, but
  // a second clone of every parameter used to duplicate those trees again.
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
        ? { ...effect.params, assetId: lutIds.get(effect.params.assetId) ?? effect.params.assetId }
        : effect.params,
    })),
    styles: cloned.styles.map((style) => ({ ...style, id: createId('style'), params: style.params })),
    ...(vector ? { vector } : {}),
  };
}

/** Produces an independent revision-1 editable model, retaining every native feature. */
export function cloneAgentAutopilotOutputDocumentV1(source: Document): { readonly document: Document; readonly layerIds: ReadonlyMap<string, string> } {
  const layerIds = new Map(source.layers.map((layer) => [layer.id, createId('layer')]));
  const lutIds = new Map(Object.keys(source.lutAssets).map((id) => [id, createId('lut')]));
  const lutAssets = Object.freeze(Object.fromEntries(Object.entries(source.lutAssets).map(([id, asset]) => {
    const nextId = lutIds.get(id) ?? createId('lut');
    // `createDocument` admits and owns the final immutable LUT bytes. Reading
    // the getter once avoids materializing a third full cube before that path
    // takes its defensive copy.
    return [nextId, { id: nextId, digest: asset.digest, title: asset.title, size: asset.size,
      domainMin: asset.domainMin, domainMax: asset.domainMax, data: asset.data }];
  }))) as DocumentLutAssets;
  const layers = source.layers.map((layer) => cloneLayer(layer, layerIds, lutIds));
  const document = createDocument({
    id: createId('doc'),
    name: `${source.name} — Autopilot`,
    width: source.width,
    height: source.height,
    dpi: source.dpi,
    colorSettings: source.colorSettings,
    embeddedColorProfile: source.embeddedColorProfile,
    layers,
    activeLayerId: source.activeLayerId ? layerIds.get(source.activeLayerId) ?? null : null,
    lutAssets,
    guides: source.guides.map((guide) => ({ ...guide, id: createId('guide') })),
    annotations: source.annotations.map((annotation) => ({ ...annotation, id: createId('annotation') })),
    // `createDocument` normalizes into fresh margin and safe-area records, so
    // only the identity needs changing at this boundary.
    layoutFrames: source.layoutFrames.map((frame) => ({ ...frame, id: createId('layout-frame') })),
  });
  return {
    document: {
      ...document,
      selection: source.selection ? { ...cloneSelection(source.selection), bounds: source.selection.bounds ? { ...source.selection.bounds } : null } : null,
      revision: 1,
    },
    layerIds,
  };
}

/**
 * Pairs cloned model layers with their original native resources. The compositor
 * duplicates same-context storage without a CPU or 8-bit conversion boundary.
 */
export function prepareAgentAutopilotOutputV1(
  source: Document | null,
): PreparedAgentAutopilotOutputV1 | null {
  if (!source) {
    return frozen({ document: createBlankDocument(1600, 1000, 'Autopilot output'), sourceLayers: [], sourceDocumentId: null });
  }
  const { document } = cloneAgentAutopilotOutputDocumentV1(source);
  return frozen({ document, sourceLayers: Object.freeze([...source.layers]), sourceDocumentId: source.id });
}

/** Installs prepared resources in order and removes every owned allocation in reverse on failure. */
export function installPreparedAgentAutopilotOutputV1(
  prepared: PreparedAgentAutopilotOutputV1,
  compositor: Pick<Compositor, 'duplicateLayerResourceChecked' | 'disposeLayerResource' | 'layerResourceAbsent'>,
): readonly LayerResourceResidencyWitnessV1[] | null | false {
  // The ordinary blank canvas has no source resource pair. CanvasView creates
  // its transparent native target after this no-op succeeds.
  if (prepared.sourceLayers.length === 0) return Object.freeze([]);
  const installed: string[] = [];
  const witnesses: LayerResourceResidencyWitnessV1[] = [];
  try {
    for (let index = 0; index < prepared.document.layers.length; index += 1) {
      const source = prepared.sourceLayers[index];
      const target = prepared.document.layers[index];
      if (!source || !target) throw new Error('layer-map');
      if (source.type !== 'raster' && !source.hasMask) continue;
      // Record before the fallible native allocation. A false result can mean
      // the compositor could not prove its own cleanup, so this target remains
      // owned until absence is audited below.
      installed.push(target.id);
      const witness = compositor.duplicateLayerResourceChecked(source, target);
      if (!witness) throw new Error('native-duplicate');
      witnesses.push(witness);
    }
    return Object.freeze(witnesses);
  } catch {
    for (let index = installed.length - 1; index >= 0; index -= 1) {
      try { compositor.disposeLayerResource(installed[index]!); } catch { /* caller quarantines uncertain publication */ }
    }
    return installed.every((id) => compositor.layerResourceAbsent(id)) ? null : false;
  }
}
