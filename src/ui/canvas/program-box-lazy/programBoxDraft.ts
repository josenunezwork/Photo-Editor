/** What a program is handed of the open picture, and its new layers as a draft: shown without History, kept as one step. */
import { buildResizedCanvasDocumentV1, hasCanvasSizedMaskV1 } from '@/lib/automation/agent/recipe/agentRecipeDocumentBuilders';
import { plainBoxText, type ProgramBoxOpenPicture, type ProgramBoxResult } from '@/lib/automation/generalImage/capability/programBox';
import { replaceLayers, type Document } from '@/model/Document';
import { createId, createRasterLayer, type Layer } from '@/model/Layer';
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
  const layers = document.layers.filter(layer => layer.type !== 'group');
  return {
    at: new Map(layers.map((layer, index) => [index + 1, layer])),
    open: {
      name: document.name, width: document.width, height: document.height,
      layers: layers.map((layer, index) => ({
        id: index + 1, name: layer.name, groups: groupsOf(layer), left: 0, top: 0, width: document.width, height: document.height, opacity: layer.opacity, visible: layer.visible,
      })),
    },
  };
}

export interface ProgramBoxDraft {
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

export async function openProgramBoxDraft(actions: CanvasActions, document: Document, layers: readonly LayerResult[], signal: AbortSignal, onTrouble: (words: string) => void,
  { frame = null, hidesPhoto = false, words = WORDS }: ProgramBoxDraftOptions = {}): Promise<ProgramBoxDraft | string> {
  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge || useEditorStore.getState().document !== document) return words.changed;
  const resized = frame !== null && (frame.width !== document.width || frame.height !== document.height) ? frame : null;
  // Such a mask is as large as the canvas: on another one it would lie wrong as soon as its layer is shown again.
  if (resized && hasCanvasSizedMaskV1(document)) return words.masked;
  const kept: KeptPixels[] = layers.map(({ name, left, top, width, height, bytes }) => ({
    bytes: bytes.byteLength, columns: width, rows: height, lay: () => bytes,
    layer: createRasterLayer({ name: plainBoxText(name) || 'Layer', width, height, sourceSize: { w: width, h: height }, offset: { x: left, y: top } }),
  }));
  const ground = resized ? buildResizedCanvasDocumentV1(document, resized.width, resized.height, 'top-left') : document;
  const below = hidesPhoto ? ground.layers.map(layer => (layer.visible ? { ...layer, visible: false } : layer)) : ground.layers;
  const after = replaceLayers(ground, [...below, ...kept.map(({ layer }) => layer)], kept.at(-1)!.layer.id);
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
      if (!commitWithPixels(words.title, document, after, kept, { selectedLayerIdsAfter: kept.map(({ layer }) => layer.id), ...(resized ? { fitViewportOnSizeChange: true } : {}) })) return words.changed;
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
