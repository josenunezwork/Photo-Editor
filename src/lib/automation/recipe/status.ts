import { splitOpVersionedParams } from '@/engine/ops/registry';
import { documentSaveStatusText, documentStructureStatusText, estimateDocumentMemoryBytes, formatBytes } from '@/lib/document/documentStats';
import { effectName } from '@/lib/effect/effectName';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { flattenAllLayersTopDown, type Document } from '@/model/Document';
import { isSmartObjectLayer, type Layer } from '@/model/Layer';
import type { SelectionBounds } from '@/model/Selection';
import type { HistoryState } from '@/state/history';
import type { ExperienceMode } from '@/lib/shell/experienceMode';
import { normalizeEffectComparisonSplit } from '@/lib/effect/effectComparison';
import { lookAreaV1 } from './lookArea';
import { automationExecutionGate, type AutomationExecutionCapability } from './executionGate';

export const AUTOMATION_EXECUTION_UNAVAILABLE_MESSAGE = 'Automation is unavailable because this browser session cannot coordinate edits across tabs. Use a current browser over HTTPS or localhost, or continue editing manually.';

export interface AutomationStatusViewport {
  panX: number;
  panY: number;
  zoom: number;
}

export interface AutomationStatusAdjustment {
  /** Made under a selection, it changes only what was selected: without this a program takes such a step for one on the whole photo and undoes it. */
  changes: 'selected area' | 'whole layer';
  name: string;
  number: number;
  on: boolean;
  strength: number;
  values: Record<string, boolean | number | number[] | string>;
}

export interface AutomationStatusLayerSummary {
  /** The names of its adjustments, newest first. Choose the layer to read their values. */
  adjustments?: string[];
  blendMode: string;
  chosen: boolean;
  name: string;
  number: number;
  opacity: number;
  type: string;
  visible: boolean;
  words?: string;
}

/** One open photo; `number` is its place in the row of tabs, from the left. */
export interface AutomationStatusOpenPhoto {
  inFront: boolean;
  name: string;
  number: number;
}

export interface AutomationStatusLayer {
  /** Local-only list of adjustments newest-first; stripped before status leaves the device. */
  adjustments?: AutomationStatusAdjustment[];
  blendMode: string;
  effectCount: number;
  hasMask: boolean;
  /** Only with a mask: whether it still keeps the layer to exactly the area it was made from (`lookAreaV1`). */
  maskConfines?: boolean;
  id: string;
  locked: boolean;
  name: string;
  opacity: number;
  parentId: string | null;
  styleCount: number;
  type: string;
  visible: boolean;
}

export interface AutomationStatusSelection {
  active: boolean;
  bounds: SelectionBounds | null;
  /**
   * ADR 0031: optional harness-computed selection coverage of the document in
   * basis points. Populated by the Agent Run host from the live Selection
   * model; never guessed from pixels and absent when it cannot be computed.
   */
  coverageBps?: number;
  feather: number;
  height: number;
  width: number;
}

export interface AutomationEditorStatusInput {
  activeTool: string;
  /** Injectable for deterministic callers/tests; defaults to the shared gate. */
  automationExecution?: AutomationExecutionCapability;
  backgroundColor: string;
  builtInRecipeCount: number;
  customRecipeCount: number;
  dirty: boolean;
  document: Document | null;
  experienceMode: ExperienceMode;
  compareEffectsEnabled: boolean;
  compareEffectsPeek: boolean;
  compareEffectsSplit: number;
  foregroundColor: string;
  history: HistoryState;
  /** Every open photo in the order of the tabs. */
  openPhotos?: readonly { readonly id: string; readonly title: string }[];
  inFrontId?: string | null;
  savedProjectName: string | null;
  selectedLayerIds?: readonly string[];
  showGuides?: boolean;
  snapToGuides?: boolean;
  viewport: AutomationStatusViewport;
}

export interface AutomationEditorStatus {
  activeLayer: AutomationStatusLayer | null;
  activeTool: string;
  automationExecution: AutomationExecutionCapability;
  canRunRecipes: boolean;
  colors: {
    background: string;
    foreground: string;
  };
  experienceMode: ExperienceMode;
  effectComparison: {
    active: boolean;
    enabled: boolean;
    peek: boolean;
    split: number;
  };
  document: {
    dpi: number;
    height: number;
    id: string;
    name: string;
    revision: number;
    width: number;
  } | null;
  hasDocument: boolean;
  history: {
    /** Local-only: the names of the latest steps, newest first; stripped before status leaves the device. */
    latestSteps?: string[];
    redoCount: number;
    undoCount: number;
  };
  guides: {
    count: number;
    snapping: boolean;
    visible: boolean;
  };
  /** Local-only top-down list of up to 100 layers; stripped before status leaves the device. */
  layers?: AutomationStatusLayerSummary[];
  memory: {
    bytes: number;
    label: string;
  };
  /** Local-only: the other photos a person has open; stripped before status leaves the device. */
  openPhotos?: AutomationStatusOpenPhoto[];
  recipes: {
    builtIn: number;
    custom: number;
    total: number;
  };
  saveStatus: string;
  selection: AutomationStatusSelection | null;
  structure: {
    effectCount: number;
    groupCount: number;
    hiddenLayerCount: number;
    layerCount: number;
    lockedLayerCount: number;
    maskCount: number;
    statusText: string;
    styleCount: number;
    visibleLayerCount: number;
  };
  viewport: AutomationStatusViewport;
}

const MAX_STATUS_LAYERS = 100;
const MAX_STATUS_STEPS = 20;
const INTERNAL_LUT_PARAM_KEYS = new Set(['assetId', 'digest']);

function isFiniteNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.length > 0 && value.every((entry) => typeof entry === 'number' && Number.isFinite(entry));
}

function adjustmentScalarValues(node: AdjustmentNode): Record<string, boolean | number | number[] | string> {
  const { settings } = splitOpVersionedParams(node.type, node.params);
  const values: Record<string, boolean | number | number[] | string> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (node.type === '3d-lut' && INTERNAL_LUT_PARAM_KEYS.has(key)) continue;
    if (typeof value === 'boolean' || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) {
      values[key] = value;
    } else if (isFiniteNumberArray(value)) {
      values[key] = value.slice();
    }
  }
  return values;
}

function layerAdjustments(layer: Layer): AutomationStatusAdjustment[] {
  const adjustments: AutomationStatusAdjustment[] = [];
  for (let index = layer.effects.length - 1; index >= 0; index -= 1) {
    const node = layer.effects[index]!;
    adjustments.push({
      changes: node.area ? 'selected area' : 'whole layer',
      name: effectName(node),
      number: layer.effects.length - index,
      on: node.enabled,
      strength: typeof node.opacity === 'number' && Number.isFinite(node.opacity) ? node.opacity : 1,
      values: adjustmentScalarValues(node),
    });
  }
  return adjustments;
}

function statusLayers(document: Document | null, selectedLayerIds?: readonly string[]): AutomationStatusLayerSummary[] {
  if (!document) return [];
  const chosenIds = new Set(
    selectedLayerIds && selectedLayerIds.length > 0
      ? selectedLayerIds
      : document.activeLayerId ? [document.activeLayerId] : [],
  );
  const ordered = flattenAllLayersTopDown(document);
  return ordered.slice(0, MAX_STATUS_LAYERS).map((layer, index) => ({
    ...(layer.effects.length > 0 ? { adjustments: layer.effects.map(effectName).reverse() } : {}),
    blendMode: layer.blendMode,
    chosen: chosenIds.has(layer.id),
    name: layer.name,
    number: index + 1,
    opacity: layer.opacity,
    type: layer.text ? 'text' : layer.vector ? 'vector' : isSmartObjectLayer(layer) ? 'smart-object' : layer.type,
    visible: layer.visible,
    ...(layer.text ? { words: layer.text.content } : {}),
  }));
}

function layerStatus(layer: Layer | null, document: Document | null, history: HistoryState): AutomationStatusLayer | null {
  if (!layer || !document) {
    return null;
  }

  return {
    adjustments: layerAdjustments(layer),
    blendMode: layer.blendMode,
    effectCount: layer.effects.length,
    hasMask: layer.hasMask,
    ...(layer.hasMask ? { maskConfines: lookAreaV1(document, layer.id, history.undoStack).kind === 'area' } : {}),
    id: layer.id,
    locked: layer.locked,
    name: layer.name,
    opacity: layer.opacity,
    parentId: layer.parentId,
    styleCount: layer.styles.length,
    type: layer.type,
    visible: layer.visible,
  };
}

function selectionStatus(document: Document | null): AutomationStatusSelection | null {
  if (!document?.selection) {
    return null;
  }

  return {
    active: document.selection.bounds !== null,
    bounds: document.selection.bounds,
    feather: document.selection.feather,
    height: document.selection.height,
    width: document.selection.width,
  };
}

export function automationEditorStatus(input: AutomationEditorStatusInput): AutomationEditorStatus {
  const document = input.document;
  const layers = document?.layers ?? [];
  const activeLayer = document ? layers.find((layer) => layer.id === document.activeLayerId) ?? null : null;
  const memoryBytes = estimateDocumentMemoryBytes(document, input.history);
  const visibleLayerCount = layers.filter((layer) => layer.visible).length;
  const recipeTotal = input.builtInRecipeCount + input.customRecipeCount;
  const automationExecution = input.automationExecution ?? automationExecutionGate.getCapability();

  return {
    activeLayer: layerStatus(activeLayer, document, input.history),
    activeTool: input.activeTool,
    automationExecution,
    canRunRecipes: document !== null && automationExecution.available,
    colors: {
      background: input.backgroundColor,
      foreground: input.foregroundColor,
    },
    experienceMode: input.experienceMode,
    effectComparison: {
      active: input.compareEffectsEnabled || input.compareEffectsPeek,
      enabled: input.compareEffectsEnabled,
      peek: input.compareEffectsPeek,
      split: normalizeEffectComparisonSplit(input.compareEffectsSplit),
    },
    document: document
      ? {
          dpi: document.dpi,
          height: document.height,
          id: document.id,
          name: document.name,
          revision: document.revision,
          width: document.width,
        }
      : null,
    hasDocument: document !== null,
    history: {
      ...(input.history.undoStack.length > 0 ? { latestSteps: input.history.undoStack.slice(-MAX_STATUS_STEPS).reverse().map(({ label }) => label) } : {}),
      redoCount: input.history.redoStack.length,
      undoCount: input.history.undoStack.length,
    },
    guides: {
      count: document?.guides.length ?? 0,
      snapping: input.snapToGuides ?? true,
      visible: input.showGuides ?? true,
    },
    layers: statusLayers(document, input.selectedLayerIds),
    memory: {
      bytes: memoryBytes,
      label: formatBytes(memoryBytes),
    },
    ...(input.openPhotos ? { openPhotos: input.openPhotos.slice(0, MAX_STATUS_LAYERS).map(({ id, title }, index) => ({ inFront: id === input.inFrontId, name: title, number: index + 1 })) } : {}),
    recipes: {
      builtIn: input.builtInRecipeCount,
      custom: input.customRecipeCount,
      total: recipeTotal,
    },
    saveStatus: documentSaveStatusText(document, input.dirty, input.savedProjectName),
    selection: selectionStatus(document),
    structure: {
      effectCount: layers.reduce((total, layer) => total + layer.effects.length, 0),
      groupCount: layers.filter((layer) => layer.type === 'group').length,
      hiddenLayerCount: layers.length - visibleLayerCount,
      layerCount: layers.length,
      lockedLayerCount: layers.filter((layer) => layer.locked).length,
      maskCount: layers.filter((layer) => layer.hasMask).length,
      statusText: documentStructureStatusText(document),
      styleCount: layers.reduce((total, layer) => total + layer.styles.length, 0),
      visibleLayerCount,
    },
    viewport: {
      panX: input.viewport.panX,
      panY: input.viewport.panY,
      zoom: input.viewport.zoom,
    },
  };
}
