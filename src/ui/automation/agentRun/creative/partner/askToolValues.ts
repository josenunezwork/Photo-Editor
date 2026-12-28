import { editorCommandDescriptor, executePreparedEditorCommand, prepareEditorCommandExecution } from '@/lib/automation/recipe/editorCommandExecution';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { handOverAskedValues } from '@/lib/command/askedValues';
import { ADJUSTMENT_COMMAND_VALUES } from '@/lib/automation/recipe/commandValues/adjustments';
import { readSaidWords } from '@/lib/command/values/spokenWords';
import { newTextSize, startValuesOf } from '@/lib/command/values/startValues';
import { readCommandValues, type AskedExport, type CommandValues, type PhotoSize } from '@/lib/command/commandValues';
import { readLayerCommandId } from '@/lib/command/layerNames';
import { applyTextLayerPatch, readTextLayerValues } from '@/lib/command/values/textLayerWishes';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import { zoomViewportAtCenter } from '@/lib/shell/viewportZoomNavigation';
import { loadLastExportPreset, QUICK_EXPORT_PRESETS, requestExportPreset, type QuickExportPreset } from '@/lib/export/quickPresets';
import { WHOLE_LAYER_FILTER_COMMAND_IDS } from '@/lib/wholeLayerFilterParams';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCropSession } from '@/tools/cropSession';
import { rememberedFilterDialogValues } from '@/ui/dialogs/filterDialogSessionMemory';
import { filterStartValues, markGrowth } from '@/ui/dialogs/filterPatternSize';

export interface AskTool { readonly command: PaletteCommand; readonly values: CommandValues | null }

/** Figures go straight into a command only when nothing else has to be known: a filter starts with its window's own values, one value is all there is. */
export function readToolValues(command: PaletteCommand, words: string, photo: PhotoSize, all: readonly PaletteCommand[]): CommandValues | null {
  const { commandId, layerId } = readLayerCommandId(command.id);
  if (commandId === 'editor.layer.change-text' && layerId !== null) {
    const doc = useEditorStore.getState().document;
    const textValues = doc ? readTextLayerValues(doc, layerId, words) : null;
    if (textValues) return textValues;
  }
  const { id, parameters = [] } = editorCommandDescriptor(command);
  const method = methodOf(id), start = method ? filterStartValues(method, 1) : startValuesOf(id, photo, readSaidWords(words, command.title).text);
  const isWhole = parameters.length === 1 || start !== null || parameters.every(spec => spec.default !== undefined);
  const values = readCommandValues(command, words, photo, all, { specs: isWhole ? parameters : [], start: start ?? {}, staysInSelection: Object.hasOwn(ADJUSTMENT_COMMAND_VALUES, id) });
  return id === 'editor.layer.add-text-layer' && values?.parameters ? { ...values, ...lookOfNewWords(values, readSaidWords(words, command.title), photo) } : values;
}

/** "Big", "in small letters" and "in a curve" say how new words look: their size, and the arc they bend in ("circle" and "wave" the command reads itself). */
function lookOfNewWords({ label, parameters }: CommandValues, { around, text }: ReturnType<typeof readSaidWords>, photo: PhotoSize): Partial<CommandValues> {
  const curve = /\b(?:in|on|along)\s+(?:the\s+|an?\s+)(curve|arch?)\b/u.exec(around)?.[1];
  const said = /\b(?:big|bigger|large|larger|huge|giant)\b/u.test(around) ? 'big' : /\b(?:small|smaller|tiny)\b(?! caps\b)/u.test(around) ? 'small' : undefined;
  const size: EditorCommandParameters = said ? { size: newTextSize(photo, text, said) } : {};
  return curve ? { label: `${label ?? ''}, ${curve}`, parameters: { ...size, ...parameters, bend: 'arc' } } : { parameters: { ...size, ...parameters } };
}

const methodOf = (id: string): string | undefined => Object.keys(WHOLE_LAYER_FILTER_COMMAND_IDS).find(name => WHOLE_LAYER_FILTER_COMMAND_IDS[name] === id);

/**
 * The commands with the figures of their own words on them (`words` by command id), a crop beside a size that needs one,
 * and what is left to set. In a numbered row that crop stands before the size, as it has to be done.
 */
export function toolsWithValues(commands: readonly PaletteCommand[], all: readonly PaletteCommand[], words: ReadonlyMap<string, string> | undefined, photo: PhotoSize | null, numbered = false): { tools: readonly AskTool[]; note: string | null } {
  if (!words || !photo) return { tools: commands.map(command => ({ command, values: null })), note: null };
  const read = commands.map(command => { const said = words.get(command.id); return { command, said, values: said === undefined ? null : readToolValues(command, said, photo, all) }; });
  const tools = read.flatMap(({ command, values }): AskTool[] => {
    const tool = { command, values }, beside = values?.beside;
    if (!beside || commands.some(({ id }) => id === beside.id)) return [tool];
    const other = { command: beside, values: values?.besideValues ?? null };
    return numbered || other.values ? [other, tool] : [tool, other];
  });
  // What one command cannot take, another one for the same words may have taken.
  const notes = [...new Set(words.values())].flatMap(said => {
    const same = read.filter(tool => tool.said === said);
    const took = same.filter(({ values }) => values?.label || values?.beside || values?.cropRatio || values?.said.ratio);
    return (took.length > 0 ? took : same.slice(0, 1)).flatMap(({ values }) => values?.note ?? []);
  });
  return { tools, note: [...new Set(notes)].join(' ') || null };
}

function exportPreset({ format, quality, longEdge, maxBytes }: AskedExport, documentId: string): QuickExportPreset {
  const chosen = format ?? loadLastExportPreset(documentId)?.format ?? 'jpeg';
  const base = QUICK_EXPORT_PRESETS.find(preset => preset.id === chosen) ?? QUICK_EXPORT_PRESETS.find(preset => preset.id === 'jpeg')!;
  return {
    ...base, id: 'asked', format: chosen, quality: quality ?? base.quality, background: chosen === 'jpeg' || chosen === 'bmp' || chosen === 'pdf' ? 'white' : 'transparent',
    size: longEdge ? { kind: 'long-edge', pixels: longEdge } : { kind: 'full' }, ...(maxBytes ? { maxBytes } : {}),
  };
}

/** What the command's own window would start with, and the said values over it: every parameter has to be there. */
function wholeParameters(id: string, said: EditorCommandParameters, document: Document): EditorCommandParameters {
  const method = methodOf(id);
  if (!method) return { ...startValuesOf(id, document, [said.words, said.content].find(one => typeof one === 'string') as string | undefined), ...said };
  const growth = markGrowth(document);
  return { ...(rememberedFilterDialogValues(method, growth) ?? filterStartValues(method, growth)), ...said };
}

/** Runs a command with the values on its button. A command that opens a window gets them as its start, and the person decides there. */
export function runWithValues(command: PaletteCommand, values: CommandValues | null, document: Document | null): unknown {
  if (!values || !document) return command.run();
  if (values.textPatch) {
    if (openTextEditRefusesUndo()) return;
    const layer = findLayerById(document.layers, document.activeLayerId);
    if (!layer?.text || layer.locked || layerHasLockedAncestry(document, layer)) return;
    return useEditorStore.getState().setTextContent(layer.id, applyTextLayerPatch(layer.text, values.textPatch));
  }
  if (values.parameters) {
    const { id } = editorCommandDescriptor(command);
    // The press is the person's own yes; the values pass the same check as an assistant's.
    return executePreparedEditorCommand(prepareEditorCommandExecution([command], { id, confirmed: true, parameters: wholeParameters(id, values.parameters, document) }));
  }
  if (values.window) handOverAskedValues(document.id, values.window);
  if (values.export) requestExportPreset(document.id, exportPreset(values.export, document.id));
  if (values.zoom) return zoomViewportAtCenter(useEditorStore.getState, values.zoom);
  if (values.tool?.color) useEditorStore.getState().setForegroundColor(values.tool.color);
  if (values.tool?.size) useEditorStore.getState().updateToolOptions({ brushSize: values.tool.size });
  if (values.cropRatio) useCropSession.setState({ custom: true, flipped: false, width: values.cropRatio[0], height: values.cropRatio[1] });
  if (values.turn === undefined) return command.run();
  useCropSession.setState({ turnTo: values.turn * Math.PI / 180 });
  try { return command.run(); } finally { useCropSession.setState({ turnTo: null }); }
}
