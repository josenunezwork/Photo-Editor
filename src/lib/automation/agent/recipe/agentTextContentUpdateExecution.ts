import { findLayerById, layerSourceSize, resolveRunStyle, type Layer, type TextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { resolveAgentLayerHandleV1, type AgentLayerBindingV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { executeExactAgentDocumentCommand } from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { automationExecutionGate, AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE, AutomationExecutionUnavailableError } from '@/lib/automation/recipe/executionGate';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { pageFontIsReady } from '@/lib/text/fontPresence';
import { applyTextCanvasFont, renderTextToPixels, resolveTextEditingLayout } from '@/lib/text/text';
import type { AgentRecipeActionReceiptV1, AgentRecipeDocumentBindingV1, ExecuteAgentRecipeActionOptionsV1 } from './agentRecipeActionExecution';
import { parseAgentTextContentUpdateV1, planAgentTextContentUpdateV1 } from './agentTextContentUpdate';

export type AgentTextContentUpdateCodeV1 = 'committed' | 'committed-renderer-unavailable' | 'commit-state-uncertain'
  | 'invalid-action' | 'document-missing' | 'document-changed' | 'revision-changed' | 'handle-invalid'
  | 'target-incompatible' | 'target-locked' | 'selection-active' | 'ambiguous-formatting' | 'splice-invalid'
  | 'layout-unavailable' | 'text-does-not-fit' | 'capability-unavailable' | 'unsafe' | 'no-op'
  | 'commit-failed' | 'lock-unavailable' | 'aborted';
export interface AgentTextContentUpdateResultV1 {
  readonly code: AgentTextContentUpdateCodeV1;
  readonly receipt?: AgentRecipeActionReceiptV1;
}

function result(code: AgentTextContentUpdateCodeV1, receipt?: AgentRecipeActionReceiptV1): AgentTextContentUpdateResultV1 {
  return Object.freeze({ code, ...(receipt ? { receipt } : {}) });
}

/** Validate the stored parent chain without repairing it or treating a missing parent as a root. */
function textAncestry(layers: readonly Layer[], layer: Layer): readonly Readonly<{ layer: Layer; parentId: string | null }>[] | null {
  const byId = new Map(layers.map(member => [member.id, member]));
  if (byId.size !== layers.length || byId.get(layer.id) !== layer) return null;
  const chain: { layer: Layer; parentId: string | null }[] = [];
  const seen = new Set<string>();
  let current = layer;
  while (true) {
    if (seen.has(current.id)) return null;
    seen.add(current.id);
    chain.push({ layer: current, parentId: current.parentId });
    if (current.parentId === null) return chain;
    const parent = byId.get(current.parentId);
    if (!parent || parent.type !== 'group') return null;
    current = parent;
  }
}

/** History retains pixel snapshots and text identities without retaining the admission's store/history snapshot. */
function textContentResources(documentId: string, before: Layer, after: Layer, width: number, height: number, oldPixels: Uint8Array, newPixels: Uint8Array) {
  // New edits require effective unlock; History and compensation restore already-admitted bytes independently of edit permission.
  const install = (target: Layer, pixels: Uint8Array, expectedText = target === after ? before.text : after.text, requireEditable = false): void => {
    const state = useEditorStore.getState();
    const current = findLayerById(state.document?.layers, before.id);
    if (!state.document || state.document.id !== documentId || !current?.text || current.text !== expectedText
      || !state.resourceBridge?.replaceLayerPixelsChecked) throw new Error('Text backing owner is unavailable.');
    const ancestry = textAncestry(state.document.layers, current);
    if (!ancestry || (requireEditable && ancestry.some(member => member.layer.locked))) throw new Error('Text backing ancestry is unavailable.');
    const bridge = state.resourceBridge;
    const replace = bridge.replaceLayerPixelsChecked;
    if (replace?.call(bridge, target, width, height, pixels) !== true) throw new Error('Text backing replacement is unverified.');
    const latest = useEditorStore.getState();
    if (latest.document !== state.document || latest.history !== state.history || latest.documentReplacementEpoch !== state.documentReplacementEpoch
      || latest.activeLayerId !== state.activeLayerId || latest.selectedLayerIds !== state.selectedLayerIds || latest.activeEditTarget !== state.activeEditTarget
      || latest.resourceBridge !== bridge || bridge.replaceLayerPixelsChecked !== replace
      || ancestry.some(member => findLayerById(latest.document?.layers, member.layer.id) !== member.layer || member.layer.parentId !== member.parentId)
      || (requireEditable && ancestry.some(member => member.layer.locked))) throw new Error('Text backing owner changed during replacement.');
  };
  return {
    redo: () => install(after, newPixels),
    undo: () => install(before, oldPixels),
    installAdmitted: () => install(after, newPixels, before.text, true),
    restoreUnpublished: () => install(before, oldPixels, before.text),
    dispose: () => { oldPixels.fill(0); newPixels.fill(0); },
  };
}

/** Actual layout rejects clipping and type-scale changes before the replacement is rasterized. */
export function agentTextContentFitsV1(text: TextContent, width: number, height: number): 'fits' | 'layout-unavailable' | 'text-does-not-fit' {
  if (typeof document === 'undefined') return 'layout-unavailable';
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return 'layout-unavailable';
  const style = resolveRunStyle(text, text.runs?.find(run => run.start === 0)?.style);
  applyTextCanvasFont(context, style);
  if (!document.fonts || document.fonts.status !== 'loaded' || !pageFontIsReady(context.font, style.fontFamily, text.content)) return 'layout-unavailable';
  context.textBaseline = 'alphabetic';
  const layout = resolveTextEditingLayout(text, context, resolved => {
    applyTextCanvasFont(context, resolved);
    if ('fontStretch' in context) (context as unknown as { fontStretch: string }).fontStretch = `${resolved.fontStretch}%`;
  });
  if (layout.effectiveFontSize !== text.fontSize || layout.editingLines.length > layout.maxLines) return 'text-does-not-fit';
  const left = Math.max(0, text.boxWidth ? text.x : 0);
  const top = Math.max(0, text.boxHeight ? text.y : 0);
  const right = Math.min(width, text.boxWidth ? text.x + text.boxWidth : width);
  const bottom = Math.min(height, text.boxHeight ? text.y + text.boxHeight : height);
  const linesFit = layout.editingLines.every(line => Number.isFinite(line.width) && Number.isFinite(line.height)
    && line.left >= left && line.left + line.width <= right
    && text.y + line.top >= top && text.y + line.top + Math.max(line.height, line.ascent + line.descent) <= bottom);
  if (!linesFit) return 'text-does-not-fit';
  applyTextCanvasFont(context, style);
  context.textAlign = 'left';
  context.textBaseline = layout.legacy ? 'top' : 'alphabetic';
  const tracked = context as { letterSpacing?: string };
  if (style.letterSpacing !== 0) {
    if (typeof tracked.letterSpacing !== 'string') return 'layout-unavailable';
    tracked.letterSpacing = `${style.letterSpacing}px`;
  }
  const glyphsFit = layout.editingLines.every(line => {
    const displayed = style.caps === 'all' ? line.text.toUpperCase() : line.text;
    const metrics = context.measureText(displayed);
    const bounds = [metrics.actualBoundingBoxLeft, metrics.actualBoundingBoxRight, metrics.actualBoundingBoxAscent, metrics.actualBoundingBoxDescent];
    if (!bounds.every(Number.isFinite)) return false;
    // Justification spreads native glyphs across the line's admitted advance width.
    const slack = Math.max(0, line.width - metrics.width);
    const baseline = text.y + (layout.legacy ? line.top : line.baseline - style.baselineShift);
    return line.left - metrics.actualBoundingBoxLeft >= left
      && line.left + metrics.actualBoundingBoxRight + slack <= right
      && baseline - metrics.actualBoundingBoxAscent >= top && baseline + metrics.actualBoundingBoxDescent <= bottom;
  });
  return glyphsFit ? 'fits' : 'text-does-not-fit';
}

/** Exact native text metadata and its captured backing bytes share one history command. */
export async function executeAgentTextContentUpdateV1(
  binding: AgentRecipeDocumentBindingV1,
  layerBinding: AgentLayerBindingV1,
  input: unknown,
  options: ExecuteAgentRecipeActionOptionsV1 = {},
): Promise<AgentTextContentUpdateResultV1> {
  const action = parseAgentTextContentUpdateV1(input);
  if (!action) return result('invalid-action');
  const active = (): boolean => {
    try { return !options.signal?.aborted && options.assertActive?.() !== false; } catch { return false; }
  };
  if (!active()) return result('aborted');
  try {
    return await (options.gate ?? automationExecutionGate).runExclusive(async () => {
      const owner = useEditorStore.getState();
      const before = owner.document;
      if (!active()) return result('aborted');
      if (!before) return result('document-missing');
      if ((options.expectedDocument && before !== options.expectedDocument) || before.id !== binding.documentId) return result('document-changed');
      if (before.revision !== binding.revision) return result('revision-changed');
      if (action.layer !== layerBinding.handle) return result('handle-invalid');
      const resolved = resolveAgentLayerHandleV1(before, layerBinding);
      if (!resolved.ok) return result('handle-invalid');
      const layer = findLayerById(before.layers, resolved.layerId);
      if (!layer || before.activeLayerId !== layer.id || owner.activeLayerId !== layer.id || layer.type !== 'raster' || !layer.text || layer.vector) return result('target-incompatible');
      const ancestry = textAncestry(before.layers, layer);
      if (!ancestry) return result('target-incompatible');
      if (ancestry.some(member => member.layer.locked)) return result('target-locked');
      if (before.selection !== null || owner.activeEditTarget?.kind === 'mask') return result('selection-active');
      const plan = planAgentTextContentUpdateV1(layer.text, action.content);
      if (!plan.ok) return result(plan.reason);
      if (plan.unchanged) return result('no-op');
      const bridge = owner.resourceBridge;
      const read = bridge?.readLayerPixels;
      const replace = bridge?.replaceLayerPixelsChecked;
      if (!bridge || !read || !replace || !options.assessLiveCapability) return result('capability-unavailable');
      const size = layerSourceSize(layer);
      const bytes = size.w * size.h * 4;
      if (!Number.isSafeInteger(bytes) || bytes <= 0 || !admitPredictedDocumentByteGrowth({ beforeDocument: before,
        predictedAfterRetainedBytes: estimateDocumentRetainedBytes(before), historyBytes: owner.history.estimatedMemoryBytes,
        additionalCommandHistoryBytes: bytes * 2 }).admitted) return result('unsafe');
      const baseContent = layer.text.content;
      const baseText = layer.text;
      const owns = (requireEditable = true): boolean => {
        const state = useEditorStore.getState();
        return state.document === before && before.revision === binding.revision
          && state.documentReplacementEpoch === owner.documentReplacementEpoch && state.history === owner.history
          && state.activeLayerId === owner.activeLayerId && state.selectedLayerIds === owner.selectedLayerIds
          && state.activeEditTarget === owner.activeEditTarget && state.resourceBridge === bridge
          && bridge.readLayerPixels === read && bridge.replaceLayerPixelsChecked === replace
          && findLayerById(before.layers, layer.id) === layer && layer.text === baseText && layer.text.content === baseContent
          && ancestry.every(member => findLayerById(before.layers, member.layer.id) === member.layer && member.layer.parentId === member.parentId)
          && (!requireEditable || ancestry.every(member => !member.layer.locked));
      };
      const admitted = options.assessLiveCapability({ kind: 'text', width: size.w, height: size.h }, before);
      if (!owns() || !active()) return result('aborted');
      if (admitted !== 'ok') return result(admitted);
      const fit = agentTextContentFitsV1(plan.text, size.w, size.h);
      if (!owns() || !active()) return result('aborted');
      if (fit !== 'fits') return result(fit);
      const snapshot = read.call(bridge, layer);
      if (!owns() || !active()) return result('aborted');
      if (!snapshot || snapshot.width !== size.w || snapshot.height !== size.h || snapshot.data.length !== bytes) return result('capability-unavailable');
      const oldPixels = snapshot.data.slice();
      const newPixels = renderTextToPixels(plan.text, size.w, size.h);
      if (!owns() || !active()) { oldPixels.fill(0); newPixels.fill(0); return result('aborted'); }
      if (newPixels.length !== bytes || !newPixels.some((value, index) => index % 4 === 3 && value !== 0)) return result('layout-unavailable');
      const after = { ...before, layers: before.layers.map(current => current === layer ? { ...current, text: plan.text } : current) };
      const nextLayer = findLayerById(after.layers, layer.id)!;
      const resources = textContentResources(before.id, layer, nextLayer, size.w, size.h, oldPixels, newPixels);
      let installed = false;
      let published = false;
      const exact = await executeExactAgentDocumentCommand<AgentRecipeActionReceiptV1>({
        expectedDocument: before, label: 'Edit text', executionAuthority: AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE,
        signal: options.signal, assertActive: () => active() && owns(),
        build: () => ({ ok: true, after, receipt: { revisionBefore: before.revision, revisionAfter: before.revision + 1 } }),
        resourceRedo: resources.redo, resourceUndo: resources.undo,
        resourceMemoryBytes: bytes * 2,
        resourceDisposeRetainedData: resources.dispose,
        onExactPublication: publication => { published = true; options.onExactPublication?.(publication); },
        withPublication: publish => {
          if (!owns() || !active()) return;
          installed = true;
          resources.installAdmitted();
          if (!owns() || !active()) return;
          publish();
        },
      });
      if (exact.code === 'committed') {
        return result(useEditorStore.getState().resourceBridge === bridge ? 'committed' : 'committed-renderer-unavailable', exact.receipt);
      }
      if (exact.code === 'commit-state-uncertain' || published) return result('commit-state-uncertain');
      if (installed) {
        if (!owns(false)) return result('commit-state-uncertain');
        try { resources.restoreUnpublished(); } catch { return result('commit-state-uncertain'); }
      }
      oldPixels.fill(0); newPixels.fill(0);
      return result(exact.code === 'cancelled' ? 'aborted' : exact.code === 'plan-rejected' ? 'commit-failed' : exact.code);
    }, { signal: options.signal });
  } catch (error) {
    return result(!active() ? 'aborted' : error instanceof AutomationExecutionUnavailableError ? 'lock-unavailable' : 'commit-failed');
  }
}
