/** The Layer menu's windows, done without them for a program that gives their values (`commandValues/layer.ts`). */
import { AGENT_DOCUMENT_GRAPH_MAX_EDGE } from '@/lib/automation/agent/agentDocumentGraphLimits';
import type { EditorCommandParameters, EditorCommandRefusalCodeV1 } from '@/lib/automation/recipe/editorCommands';
import { CANVAS_ANCHOR_FACTORS } from '@/lib/document/canvasFrame';
import { textInkBox } from '@/lib/layer/layerContentBounds';
import {
  layerContentPosition,
  layerContentSize,
  linkedLayerAxisMin,
  normalizedDegrees,
  proportionalLayerSize,
} from '@/lib/layer/layerContentGeometry';
import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { layerUngroupLosses } from '@/lib/layer/layerUngroupLoss';
import { layerUngroupLockedReason } from '@/lib/layer/layerUngroup';
import { textLayerNameFromContent } from '@/lib/text/textLayerName';
import { TEXT_FONT_OPTIONS } from '@/lib/text/textOptions';
import { flattenLayerTreeTopDown, type Document } from '@/model/Document';
import type { CanvasAnchor, LayerFill } from '@/model/EditorValueTypes';
import { createTextContent, findLayerById, type Layer, type TextAlign, type TextContent } from '@/model/Layer';
import type { BlendMode, Size } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { placeLayer } from '@/state/sharpLayerScale';
import type { AddBadgeValues } from '@/ui/badges/addBadge';
import type { AddCodeValues } from '@/ui/dialogs/codes/addCode';
import type { AddWordsValues } from '@/ui/dialogs/wordsOnPhoto/addWords';

/** Why it was not done, for a program that has to go on by itself; null when it was. */
type Refusal = string | null;

/** The clear space between new words and the photo's edges, as a share of its short side. */
const EDGE_SHARE = 0.05;

/** The chosen layer for 0, else the row of that number in the Layers panel with every group open. */
function layerAt(document: Document, row: number): Layer | string {
  if (row === 0) return findLayerById(document.layers, document.activeLayerId) ?? 'No layer is chosen: give its number from the top.';
  const rows = flattenLayerTreeTopDown(document, new Set(document.layers.map(({ id }) => id)));
  return rows[row - 1] ?? `There is no layer ${row.toString()}: this photo has ${rows.length.toString()}, and 1 is the top one.`;
}

function renameLayer(document: Document, { layer: row, name }: { readonly layer: number; readonly name: string }): Refusal {
  const layer = layerAt(document, row);
  if (typeof layer === 'string') return layer;
  if (layer.name === name.trim()) return 'The layer has this name already.';
  useEditorStore.getState().setLayerName(layer.id, name);
  return null;
}

function ungroupLayer(document: Document, { layer: row }: { readonly layer: number }): Refusal {
  const group = layerAt(document, row);
  if (typeof group === 'string') return group;
  if (group.type !== 'group') return 'This layer is not a group: give the number of a group.';
  const locked = layerUngroupLockedReason(document, group);
  if (locked) return `${locked}. Unlock it first with editor.layer.toggle-layer-lock.`;
  // The window asks a person here. A program gets the same sentences and no way past them.
  const losses = layerUngroupLosses(document, group.id) ?? [];
  if (losses.length > 0) return `${losses.join(' ')} A person has to decide that: run it without parameters and with allowUi when somebody sits there.`;
  useEditorStore.getState().ungroupLayer(group.id);
  return null;
}

interface AddTextValues {
  readonly words: string;
  readonly size: number;
  readonly color: string;
  readonly align: TextAlign;
  readonly place: CanvasAnchor;
  readonly font: string;
}

function addText({ height, width }: Document, { align, color, font, place, size, words }: AddTextValues): Refusal {
  const { addTextLayer, toolOptions } = useEditorStore.getState();
  // What has no value here starts as it does in the window.
  const style = {
    align, bold: toolOptions.textBold, color, content: words, fontFamily: TEXT_FONT_OPTIONS.find(({ label }) => label === font)!.value, fontSize: size,
    italic: toolOptions.textItalic, letterSpacing: toolOptions.textLetterSpacing, lineHeight: toolOptions.textLineHeight,
  };
  const text: TextContent = { ...createTextContent(width, height), ...style, fontWeight: style.bold ? 700 : 400, x: 0, y: 0 };
  const ink = textInkBox(text);
  if (!ink) return 'These words draw nothing in this font: give other words or another font.';
  if (ink.w > width || ink.h > height) {
    const fits = Math.floor(size * Math.min(width / ink.w, height / ink.h));
    return `The words would be ${ink.w.toString()} × ${ink.h.toString()} px and the photo is ${width.toString()} × ${height.toString()}: give a size of about ${fits.toString()}, or break the words into lines.`;
  }
  const edge = Math.min(width, height) * EDGE_SHARE, { x: across, y: down } = CANVAS_ANCHOR_FACTORS[place];
  const at = (room: number, ink: number, factor: number) => { const margin = Math.min(edge, (room - ink) / 2); return margin + (room - ink - 2 * margin) * factor; };
  addTextLayer({ ...style, name: textLayerNameFromContent(words), position: { x: at(width, ink.w, across) - ink.x, y: at(height, ink.h, down) - ink.y } });
  return null;
}

function lockedTransformRefusal(document: Document, layer: Layer): Refusal {
  if (layer.locked) return 'This layer is locked. Run Unlock Layer (editor.layer.toggle-layer-lock) first.';
  if (layerHasLockedAncestry(document, layer)) {
    return 'This layer is in a locked group. Select the locked parent group first, then run Unlock Layer (editor.layer.toggle-layer-lock).';
  }
  return null;
}

function setOpacity(document: Document, { percent }: { readonly percent: number }): Refusal {
  const layer = findLayerById(document.layers, document.activeLayerId);
  if (!layer) return 'No layer is chosen. Select a layer first.';
  const nextOpacity = percent / 100;
  if (Math.abs(layer.opacity - nextOpacity) < 1e-6) return 'The layer is at this opacity already.';
  useEditorStore.getState().setLayerOpacity(layer.id, nextOpacity, { includeSelection: false });
  return null;
}

function setBlendMode(document: Document, { mode }: { readonly mode: BlendMode }): Refusal {
  const layer = findLayerById(document.layers, document.activeLayerId);
  if (!layer) return 'No layer is chosen. Select a layer first.';
  if (layer.type === 'adjustment') return 'An adjustment layer has no blend mode. Choose a pixel layer or a group.';
  if (mode === 'pass-through' && layer.type !== 'group') return 'Only a group layer can use pass-through. Choose another blend mode.';
  if (layer.blendMode === mode) return 'The layer already uses this blend mode.';
  useEditorStore.getState().setLayerBlendMode(layer.id, mode, false);
  return null;
}

function placeChosenLayer(document: Document, { width, x, y }: { readonly width: number; readonly x: number; readonly y: number }): Refusal {
  const layer = findLayerById(document.layers, document.activeLayerId);
  if (!layer) return 'No layer is chosen. Select a layer first.';
  if (layer.type !== 'raster') return 'Choose a pixel, text or shape layer first.';
  const locked = lockedTransformRefusal(document, layer);
  if (locked) return locked;
  const current = layerContentSize(layer);
  let nextSize: Size | undefined;
  if (width > 0) {
    if (!(current.w > 0) || !(current.h > 0)) return 'This layer has no size to scale.';
    const scaled = proportionalLayerSize(current, 'w', width);
    if (!scaled) {
      const min = linkedLayerAxisMin(current, 'w');
      return `Width must be at least ${(Math.ceil(min * 10) / 10).toString()} px to keep this layer's shape.`;
    }
    if (scaled.h > AGENT_DOCUMENT_GRAPH_MAX_EDGE) {
      return `That width would make the layer taller than ${AGENT_DOCUMENT_GRAPH_MAX_EDGE.toLocaleString('en-US')} px. Give a smaller width.`;
    }
    nextSize = scaled;
  }
  const before = layerContentPosition(layer);
  const sameSize = !nextSize || (Math.abs(current.w - nextSize.w) < 1e-6 && Math.abs(current.h - nextSize.h) < 1e-6);
  const upright = !layer.quad && Math.abs(layer.rotation) <= 1e-12;
  const targetX = upright ? Math.round(x) : x;
  const targetY = upright ? Math.round(y) : y;
  if (sameSize && Math.abs(before.x - targetX) < 1e-6 && Math.abs(before.y - targetY) < 1e-6) {
    return 'The layer is at this place and size already.';
  }
  placeLayer(layer.id, { x, y }, nextSize);
  if (useEditorStore.getState().document === document) return 'The layer is at this place and size already.';
  return null;
}

function turnChosenLayer(document: Document, { degrees }: { readonly degrees: number }): Refusal {
  const layer = findLayerById(document.layers, document.activeLayerId);
  if (!layer) return 'No layer is chosen. Select a layer first.';
  if (layer.type !== 'raster') return 'Choose a pixel, text or shape layer first.';
  const locked = lockedTransformRefusal(document, layer);
  if (locked) return locked;
  const rotation = normalizedDegrees(degrees) * Math.PI / 180;
  const current = normalizedDegrees(layer.rotation * 180 / Math.PI) * Math.PI / 180;
  if (Math.abs(current - rotation) < 1e-6) return 'The layer is at this angle already.';
  useEditorStore.getState().setLayerRotation(layer.id, rotation);
  return null;
}

/** The parser has held every value to its spec, so each command reads them as what they are. */
type Values<T> = EditorCommandParameters & T;

const RUNS = {
  addBadge: async (document: Document, values: EditorCommandParameters) => (await import('@/ui/badges/addBadge')).addBadge(document, values as Values<AddBadgeValues>),
  addCode: async (document: Document, values: EditorCommandParameters) => {
    const { addCode } = await import('@/ui/dialogs/codes/addCode');
    return useEditorStore.getState().document === document ? addCode(document, values as Values<AddCodeValues>) : 'The photo changed meanwhile. Run the command again.';
  },
  addGroup: (_: Document, values: EditorCommandParameters): Refusal => { useEditorStore.getState().addGroup({ name: values.name as string }); return null; },
  addLayer: (_: Document, values: EditorCommandParameters): Refusal => { useEditorStore.getState().addLayer({ fill: values.fill as LayerFill, name: values.name as string }); return null; },
  addText: (document: Document, values: EditorCommandParameters) => addText(document, values as Values<AddTextValues>),
  addWords: async (document: Document, values: EditorCommandParameters) => (await import('@/ui/dialogs/wordsOnPhoto/addWords')).addWords(document, values as Values<AddWordsValues>),
  placeLayer: (document: Document, values: EditorCommandParameters) => placeChosenLayer(document, values as Values<{ width: number; x: number; y: number }>),
  renameLayer: (document: Document, values: EditorCommandParameters) => renameLayer(document, values as Values<{ layer: number; name: string }>),
  setBlendMode: (document: Document, values: EditorCommandParameters) => setBlendMode(document, values as Values<{ mode: BlendMode }>),
  setOpacity: (document: Document, values: EditorCommandParameters) => setOpacity(document, values as Values<{ percent: number }>),
  turnLayer: (document: Document, values: EditorCommandParameters) => turnChosenLayer(document, values as Values<{ degrees: number }>),
  ungroupLayer: (document: Document, values: EditorCommandParameters) => ungroupLayer(document, values as Values<{ layer: number }>),
} as const;

export type LayerCommandName = keyof typeof RUNS;

const ADD_COMMANDS = new Set<LayerCommandName>(['addBadge', 'addCode', 'addGroup', 'addLayer', 'addText', 'addWords']);
const refused = (code: EditorCommandRefusalCodeV1, reason: string) => ({ code, reason, status: 'no-op' } as const);

/** `asked` is the photo that was open when the command was given: the parts it needs may have loaded since. */
export async function runLayerCommand(name: LayerCommandName, asked: Document | null, values: EditorCommandParameters): Promise<unknown> {
  if (!asked) return refused('run-document-missing', 'No photo is open: open one first with openImageDataUrl.');
  if (useEditorStore.getState().document !== asked) return refused('run-no-op', 'The photo changed meanwhile. Run the command again.');
  const reason = await RUNS[name](asked, values);
  if (reason) return refused('run-no-op', reason);
  const after = useEditorStore.getState().document;
  if (!after || after === asked) {
    return refused(
      'run-empty-result',
      ADD_COMMANDS.has(name)
        ? 'There is no room for another layer on this device: make room first with editor.layer.merge-down or editor.image.flatten-image.'
        : 'Nothing on the layer changed.',
    );
  }
  return { documentRevisionAfter: after.revision, documentRevisionBefore: asked.revision, sideEffect: 'document', status: 'applied' } as const;
}
