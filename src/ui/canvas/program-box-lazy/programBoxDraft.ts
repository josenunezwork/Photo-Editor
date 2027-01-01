/** What a program is handed of the open picture, and its new layers as a draft: shown without History, kept as one step. */
import { buildResizedCanvasDocumentV1, hasCanvasSizedMaskV1 } from '@/lib/automation/agent/recipe/agentRecipeDocumentBuilders';
import { plainBoxText, type ProgramBoxOpenPicture, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { EDITOR_TO_PSD_BLEND, photoshopMixing, PSD_TO_EDITOR_BLEND } from '@/lib/project/photoshopMixing';
import { replaceLayers, type Document } from '@/model/Document';
import { createId, createRasterLayer, type Layer } from '@/model/Layer';
import type { BlendMode } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { commitWithPixels, dropPixels, installPixels, noRoomFor, type KeptPixels } from '@/ui/canvas/restore-old-photo-lazy/keptPixels';

import { PROGRAM_BOX_COPY as COPY } from './programBoxCopy';

type LayerResult = Extract<ProgramBoxResult, { readonly kind: 'layer' }>;

/** Every layer is handed over as it looks, at the size of the picture. `at` finds the layer a number stands for. */
export function describeForProgram(document: Document): { readonly open: ProgramBoxOpenPicture; readonly at: ReadonlyMap<number, Layer> } {
  const byId = new Map(document.layers.map(layer => [layer.id, layer]));
  const groupsOf = (layer: Layer): string[] => {
    const parent = layer.parentId ? byId.get(layer.parentId) : undefined;
    return parent ? [...groupsOf(parent), parent.name] : [];
  };
  /** The layer and the groups around it: only together they say how it shows. */
  const chainOf = (layer: Layer): Layer[] => { const parent = layer.parentId ? byId.get(layer.parentId) : undefined; return parent ? [layer, ...chainOf(parent)] : [layer]; };
  const layers = document.layers.filter(layer => layer.type !== 'group');
  return {
    at: new Map(layers.map((layer, index) => [index + 1, layer])),
    open: {
      name: document.name, width: document.width, height: document.height,
      layers: layers.map((layer, index) => ({
        id: index + 1, name: layer.name, groups: groupsOf(layer), left: 0, top: 0, width: document.width, height: document.height,
        opacity: chainOf(layer).reduce((all, one) => all * one.opacity, 1), visible: chainOf(layer).every(one => one.visible), blendMode: EDITOR_TO_PSD_BLEND.get(layer.blendMode.replace(/^legacy-/u, '') as BlendMode) ?? 'normal',
      })),
    },
  };
}

/** The box mixes as Photoshop does: what a program saw of its layer, a soft shadow too, is what the person sees. */
function modeOf(said: string, opacity: number, pixels: { readonly width: number; readonly height: number; readonly data: Uint8Array }): BlendMode {
  const [, known = 'normal'] = [...PSD_TO_EDITOR_BLEND].find(([mode]) => mode === said && mode !== 'pass through') ?? [];
  return photoshopMixing(known, opacity, pixels, null).mode;
}

export interface ProgramBoxDraft {
  /** The photo it was made for. Any change to that photo ends the draft. */
  readonly document: Document;
  /** The document as Keep will make it. */
  readonly after: Document;
  show(shows: boolean): void;
  /** Null when the layers are one step of History now; otherwise why not. */
  keep(): string | null;
  drop(): void;
}

type DraftWords = Readonly<Record<'title' | 'shown' | 'changed' | 'failed' | 'occupied' | 'masked', string>>;
const WORDS: DraftWords = { ...COPY, masked: COPY.failed };
export interface ProgramBoxDraftOptions {
  /** Another size of the canvas; the places of the new layers count from its top left. */
  readonly frame?: { readonly width: number; readonly height: number } | null;
  /** The new layers hold all that is to be seen: what is there now is hidden, never taken out. */
  readonly hidesPhoto?: boolean;
  readonly words?: DraftWords;
}

/** New layers in their order, the lowest first, each after the group it lies in or before it as the document has them, and the pixels of those that have any. */
export interface DraftLayers { readonly layers: readonly Layer[]; readonly kept: readonly KeptPixels[]; /** Those that are chosen once it is kept. */ readonly selected: readonly string[] }

export function openProgramBoxDraft(actions: CanvasActions, document: Document, layers: readonly LayerResult[], signal: AbortSignal, onTrouble: (words: string) => void, options: ProgramBoxDraftOptions = {}): Promise<ProgramBoxDraft | string> {
  const kept: KeptPixels[] = layers.map(({ blendMode, name, left, opacity, top, width, height, bytes }) => ({
    bytes: bytes.byteLength, columns: width, rows: height, lay: () => bytes,
    layer: createRasterLayer({ name: plainBoxText(name) || 'Layer', opacity, blendMode: modeOf(blendMode, opacity, { width, height, data: bytes }), width, height, sourceSize: { w: width, h: height }, offset: { x: left, y: top } }),
  })), own = kept.map(({ layer }) => layer);
  return openLayersDraft(actions, document, { layers: own, kept, selected: own.map(({ id }) => id) }, signal, onTrouble, options);
}

export async function openLayersDraft(actions: CanvasActions, document: Document, { kept, layers, selected }: DraftLayers, signal: AbortSignal, onTrouble: (words: string) => void,
  { frame = null, hidesPhoto = false, words = WORDS }: ProgramBoxDraftOptions = {}): Promise<ProgramBoxDraft | string> {
  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge || useEditorStore.getState().document !== document) return words.changed;
  const resized = frame !== null && (frame.width !== document.width || frame.height !== document.height) ? frame : null;
  // Such a mask is as large as the canvas: on another one it would lie wrong as soon as its layer is shown again.
  if (resized && hasCanvasSizedMaskV1(document)) return words.masked;
  const ground = resized ? buildResizedCanvasDocumentV1(document, resized.width, resized.height, 'top-left') : document;
  const below = hidesPhoto ? ground.layers.map(layer => (layer.visible ? { ...layer, visible: false } : layer)) : ground.layers;
  const after = replaceLayers(ground, [...below, ...layers], selected.at(-1)!);
  const refusal = noRoomFor(document, after, kept);
  if (refusal) return refusal;
  for (const [index, one] of kept.entries()) {
    if (await installPixels(one, bridge, signal)) continue;
    dropPixels(kept.slice(0, index + 1), bridge);
    return words.failed;
  }
  const ownerToken = createId('program-box');
  let lease: string | null = null, turn = 0, over = false;
  const clear = (): void => { const token = lease; turn += 1; lease = null; if (token) actions.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken: token }); };
  return {
    document,
    after,
    show(shows) {
      if (over || !shows) { clear(); return; }
      const mine = (turn += 1);
      const answer = actions.previewTransientDocument({
        kind: 'show', ownerToken, sourceDocument: document, previewDocument: { ...after, revision: document.revision }, affectedEffectNodeIds: [],
        presentation: { previewAtViewport: !resized, ...(resized ? { allowDimensionChange: true } : {}), visualLabel: '', announceShown: words.shown, announceCleared: '' },
        onCleared: (reason) => { if (mine === turn) { lease = null; if (reason === 'source-changed') onTrouble(words.changed); } },
      });
      if (answer.code === 'shown') lease = answer.leaseToken;
      else onTrouble(answer.code === 'stale' ? words.changed : answer.code === 'occupied' ? words.occupied : words.failed);
    },
    keep() {
      if (over || useEditorStore.getState().document !== document) return words.changed;
      clear();
      if (!commitWithPixels(words.title, document, after, kept, { selectedLayerIdsAfter: [...selected], ...(resized ? { fitViewportOnSizeChange: true } : {}) })) return words.changed;
      over = true;
      return null;
    },
    drop() {
      if (over) return;
      over = true;
      clear();
      if (useEditorStore.getState().resourceBridge === bridge) dropPixels(kept, bridge);
    },
  };
}
