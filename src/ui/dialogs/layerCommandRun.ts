/** The Layer menu's windows, done without them for a program that gives their values (`commandValues/layer.ts`). */
import { hasOp } from '@/engine/ops/registry';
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
import { PICKED_BEND } from '@/lib/text/textBend';
import { textLayerNameFromContent } from '@/lib/text/textLayerName';
import { TEXT_FONT_OPTIONS } from '@/lib/text/textOptions';
import { adjustmentUnavailable, type AdjustmentNode } from '@/model/AdjustmentNode';
import { flattenAllLayersTopDown, type Document } from '@/model/Document';
import type { CanvasAnchor, LayerFill } from '@/model/EditorValueTypes';
import { createTextContent, findLayerById, startingTextFontSize, type Layer, type TextAlign, type TextBendStyle, type TextContent } from '@/model/Layer';
import type { BlendMode, Size } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { placeLayer } from '@/state/sharpLayerScale';
import type { AddBadgeValues } from '@/ui/badges/addBadge';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';
import type { AddCodeValues } from '@/ui/dialogs/codes/addCode';
import type { AddWordsValues } from '@/ui/dialogs/wordsOnPhoto/addWords';

/** Why it was not done, for a program that has to go on by itself; null when it was. */
type Refusal = string | null;

/** The clear space between new words and the photo's edges, as a share of its short side. */
const EDGE_SHARE = 0.05;

/** The chosen layer for 0, else the row of that number in the Layers panel with every group open. */
function layerAt(document: Document, row: number): Layer | string {
  if (row === 0) return findLayerById(document.layers, document.activeLayerId) ?? 'No layer is chosen: give its number from the top.';
  const rows = flattenAllLayersTopDown(document);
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

type RunActions = Pick<CanvasActions, 'hasInlineTextDraft' | 'smallPhotoSource'> | null | undefined;

interface AddTextValues {
  readonly words: string;
  readonly size?: number;
  /** Left out, the words get the ink that shows up where they stand. */
  readonly color?: string;
  readonly align?: TextAlign;
  readonly bend?: TextBendStyle;
  readonly place: CanvasAnchor;
  readonly font?: string;
  readonly edge?: number;
}

async function addText(document: Document, { align, bend, color, edge: wanted, font, place, size: given, words }: AddTextValues, actions: RunActions): Promise<Refusal> {
  const { height, width } = document;
  const { addTextLayer, textFontSizeAutomatic, toolOptions } = useEditorStore.getState();
  const size = given ?? (textFontSizeAutomatic ? startingTextFontSize(width, height) : toolOptions.textFontSize);
  // What has no value here starts as it does in the window.
  const style = {
    align: align ?? toolOptions.textAlign, bold: toolOptions.textBold, color: color ?? '#ffffff', content: words,
    fontFamily: TEXT_FONT_OPTIONS.find(({ label }) => label === font)?.value ?? toolOptions.textFontFamily, fontSize: size,
    italic: toolOptions.textItalic, letterSpacing: toolOptions.textLetterSpacing, lineHeight: toolOptions.textLineHeight,
    ...(bend ? { bend: { amount: PICKED_BEND[bend], style: bend } } : {}),
  };
  const text: TextContent = { ...createTextContent(width, height), ...style, fontWeight: style.bold ? 700 : 400, x: 0, y: 0 };
  const ink = textInkBox(text);
  if (!ink) return 'These words draw nothing in this font: give other words or another font.';
  if (ink.w > width || ink.h > height) {
    const fits = Math.floor(size * Math.min(width / ink.w, height / ink.h));
    return `The words would be ${ink.w.toString()} × ${ink.h.toString()} px and the photo is ${width.toString()} × ${height.toString()}: give a size of about ${fits.toString()}, or break the words into lines.`;
  }
  if (wanted !== undefined && wanted > Math.min(width, height) / 2) return `The edge can be at most ${Math.floor(Math.min(width, height) / 2).toString()} on this photo: half its shorter side.`;
  const edge = wanted ?? Math.min(width, height) * EDGE_SHARE, { x: across, y: down } = CANVAS_ANCHOR_FACTORS[place];
  const at = (room: number, ink: number, factor: number) => { const margin = Math.min(edge, (room - ink) / 2); return margin + (room - ink - 2 * margin) * factor; };
  const position = { x: Math.round(at(width, ink.w, across) - ink.x), y: Math.round(at(height, ink.h, down) - ink.y) }, name = textLayerNameFromContent(words);
  if (color !== undefined) { addTextLayer({ ...style, name, position }); return null; }
  const [{ photoUnderText }, { readableAsNeeded }] = await Promise.all([import('@/lib/text/photoUnderText'), import('@/lib/text/textStyleOnPhoto')]);
  if (useEditorStore.getState().document !== document) return 'The photo changed meanwhile. Run the command again.';
  const photo = photoUnderText(document, null, actions?.smallPhotoSource?.()), { readable, text: inked } = readableAsNeeded({ ...text, ...position }, photo, photo.place);
  addTextLayer({ ...style, color: inked.color, ...(inked.runs ? { runs: inked.runs } : {}), ...(readable.strength > 0 ? { readable } : {}), name, position });
  return null;
}

function lockedLayerRefusal(document: Document, layer: Layer): Refusal {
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
  const locked = lockedLayerRefusal(document, layer);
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
  const locked = lockedLayerRefusal(document, layer);
  if (locked) return locked;
  const rotation = normalizedDegrees(degrees) * Math.PI / 180;
  const current = normalizedDegrees(layer.rotation * 180 / Math.PI) * Math.PI / 180;
  if (Math.abs(current - rotation) < 1e-6) return 'The layer is at this angle already.';
  useEditorStore.getState().setLayerRotation(layer.id, rotation);
  return null;
}

/** `number` counts from the newest adjustment (1) back to the oldest on the chosen layer. */
function adjustmentAt(document: Document, number: number): { readonly layer: Layer; readonly node: AdjustmentNode } | string {
  const layer = findLayerById(document.layers, document.activeLayerId);
  if (!layer) return 'No layer is chosen.';
  const locked = lockedLayerRefusal(document, layer);
  if (locked) return locked;
  if (layer.effects.length === 0) return 'This layer has no adjustments.';
  const node = layer.effects[layer.effects.length - number];
  if (!node) {
    return `There is no adjustment ${number.toString()}: this layer has ${layer.effects.length.toString()}, and 1 is the newest.`;
  }
  return { layer, node };
}

function setAdjustmentStrength(document: Document, { number, percent }: { readonly number: number; readonly percent: number }): Refusal {
  const found = adjustmentAt(document, number);
  if (typeof found === 'string') return found;
  if (adjustmentUnavailable(found.node)) return 'This adjustment is unavailable because what it needs is missing.';
  if (!hasOp(found.node.type)) return 'This adjustment is not available in this version, so its strength cannot be changed.';
  const opacity = percent / 100;
  if (Math.abs((found.node.opacity ?? 1) - opacity) < 1e-6) {
    return `Adjustment ${number.toString()} is already at ${percent.toString()}%.`;
  }
  useEditorStore.getState().setEffectOpacity(found.layer.id, found.node.id, opacity);
  return null;
}

function removeAdjustment(document: Document, { number }: { readonly number: number }): Refusal {
  const found = adjustmentAt(document, number);
  if (typeof found === 'string') return found;
  useEditorStore.getState().deleteEffect(found.layer.id, found.node.id);
  return null;
}

interface ChangeTextValues {
  readonly alignment?: TextAlign;
  readonly color?: string;
  readonly size?: number;
  readonly text: string;
}

function changeText(document: Document, { alignment, color, size, text }: ChangeTextValues): Refusal {
  const layer = findLayerById(document.layers, document.activeLayerId);
  if (!layer) return 'No layer is chosen: choose a text layer first.';
  if (!layer.text) return 'The chosen layer is not a text layer: choose a text layer first.';
  const locked = lockedLayerRefusal(document, layer);
  if (locked) return locked;
  if ((layer.text.runs?.length ?? 0) > 0) {
    return 'This text layer has runs with their own style: edit it on the canvas so those styles are not lost.';
  }
  if (alignment !== undefined && layer.text.paragraphs?.some((paragraph) => paragraph.style.align !== undefined)) {
    return 'This text layer has paragraphs with their own alignment: edit it on the canvas so their alignment is not lost.';
  }
  const unchanged = layer.text.content === text
    && (size === undefined || layer.text.fontSize === size)
    && (color === undefined || layer.text.color.toLowerCase() === color)
    && (alignment === undefined || layer.text.align === alignment);
  if (unchanged) return 'This text layer already has those words and style.';
  const partial: Partial<TextContent> = {
    content: text,
    ...(size !== undefined ? { fontSize: size } : {}),
    ...(color !== undefined ? { color } : {}),
    ...(alignment !== undefined ? { align: alignment } : {}),
  };
  useEditorStore.getState().setTextContent(layer.id, partial);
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
  addText: (document: Document, values: EditorCommandParameters, actions: RunActions) => addText(document, values as Values<AddTextValues>, actions),
  addWords: async (document: Document, values: EditorCommandParameters) => (await import('@/ui/dialogs/wordsOnPhoto/addWords')).addWords(document, values as Values<AddWordsValues>),
  changeText: (document: Document, values: EditorCommandParameters) => changeText(document, values as Values<ChangeTextValues>),
  placeLayer: (document: Document, values: EditorCommandParameters) => placeChosenLayer(document, values as Values<{ width: number; x: number; y: number }>),
  removeAdjustment: (document: Document, values: EditorCommandParameters) => removeAdjustment(document, values as Values<{ number: number }>),
  renameLayer: (document: Document, values: EditorCommandParameters) => renameLayer(document, values as Values<{ layer: number; name: string }>),
  setAdjustmentStrength: (document: Document, values: EditorCommandParameters) => setAdjustmentStrength(document, values as Values<{ number: number; percent: number }>),
  setBlendMode: (document: Document, values: EditorCommandParameters) => setBlendMode(document, values as Values<{ mode: BlendMode }>),
  setOpacity: (document: Document, values: EditorCommandParameters) => setOpacity(document, values as Values<{ percent: number }>),
  turnLayer: (document: Document, values: EditorCommandParameters) => turnChosenLayer(document, values as Values<{ degrees: number }>),
  ungroupLayer: (document: Document, values: EditorCommandParameters) => ungroupLayer(document, values as Values<{ layer: number }>),
} as const;

export type LayerCommandName = keyof typeof RUNS;

const SAYS_WHERE = new Set<LayerCommandName>(['addText', 'changeText', 'placeLayer']);

/** Where the chosen layer's own picture or letters stand on the photo, for a program that did not place them by eye. */
function standsAt(document: Document): { readonly at?: object; readonly offPhoto?: true } {
  const layer = findLayerById(document.layers, document.activeLayerId);
  if (!layer || layer.quad || Math.abs(layer.rotation) > 1e-12) return {};
  const { x, y } = layerContentPosition(layer), { h, w } = layerContentSize(layer);
  const isOff = x < -0.5 || y < -0.5 || x + w > document.width + 0.5 || y + h > document.height + 0.5;
  return { at: { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) }, ...(isOff ? { offPhoto: true } : {}) };
}

const ADD_COMMANDS = new Set<LayerCommandName>(['addBadge', 'addCode', 'addGroup', 'addLayer', 'addText', 'addWords']);
const refused = (code: EditorCommandRefusalCodeV1, reason: string) => ({ code, reason, status: 'no-op' } as const);

/** `asked` is the photo that was open when the command was given: the parts it needs may have loaded since. */
export async function runLayerCommand(
  name: LayerCommandName,
  asked: Document | null,
  values: EditorCommandParameters,
  actions?: RunActions,
): Promise<unknown> {
  if (!asked) return refused('run-document-missing', 'No photo is open: open one first with openImageDataUrl.');
  if (useEditorStore.getState().document !== asked) return refused('run-no-op', 'The photo changed meanwhile. Run the command again.');
  if (actions?.hasInlineTextDraft?.(asked.id)) return refused('run-no-op', textPlacementCopy.finishCanvasDraft);
  const reason = await RUNS[name](asked, values, actions);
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
  return { documentRevisionAfter: after.revision, documentRevisionBefore: asked.revision, sideEffect: 'document', status: 'applied', ...(SAYS_WHERE.has(name) ? standsAt(after) : {}) } as const;
}
