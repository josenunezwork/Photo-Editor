import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { clsx } from 'clsx';
import {
  AlignCenter,
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignHorizontalJustifyStart,
  AlignLeft,
  AlignRight,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bold,
  Copy,
  Crop,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FileImage,
  FileText,
  FlipHorizontal,
  FlipVertical,
  GripVertical,
  Italic,
  Layers,
  Maximize2,
  Plus,
  RotateCcw,
  RotateCw,
  Scissors,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

import {
  CHANNEL_LABELS,
  COLOR_CURVE_CHANNELS,
  HUE_RANGE_LABELS,
  SELECTIVE_COLOR_RANGES,
  defaultCurveMap,
  defaultLevelsMap,
  getOpDefinition,
  isCurveMap,
  isLevelsMap,
  opDefinitionsByCategory,
  type OpDefinition,
  type ParamSpec,
} from '@/engine/ops/registry';
import type {
  AdjustmentNode,
  AdjustmentParamValue,
  CurveChannel,
  CurveControlPoint,
  CurveMap,
  LevelsChannel,
  LevelsMap,
} from '@/model/AdjustmentNode';
import { LAYER_STYLE_PRESETS, layerStylePresetButtonMeta } from '@/engine/layerStylePresets';
import {
  OP_PRESETS,
  opPresetButtonMeta,
  validOpPresetNodeCount,
  type OpPreset,
} from '@/engine/ops/presets';
import {
  effectOpacityPercent,
  effectPresetSaveMeta,
  effectPresetSearchEmptyState,
  effectRowMetaText,
  effectStackToggleMeta,
  emptyEffectQuickStartOptions,
  filterEffectPresets,
} from '@/lib/effectMeta';
import { clipboardErrorMessage, copyTextToClipboard } from '@/lib/clipboardText';
import { effectSoloControlMeta } from '@/lib/effectSoloPreview';
import {
  LAYER_STYLE_LABELS,
  adjacentLayerStyleOption,
  emptyLayerStyleQuickStartOptions,
  filterLayerStylePresets,
  filterLayerStyleOptions,
  firstLayerStyleOption,
  layerStyleAddOptions,
  layerStyleMetaText,
  layerStylePresetSaveMeta,
  layerStylePresetSearchEmptyState,
  layerStyleSearchEmptyState,
  layerStyleStackToggleMeta,
} from '@/lib/layerStyleMeta';
import { layerClipboardPayload, layerCssClassName, type LayerClipboardFormat } from '@/lib/layerCss';
import { adjacentOp, countOps, filterOpCategories, firstOp, flattenOps, opDescription, opSearchEmptyState } from '@/lib/opSearch';
import { sourceByteSizeLabel, sourceFingerprintLabel } from '@/lib/image/sourceProvenance';
import {
  DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
  PANEL_DOCK_AUXILIARY_RESET_EVENT,
  inspectorDisclosurePrefsWith,
  loadInspectorDisclosurePrefs,
  persistInspectorDisclosurePrefs,
  type InspectorDisclosureId,
  type InspectorDisclosurePrefs,
} from '@/lib/panelDock';
import {
  layerPositionDisabledReason,
  layerRotationDegrees,
  layerRotationRadians,
  pixelLayerFitDisabledReason,
  propertiesPanelEmptyState,
  type PropertiesPanelEmptyAction,
} from '@/lib/propertiesPanelState';
import { textLayerClipboardPayload, textLayerHandoffDetail, type TextLayerClipboardFormat } from '@/lib/textCss';
import {
  TEXT_STYLE_PRESETS,
  countTextStylePresets,
  filterTextStylePresets,
  textStylePresetButtonMeta,
  textStylePresetSearchEmptyState,
} from '@/lib/textStylePresets';
import { textAlignToggleItems, textStyleToggleMeta } from '@/lib/toolStatus';
import type { HistogramData } from '@/model/Histogram';
import { layerSourceSize, layerStyleDefaultParams, type Layer, type LayerStyleType } from '@/model/Layer';
import {
  useEditorStore,
  type EffectDropPosition,
  type LayerAlignKind,
  type LayerAlignTarget,
  type LayerAnchor,
} from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ConfirmDialog, Dialog, DraftNumberInput, IconButton, NumberInput, ScrubValue, SearchInput, Select, Slider, ToggleGroup, Tooltip, TooltipIconButton } from '@/ui/primitives';
import { resolveTextDraft } from '@/ui/primitives/draftInput';
import { DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import { FontBrowser } from './FontBrowser';
import { stackMoveTarget } from './stackReorder';

const TONE_CHANNELS: LevelsChannel[] = ['value', 'red', 'green', 'blue'];
const BALANCE_RANGES = ['Shadows', 'Midtones', 'Highlights'];
const EMPTY_EFFECT_QUICK_STARTS = emptyEffectQuickStartOptions();
const EMPTY_LAYER_STYLE_QUICK_STARTS = emptyLayerStyleQuickStartOptions();
const LOOK_PRESET_AUDITION_HELP_ID = 'look-preset-audition-help';
const EFFECT_SOLO_HELP_ID = 'effect-solo-preview-help';
const LOOK_PRESET_HOVER_DELAY_MS = 120;
const TEXT_HANDOFF_FORMAT_OPTIONS: Array<{ value: TextLayerClipboardFormat; label: string }> = [
  { value: 'text', label: 'Text' },
  { value: 'css', label: 'CSS' },
  { value: 'html', label: 'HTML' },
  { value: 'html-css', label: 'HTML+CSS' },
  { value: 'svg', label: 'SVG' },
];
const LAYER_HANDOFF_FORMAT_OPTIONS: Array<{ value: LayerClipboardFormat; label: string }> = [
  { value: 'css', label: 'CSS' },
  { value: 'html', label: 'HTML' },
  { value: 'html-css', label: 'HTML+CSS' },
];
const LAYER_ANCHOR_OPTIONS: Array<{ anchor: LayerAnchor; label: string }> = [
  { anchor: 'top-left', label: 'Top left' },
  { anchor: 'top-center', label: 'Top center' },
  { anchor: 'top-right', label: 'Top right' },
  { anchor: 'center-left', label: 'Center left' },
  { anchor: 'center', label: 'Center' },
  { anchor: 'center-right', label: 'Center right' },
  { anchor: 'bottom-left', label: 'Bottom left' },
  { anchor: 'bottom-center', label: 'Bottom center' },
  { anchor: 'bottom-right', label: 'Bottom right' },
];

interface InspectorDisclosureProps {
  children: ReactNode;
  id: InspectorDisclosureId;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  summary: string;
  title: string;
}

function InspectorDisclosure({ children, id, onOpenChange, open, summary, title }: InspectorDisclosureProps) {
  const contentId = 'inspector-disclosure-' + id;
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <section className="overflow-hidden rounded border border-border bg-input" data-inspector-section={id}>
      <button
        aria-controls={contentId}
        aria-expanded={open}
        className="focus-ring flex min-h-9 w-full min-w-0 items-center gap-2 bg-panel-raised px-3 py-1.5 text-left transition-colors duration-150 ease-pro hover:bg-hover"
        onClick={() => onOpenChange(!open)}
        type="button"
      >
        <Chevron aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-primary">{title}</span>
        <span className="numeric max-w-[48%] truncate text-right text-[10px] text-muted">{summary}</span>
      </button>
      {open ? <div id={contentId}>{children}</div> : null}
    </section>
  );
}

function InspectorInlineDisclosure({ children, id, onOpenChange, open, summary, title }: InspectorDisclosureProps) {
  const contentId = 'inspector-inline-disclosure-' + id;
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <div className="border-t border-border" data-inspector-section={id}>
      <button
        aria-controls={contentId}
        aria-expanded={open}
        className="focus-ring flex min-h-8 w-full min-w-0 items-center gap-2 px-3 py-1.5 text-left transition-colors duration-150 ease-pro hover:bg-hover"
        onClick={() => onOpenChange(!open)}
        type="button"
      >
        <Chevron aria-hidden="true" className="h-3 w-3 shrink-0 text-muted" />
        <span className="min-w-0 flex-1 truncate text-[10px] font-semibold uppercase tracking-normal text-muted">{title}</span>
        <span className="numeric max-w-[52%] truncate text-right text-[10px] text-secondary">{summary}</span>
      </button>
      {open ? <div id={contentId}>{children}</div> : null}
    </div>
  );
}

function LayerAnchorGlyph({ anchor }: { anchor: LayerAnchor }) {
  return (
    <span aria-hidden="true" className="grid h-3.5 w-3.5 grid-cols-3 gap-px">
      {LAYER_ANCHOR_OPTIONS.map((option) => (
        <span
          className={clsx(
            'h-1 w-1 rounded-full border border-border bg-input',
            option.anchor === anchor && 'border-accent bg-accent',
          )}
          key={option.anchor}
        />
      ))}
    </span>
  );
}

function PropertiesEmptyActionIcon({ kind }: { kind: PropertiesPanelEmptyAction['kind'] }) {
  if (kind === 'open-file') {
    return <FileImage aria-hidden="true" className="h-3.5 w-3.5" />;
  }

  if (kind === 'try-sample') {
    return <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />;
  }

  if (kind === 'add-layer') {
    return <Layers aria-hidden="true" className="h-3.5 w-3.5" />;
  }

  return <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5" />;
}

export function PropertiesPanel({ active = true }: { active?: boolean }) {
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const activeLayerId = useEditorStore((state) => state.activeLayerId);
  const selectedEffectId = useEditorStore((state) => state.selectedEffectId);
  const effectSoloTarget = useEditorStore((state) => state.effectSoloTarget);
  const bridge = useEditorStore((state) => state.resourceBridge);
  const selectEffect = useEditorStore((state) => state.selectEffect);
  const addLayer = useEditorStore((state) => state.addLayer);
  const addEffectToActiveLayer = useEditorStore((state) => state.addEffectToActiveLayer);
  const applyPreset = useEditorStore((state) => state.applyPreset);
  const customPresets = useEditorStore((state) => state.customPresets);
  const saveCurrentLayerAsPreset = useEditorStore((state) => state.saveCurrentLayerAsPreset);
  const deleteCustomPreset = useEditorStore((state) => state.deleteCustomPreset);
  const addAdjustmentLayer = useEditorStore((state) => state.addAdjustmentLayer);
  const toggleEffect = useEditorStore((state) => state.toggleEffect);
  const duplicateEffect = useEditorStore((state) => state.duplicateEffect);
  const setEffectStackEnabled = useEditorStore((state) => state.setEffectStackEnabled);
  const deleteEffect = useEditorStore((state) => state.deleteEffect);
  const reorderEffect = useEditorStore((state) => state.reorderEffect);
  const setEffectParam = useEditorStore((state) => state.setEffectParam);
  const resetEffectParams = useEditorStore((state) => state.resetEffectParams);
  const setEffectOpacity = useEditorStore((state) => state.setEffectOpacity);
  const previewEffectOpacity = useEditorStore((state) => state.previewEffectOpacity);
  const beginEffectParamChange = useEditorStore((state) => state.beginEffectParamChange);
  const previewEffectParam = useEditorStore((state) => state.previewEffectParam);
  const commitEffectParamChange = useEditorStore((state) => state.commitEffectParamChange);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [effectDropIndicator, setEffectDropIndicator] = useState<{ nodeId: string; position: EffectDropPosition } | null>(
    null,
  );
  const [histogram, setHistogram] = useState<HistogramData | null>(null);
  const [inspectorDisclosures, setInspectorDisclosures] = useState<InspectorDisclosurePrefs>(loadInspectorDisclosurePrefs);
  const activeLayer = document?.layers.find((layer) => layer.id === activeLayerId) ?? null;
  const selectedNode = activeLayer?.effects.find((effect) => effect.id === selectedEffectId) ?? activeLayer?.effects[0] ?? null;
  const hasSelection = Boolean(document?.selection?.bounds);
  const categories = useMemo(opDefinitionsByCategory, []);
  const [addPopoverOpen, setAddPopoverOpen] = useState(false);
  const [opSearch, setOpSearch] = useState('');
  const [lookPresetSearch, setLookPresetSearch] = useState('');
  const [previewingLookPresetId, setPreviewingLookPresetId] = useState<string | null>(null);
  const [lookPresetAnnouncement, setLookPresetAnnouncement] = useState('');
  const previewingLookPresetIdRef = useRef<string | null>(null);
  const previewingLookPresetRef = useRef<OpPreset | null>(null);
  const previewingLookLayerIdRef = useRef<string | null>(null);
  const pendingLookPresetIdRef = useRef<string | null>(null);
  const pendingLookPresetRef = useRef<OpPreset | null>(null);
  const lookPreviewTimerRef = useRef<number | null>(null);
  const hoveredLookPresetIdRef = useRef<string | null>(null);
  const focusedLookPresetIdRef = useRef<string | null>(null);
  const focusedLookPresetRef = useRef<OpPreset | null>(null);
  const suppressLookFocusPreviewRef = useRef(false);
  const [activeOpType, setActiveOpType] = useState<OpDefinition['type'] | null>(null);
  const opSearchInputRef = useRef<HTMLInputElement | null>(null);
  const activeOpButtonRef = useRef<HTMLButtonElement | null>(null);
  const [saveLookDialogOpen, setSaveLookDialogOpen] = useState(false);
  const [saveLookName, setSaveLookName] = useState('Custom Look');
  const [deletePresetId, setDeletePresetId] = useState<string | null>(null);
  const filteredCategories = useMemo(() => filterOpCategories(categories, opSearch), [categories, opSearch]);
  const visibleOpCount = countOps(filteredCategories);
  const totalOpCount = countOps(categories);
  const firstVisibleOp = firstOp(filteredCategories);
  const visibleOps = useMemo(() => flattenOps(filteredCategories), [filteredCategories]);
  const activeVisibleOp = visibleOps.find((op) => op.type === activeOpType) ?? firstVisibleOp;
  const opSearchActive = opSearch.trim().length > 0;
  const opEmptyState = filteredCategories.length === 0 ? opSearchEmptyState(opSearch) : null;
  const filteredBuiltInLookPresets = useMemo(() => filterEffectPresets(OP_PRESETS, lookPresetSearch), [lookPresetSearch]);
  const filteredCustomLookPresets = useMemo(() => filterEffectPresets(customPresets, lookPresetSearch), [customPresets, lookPresetSearch]);
  const visibleLookPresetCount = filteredBuiltInLookPresets.length + filteredCustomLookPresets.length;
  const totalLookPresetCount = OP_PRESETS.length + customPresets.length;
  const lookPresetEmptyState = visibleLookPresetCount === 0 ? effectPresetSearchEmptyState(lookPresetSearch) : null;
  const emptyState = !activeLayer ? propertiesPanelEmptyState(Boolean(document)) : null;
  const canAddToLayer = activeLayer?.type === 'raster' || activeLayer?.type === 'adjustment';
  const visibleLookPresetIds = useMemo(
    () => new Set([...filteredBuiltInLookPresets, ...filteredCustomLookPresets].map((preset) => preset.id)),
    [filteredBuiltInLookPresets, filteredCustomLookPresets],
  );
  const setInspectorDisclosureOpen = useCallback((section: InspectorDisclosureId, open: boolean) => {
    setInspectorDisclosures((current) => {
      const next = inspectorDisclosurePrefsWith(current, section, open);

      if (next !== current) {
        persistInspectorDisclosurePrefs(next);
      }

      return next;
    });
  }, []);

  const cancelPendingLookPreview = useCallback(() => {
    if (lookPreviewTimerRef.current !== null) {
      window.clearTimeout(lookPreviewTimerRef.current);
      lookPreviewTimerRef.current = null;
    }

    pendingLookPresetIdRef.current = null;
    pendingLookPresetRef.current = null;
  }, []);

  const stopLookPresetPreview = useCallback((presetId?: string) => {
    const currentPresetId = previewingLookPresetIdRef.current;
    const pendingPresetId = pendingLookPresetIdRef.current;
    const currentMatches = !presetId || currentPresetId === presetId;
    const pendingMatches = !presetId || pendingPresetId === presetId;

    if (!currentMatches && !pendingMatches) {
      return false;
    }

    if (pendingMatches) {
      cancelPendingLookPreview();
    }

    if (!currentMatches) {
      return true;
    }

    if (currentPresetId && previewingLookLayerIdRef.current) {
      actions?.previewLookPreset({
        kind: 'hide',
        layerId: previewingLookLayerIdRef.current,
        presetId: currentPresetId,
      });
    } else if (!presetId) {
      actions?.previewLookPreset({ kind: 'clear' });
    }

    previewingLookPresetIdRef.current = null;
    previewingLookPresetRef.current = null;
    previewingLookLayerIdRef.current = null;
    setPreviewingLookPresetId(null);
    return true;
  }, [actions, cancelPendingLookPreview]);

  useEffect(() => {
    const resetAuxiliaryLayout = () => {
      stopLookPresetPreview();
      setInspectorDisclosures({ ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS });
    };

    window.addEventListener(PANEL_DOCK_AUXILIARY_RESET_EVENT, resetAuxiliaryLayout);
    return () => window.removeEventListener(PANEL_DOCK_AUXILIARY_RESET_EVENT, resetAuxiliaryLayout);
  }, [stopLookPresetPreview]);

  const startLookPresetPreview = useCallback((preset: OpPreset) => {
    if (!active || !actions || !activeLayer || !canAddToLayer || validOpPresetNodeCount(preset) === 0) {
      return false;
    }

    cancelPendingLookPreview();
    actions.previewEffectSolo(null);
    const shown = actions.previewLookPreset({ kind: 'show', layerId: activeLayer.id, preset });

    if (!shown) {
      return false;
    }

    setLookPresetAnnouncement('');
    previewingLookPresetIdRef.current = preset.id;
    previewingLookPresetRef.current = preset;
    previewingLookLayerIdRef.current = activeLayer.id;
    setPreviewingLookPresetId(preset.id);
    return true;
  }, [active, actions, activeLayer, canAddToLayer, cancelPendingLookPreview]);

  const scheduleLookPresetPreview = useCallback((preset: OpPreset) => {
    cancelPendingLookPreview();
    pendingLookPresetIdRef.current = preset.id;
    pendingLookPresetRef.current = preset;
    lookPreviewTimerRef.current = window.setTimeout(() => {
      lookPreviewTimerRef.current = null;

      if (hoveredLookPresetIdRef.current === preset.id) {
        startLookPresetPreview(preset);
      } else {
        pendingLookPresetIdRef.current = null;
        pendingLookPresetRef.current = null;
      }
    }, LOOK_PRESET_HOVER_DELAY_MS);
  }, [cancelPendingLookPreview, startLookPresetPreview]);

  useEffect(() => {
    return () => {
      cancelPendingLookPreview();
      actions?.previewLookPreset({ kind: 'clear' });
    };
  }, [actions, cancelPendingLookPreview]);

  useEffect(() => {
    hoveredLookPresetIdRef.current = null;
    focusedLookPresetIdRef.current = null;
    focusedLookPresetRef.current = null;
    stopLookPresetPreview();
  }, [active, activeLayerId, document?.id, document?.revision, stopLookPresetPreview]);

  useEffect(() => {
    setLookPresetAnnouncement('');
  }, [activeLayerId, document?.id]);

  useEffect(() => {
    const previewId = previewingLookPresetIdRef.current ?? pendingLookPresetIdRef.current;

    if (previewId && !visibleLookPresetIds.has(previewId)) {
      stopLookPresetPreview(previewId);
    }
  }, [stopLookPresetPreview, visibleLookPresetIds]);

  useEffect(() => {
    const clearTransientLook = () => stopLookPresetPreview();
    const clearHiddenLook = () => {
      if (window.document.visibilityState === 'hidden') {
        stopLookPresetPreview();
      }
    };

    window.addEventListener('blur', clearTransientLook);
    window.document.addEventListener('visibilitychange', clearHiddenLook);

    return () => {
      window.removeEventListener('blur', clearTransientLook);
      window.document.removeEventListener('visibilitychange', clearHiddenLook);
    };
  }, [stopLookPresetPreview]);

  useEffect(() => {
    if (!selectedEffectId && activeLayer?.effects[0]) {
      selectEffect(activeLayer.effects[0].id);
    }
  }, [activeLayer, selectEffect, selectedEffectId]);

  useEffect(() => {
    if (!addPopoverOpen) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      opSearchInputRef.current?.focus();
      opSearchInputRef.current?.select();
    });

    return () => window.cancelAnimationFrame(frame);
  }, [addPopoverOpen]);

  useEffect(() => {
    if (!addPopoverOpen) {
      return;
    }

    const activeStillVisible = activeOpType ? visibleOps.some((op) => op.type === activeOpType) : false;
    const nextActiveType = activeStillVisible ? activeOpType : (visibleOps[0]?.type ?? null);

    if (nextActiveType !== activeOpType) {
      setActiveOpType(nextActiveType);
    }
  }, [activeOpType, addPopoverOpen, visibleOps]);

  useEffect(() => {
    if (!addPopoverOpen || !activeOpType) {
      return;
    }

    activeOpButtonRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeOpType, addPopoverOpen]);

  useEffect(() => {
    if (!active || !activeLayer || !bridge) {
      setHistogram(null);
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      setHistogram(bridge.captureHistogram(activeLayer));
    });

    return () => window.cancelAnimationFrame(frame);
  }, [active, activeLayer, bridge, document?.revision]);

  const runEmptyStateAction = (kind: PropertiesPanelEmptyAction['kind']) => {
    if (kind === 'open-file') {
      void actions?.openFilePicker();
    } else if (kind === 'try-sample') {
      void actions?.createSample();
    } else if (kind === 'add-layer') {
      addLayer();
    } else {
      addAdjustmentLayer('curves');
    }
  };

  if (!activeLayer) {
    const state = emptyState ?? propertiesPanelEmptyState(Boolean(document));

    return (
      <div className="space-y-3 p-3">
        <div className="rounded border border-dashed border-border bg-input px-3 py-5 text-center">
          <SlidersHorizontal aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
          <div className="text-[12px] font-medium text-secondary">{state.title}</div>
          <div className="mx-auto mt-1 max-w-[220px] text-[11px] leading-4 text-muted">{state.body}</div>
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            {state.actions.map((action) => (
              <button
                className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                disabled={(action.kind === 'open-file' || action.kind === 'try-sample') && !actions}
                key={action.kind}
                onClick={() => runEmptyStateAction(action.kind)}
                type="button"
              >
                <PropertiesEmptyActionIcon kind={action.kind} />
                {action.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const closeAddPopover = () => {
    setAddPopoverOpen(false);
    setActiveOpType(null);
  };
  const submitOp = (op: OpDefinition, asAdjustmentLayer: boolean) => {
    if (asAdjustmentLayer || !canAddToLayer) {
      addAdjustmentLayer(op.type);
    } else {
      addEffectToActiveLayer(op.type);
    }

    closeAddPopover();
  };
  const submitActiveOp = (asAdjustmentLayer: boolean) => {
    if (activeVisibleOp) {
      submitOp(activeVisibleOp, asAdjustmentLayer);
    }
  };
  const moveActiveOp = (direction: -1 | 1) => {
    setActiveOpType((currentType) => adjacentOp(filteredCategories, currentType, direction)?.type ?? null);
  };
  const openSaveLookDialog = () => {
    if (activeLayer.effects.length === 0) {
      return;
    }

    setSaveLookName(activeLayer.name.trim() ? activeLayer.name.trim() + ' Look' : 'Custom Look');
    setSaveLookDialogOpen(true);
  };
  const submitSaveLook = () => {
    saveCurrentLayerAsPreset(saveLookName);
    setSaveLookDialogOpen(false);
  };
  const presetPendingDelete = customPresets.find((preset) => preset.id === deletePresetId) ?? null;
  const confirmDeletePreset = () => {
    if (deletePresetId) {
      deleteCustomPreset(deletePresetId);
      setDeletePresetId(null);
    }
  };
  const layerKindLabel = activeLayer.text
    ? 'Text layer'
    : activeLayer.type === 'adjustment'
      ? 'Adjustment layer'
      : activeLayer.type === 'group'
        ? 'Group layer'
        : 'Raster layer';
  const effectCount = activeLayer.effects.length;
  const enabledEffectCount = activeLayer.effects.filter((effect) => effect.enabled).length;
  const effectStackToggle = effectStackToggleMeta(activeLayer.name, effectCount, enabledEffectCount);
  const saveLookMeta = effectPresetSaveMeta(effectCount);
  const EffectStackIcon = effectStackToggle.nextEnabled ? Eye : EyeOff;
  const effectSoloActive = Boolean(
    document
    && selectedEffectId
    && effectSoloTarget?.documentId === document.id
    && effectSoloTarget.layerId === activeLayer.id
    && effectSoloTarget.nodeId === selectedEffectId,
  );
  const effectSoloMeta = effectSoloControlMeta(activeLayer, selectedEffectId, effectSoloActive);
  const effectSoloDisabled = !actions || effectSoloMeta.disabled;
  const toggleEffectSolo = () => {
    if (effectSoloDisabled || !actions || !document || !selectedEffectId) {
      return;
    }

    stopLookPresetPreview();
    actions.previewEffectSolo(effectSoloActive
      ? null
      : { documentId: document.id, layerId: activeLayer.id, nodeId: selectedEffectId });
  };
  const handleLookPresetPointerEnter = (preset: OpPreset, event: PointerEvent<HTMLButtonElement>) => {
    if ((event.pointerType !== 'mouse' && event.pointerType !== 'pen') || event.buttons !== 0) {
      return;
    }

    hoveredLookPresetIdRef.current = preset.id;
    scheduleLookPresetPreview(preset);
  };
  const handleLookPresetPointerLeave = (presetId: string) => {
    suppressLookFocusPreviewRef.current = false;

    if (hoveredLookPresetIdRef.current === presetId) {
      hoveredLookPresetIdRef.current = null;
    }

    if (focusedLookPresetIdRef.current !== presetId) {
      const wasPreviewing = previewingLookPresetIdRef.current === presetId;
      const focusedPreset = focusedLookPresetRef.current;
      stopLookPresetPreview(presetId);

      if (wasPreviewing && focusedPreset && focusedPreset.id !== presetId) {
        startLookPresetPreview(focusedPreset);
      }
    } else if (pendingLookPresetIdRef.current === presetId) {
      cancelPendingLookPreview();
    }
  };
  const handleLookPresetPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    suppressLookFocusPreviewRef.current = true;

    if (event.pointerType === 'touch') {
      hoveredLookPresetIdRef.current = null;
      stopLookPresetPreview();
    }
  };
  const handleLookPresetFocus = (preset: OpPreset) => {
    if (suppressLookFocusPreviewRef.current) {
      suppressLookFocusPreviewRef.current = false;
      focusedLookPresetIdRef.current = null;
      focusedLookPresetRef.current = null;
      return;
    }

    focusedLookPresetIdRef.current = preset.id;
    focusedLookPresetRef.current = preset;
    startLookPresetPreview(preset);
  };
  const handleLookPresetBlur = (presetId: string) => {
    if (focusedLookPresetIdRef.current === presetId) {
      focusedLookPresetIdRef.current = null;
      focusedLookPresetRef.current = null;
    }

    if (hoveredLookPresetIdRef.current !== presetId) {
      stopLookPresetPreview(presetId);
    }
  };
  const handleLookPresetKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape') {
      const canceledPreset = previewingLookPresetRef.current ?? pendingLookPresetRef.current;

      if (canceledPreset) {
        event.preventDefault();
        event.stopPropagation();
        stopLookPresetPreview();
        setLookPresetAnnouncement(canceledPreset.label + ' preview canceled. Original appearance restored.');
      }
      return;
    }

    if (['Enter', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.stopPropagation();
    }
  };
  const applyLookPreset = (preset: OpPreset) => {
    suppressLookFocusPreviewRef.current = false;
    stopLookPresetPreview(preset.id);
    applyPreset(preset.id);
    const nodeCount = validOpPresetNodeCount(preset);
    setLookPresetAnnouncement(
      preset.label + ' applied. ' + nodeCount.toString() + ' editable adjustment '
      + (nodeCount === 1 ? 'node' : 'nodes') + ' added as one undoable step.',
    );
  };

  return (
    <div className="flex min-h-0 flex-col gap-3 p-3">
      {activeLayer.text ? (
        <TextEditorSection
          layer={activeLayer}
          onTextHandoffOpenChange={(open) => setInspectorDisclosureOpen('text-handoff', open)}
          onTextStylesOpenChange={(open) => setInspectorDisclosureOpen('text-styles', open)}
          textHandoffOpen={inspectorDisclosures['text-handoff']}
          textStylesOpen={inspectorDisclosures['text-styles']}
        />
      ) : null}

      {activeLayer.type === 'raster' ? (
        <InspectorDisclosure
          id="source-provenance"
          onOpenChange={(open) => setInspectorDisclosureOpen('source-provenance', open)}
          open={inspectorDisclosures['source-provenance']}
          summary={activeLayer.sourceProvenance ? 'Embedded pixels · not linked' : 'No metadata · not linked'}
          title="Source file"
        >
          <RasterSourceDetails layer={activeLayer} />
        </InspectorDisclosure>
      ) : null}

      <div className="rounded border border-border bg-input" data-inspector-primary={activeLayer.text ? 'effects-secondary' : 'effects'}>
        <div className="flex items-center justify-between border-b border-border bg-panel-raised px-3 py-2">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-primary">Adjustments &amp; Filters</div>
            <div className="truncate text-[10px] uppercase tracking-normal text-muted">{activeLayer.name} · {layerKindLabel}</div>
          </div>
          <div className="flex items-center gap-1">
            <TooltipIconButton
              active={effectStackToggle.active}
              disabled={effectCount === 0}
              label={effectStackToggle.ariaLabel}
              onClick={() => setEffectStackEnabled(activeLayer.id, effectStackToggle.nextEnabled)}
              side="bottom"
              size="sm"
              tooltip={effectStackToggle.tooltip}
            >
              <EffectStackIcon aria-hidden="true" className="h-3.5 w-3.5" />
            </TooltipIconButton>
            <Tooltip content={effectSoloMeta.tooltip} side="bottom">
              <button
                aria-describedby={EFFECT_SOLO_HELP_ID}
                aria-disabled={effectSoloDisabled}
                aria-label={effectSoloMeta.ariaLabel}
                aria-pressed={effectSoloActive}
                className={clsx(
                  'focus-ring inline-flex h-7 min-w-[40px] items-center justify-center rounded border px-2 text-[11px] font-medium transition-colors duration-150 ease-pro',
                  effectSoloDisabled
                    ? 'cursor-not-allowed border-border bg-input text-muted opacity-40'
                    : effectSoloActive
                      ? 'border-accent bg-accent-muted text-primary'
                      : 'border-border bg-input text-secondary hover:bg-hover hover:text-primary',
                )}
                data-effect-solo-control="true"
                data-effect-soloing={effectSoloActive ? 'true' : 'false'}
                onClick={toggleEffectSolo}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.stopPropagation();
                  }
                }}
                type="button"
              >
                Solo
              </button>
            </Tooltip>
            <Popover.Root
              open={addPopoverOpen}
              onOpenChange={(open) => {
                setAddPopoverOpen(open);
                if (!open) {
                  setActiveOpType(null);
                }
              }}
            >
              <Popover.Trigger asChild>
                <button
                  className="focus-ring inline-flex h-7 items-center gap-1 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                  type="button"
                >
                  <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                  Add
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  align="end"
                  className="z-50 w-[292px] rounded border border-border bg-panel-raised p-2 text-[12px] text-primary shadow-xl shadow-black/30"
                  sideOffset={6}
                >
                  <div className="mb-2 flex h-7 items-center gap-2 rounded border border-border bg-input px-2">
                    <input
                      aria-label="Search filters and adjustments"
                      className="focus-ring h-5 min-w-0 flex-1 rounded bg-transparent px-1 text-[12px] text-primary placeholder:text-muted"
                      onChange={(event) => setOpSearch(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowDown') {
                          event.preventDefault();
                          moveActiveOp(1);
                          return;
                        }

                        if (event.key === 'ArrowUp') {
                          event.preventDefault();
                          moveActiveOp(-1);
                          return;
                        }

                        if (event.key === 'Enter' && activeVisibleOp) {
                          event.preventDefault();
                          submitActiveOp(event.shiftKey);
                        }
                      }}
                      placeholder="Search filters & adjustments…"
                      ref={opSearchInputRef}
                      value={opSearch}
                    />
                    <span className="numeric shrink-0 text-[10px] text-muted">
                      {visibleOpCount}/{totalOpCount}
                    </span>
                    {opSearchActive ? (
                      <button
                        aria-label="Clear filter search"
                        className="focus-ring grid h-5 w-5 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                        onClick={() => setOpSearch('')}
                        type="button"
                      >
                        <X aria-hidden="true" className="h-3 w-3" />
                      </button>
                    ) : null}
                  </div>
                  <div className="space-y-3">
                    {opEmptyState ? (
                      <div className="rounded border border-dashed border-border bg-input px-3 py-5 text-center">
                        <Search aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
                        <div className="text-[12px] font-medium text-secondary">{opEmptyState.title}</div>
                        <div className="mx-auto mt-1 max-w-[210px] text-[11px] leading-4 text-muted">{opEmptyState.body}</div>
                        <button
                          className="focus-ring mt-3 h-7 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                          onClick={() => setOpSearch('')}
                          type="button"
                        >
                          {opEmptyState.actionLabel}
                        </button>
                      </div>
                    ) : null}
                    {filteredCategories.map((category) => (
                      <div key={category.category}>
                        <div className="mb-1 px-1 text-[10px] uppercase tracking-normal text-muted">{category.category}</div>
                        <div className="space-y-1">
                          {category.ops.map((op) => {
                            const active = op.type === activeOpType;
                            const description = opDescription(op);
                            const addToLayerLabel = canAddToLayer
                              ? 'Add ' + op.label + ' to ' + activeLayer.name + '. ' + description
                              : 'Select a raster or adjustment layer to add ' + op.label + ' directly.';
                            const addAdjustmentLayerLabel = 'Add ' + op.label + ' as adjustment layer';

                            return (
                              <div
                                className="grid grid-cols-[1fr_30px] gap-1"
                                key={op.type}
                                onMouseEnter={() => setActiveOpType(op.type)}
                              >
                                <Popover.Close asChild>
                                  <button
                                    aria-current={active ? 'true' : undefined}
                                    aria-label={addToLayerLabel}
                                    className={clsx(
                                      'focus-ring min-h-[50px] rounded px-2 py-1.5 text-left transition-colors duration-150 ease-pro disabled:cursor-not-allowed disabled:opacity-40',
                                      active ? 'bg-active text-primary' : 'text-secondary hover:bg-hover hover:text-primary',
                                    )}
                                    disabled={!canAddToLayer}
                                    onClick={() => submitOp(op, false)}
                                    ref={active ? activeOpButtonRef : undefined}
                                    type="button"
                                  >
                                    <span className="block truncate text-[12px] font-medium">{op.label}</span>
                                    <span className="mt-0.5 block text-[10px] leading-4 text-muted">{description}</span>
                                  </button>
                                </Popover.Close>
                                <Tooltip content={addAdjustmentLayerLabel} side="left">
                                  <Popover.Close asChild>
                                    <button
                                      aria-label={addAdjustmentLayerLabel}
                                      className="focus-ring grid h-full min-h-[50px] w-7 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                                      onClick={() => submitOp(op, true)}
                                      type="button"
                                    >
                                      <Layers aria-hidden="true" className="h-3.5 w-3.5" />
                                    </button>
                                  </Popover.Close>
                                </Tooltip>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          </div>
        </div>
        <p
          className={clsx(
            'border-b border-border bg-panel px-3 py-1.5 text-[10px] leading-4',
            effectSoloActive ? 'text-accent-hover' : 'text-muted',
          )}
          id={EFFECT_SOLO_HELP_ID}
        >
          Solo previews the selected effect without changing the document · tap again or press Esc to restore
        </p>
        <InspectorInlineDisclosure
          id="looks"
          onOpenChange={(open) => {
            if (!open) {
              stopLookPresetPreview();
            }

            setInspectorDisclosureOpen('looks', open);
          }}
          open={inspectorDisclosures.looks}
          summary={totalLookPresetCount.toString() + ' looks'}
          title="Looks"
        >
          <div className="bg-panel px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="shrink-0 text-[10px] uppercase tracking-normal text-muted">Presets</span>
            <SearchInput
              className="h-7 min-w-0 flex-1"
              clearLabel="Clear look preset search"
              countLabel={visibleLookPresetCount.toString() + '/' + totalLookPresetCount.toString()}
              countTooltip={
                visibleLookPresetCount.toString() +
                ' of ' +
                totalLookPresetCount.toString() +
                ' look ' +
                (totalLookPresetCount === 1 ? 'preset' : 'presets') +
                ' visible'
              }
              label="Search look presets"
              onChange={setLookPresetSearch}
              onClear={() => setLookPresetSearch('')}
              placeholder="Search looks..."
              value={lookPresetSearch}
            />
          </div>
          <p className="mt-1 text-[10px] leading-4 text-muted" id={LOOK_PRESET_AUDITION_HELP_ID}>
            Hover or focus to preview · click or press Enter to apply · Esc restores
          </p>
          <div aria-atomic="true" aria-live="polite" className="sr-only">
            {lookPresetAnnouncement}
          </div>
          <div className="mt-1.5 flex flex-1 flex-wrap gap-1">
            {lookPresetEmptyState ? (
              <div className="flex min-h-6 min-w-0 flex-1 items-center gap-1.5 rounded border border-dashed border-border bg-input px-2 text-[11px] text-muted">
                <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{lookPresetEmptyState.body}</span>
                <button
                  className="focus-ring h-5 rounded px-1.5 text-[10px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                  onClick={() => setLookPresetSearch('')}
                  type="button"
                >
                  {lookPresetEmptyState.actionLabel}
                </button>
              </div>
            ) : null}
            {filteredBuiltInLookPresets.map((preset) => {
              const presetMeta = opPresetButtonMeta(preset, canAddToLayer);
              const disabled = !canAddToLayer || validOpPresetNodeCount(preset) === 0;

              return (
                <LookPresetButton
                  className="focus-ring h-6 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                  disabled={disabled}
                  key={preset.id}
                  label={presetMeta.ariaLabel}
                  onApply={() => applyLookPreset(preset)}
                  onBlur={() => handleLookPresetBlur(preset.id)}
                  onFocus={() => handleLookPresetFocus(preset)}
                  onKeyDown={handleLookPresetKeyDown}
                  onPointerCancel={() => handleLookPresetPointerLeave(preset.id)}
                  onPointerDown={handleLookPresetPointerDown}
                  onPointerEnter={(event) => handleLookPresetPointerEnter(preset, event)}
                  onPointerLeave={() => handleLookPresetPointerLeave(preset.id)}
                  presetId={preset.id}
                  previewing={previewingLookPresetId === preset.id}
                  tooltip={disabled ? presetMeta.tooltip : lookPresetAuditionTooltip(preset)}
                >
                  {preset.label}
                </LookPresetButton>
              );
            })}
            {filteredCustomLookPresets.map((preset) => {
              const presetMeta = opPresetButtonMeta(preset, canAddToLayer);
              const disabled = !canAddToLayer || validOpPresetNodeCount(preset) === 0;

              return (
                <span
                  className="inline-flex h-6 items-center rounded border border-accent-muted bg-input text-[11px] text-secondary"
                  key={preset.id}
                >
                  <LookPresetButton
                    className="focus-ring h-full rounded-l pl-2 pr-1 text-accent transition-colors duration-150 ease-pro hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                    disabled={disabled}
                    label={presetMeta.ariaLabel}
                    onApply={() => applyLookPreset(preset)}
                    onBlur={() => handleLookPresetBlur(preset.id)}
                    onFocus={() => handleLookPresetFocus(preset)}
                    onKeyDown={handleLookPresetKeyDown}
                    onPointerCancel={() => handleLookPresetPointerLeave(preset.id)}
                    onPointerDown={handleLookPresetPointerDown}
                    onPointerEnter={(event) => handleLookPresetPointerEnter(preset, event)}
                    onPointerLeave={() => handleLookPresetPointerLeave(preset.id)}
                    presetId={preset.id}
                    previewing={previewingLookPresetId === preset.id}
                    tooltip={disabled ? presetMeta.tooltip : lookPresetAuditionTooltip(preset)}
                  >
                    {preset.label}
                  </LookPresetButton>
                  <button
                    aria-label={'Delete ' + preset.label}
                    className="focus-ring grid h-full w-5 place-items-center rounded-r text-muted transition-colors duration-150 ease-pro hover:text-danger"
                    onClick={() => setDeletePresetId(preset.id)}
                    type="button"
                  >
                    ×
                  </button>
                </span>
              );
            })}
            <TooltipButton
              className="focus-ring h-6 rounded border border-dashed border-border px-2 text-[11px] text-muted transition-colors duration-150 ease-pro hover:border-accent hover:text-primary"
              disabled={saveLookMeta.disabled}
              label={saveLookMeta.ariaLabel}
              onClick={openSaveLookDialog}
              tooltip={saveLookMeta.tooltip}
            >
              + Save look
            </TooltipButton>
          </div>
          </div>
        </InspectorInlineDisclosure>
        {activeLayer.effects.length === 0 ? (
          <div className="px-3 py-5 text-center">
            <SlidersHorizontal aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
            <div className="text-[12px] font-medium text-secondary">No adjustments or filters yet</div>
            <div className="mx-auto mt-1 max-w-[220px] text-[11px] leading-4 text-muted">
              Start with a common tone correction, or use Add for the full filter library.
            </div>
            <div className="mt-3 flex flex-wrap justify-center gap-1.5">
              {EMPTY_EFFECT_QUICK_STARTS.map((option) => (
                <button
                  className="focus-ring h-7 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                  key={option.type}
                  onClick={() => {
                    if (canAddToLayer) {
                      addEffectToActiveLayer(option.type);
                    } else {
                      addAdjustmentLayer(option.type);
                    }
                  }}
                  type="button"
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div>
            {activeLayer.effects.map((node, index) => (
              <EffectRow
                active={selectedNode?.id === node.id}
                canMoveDown={index < activeLayer.effects.length - 1}
                canMoveUp={index > 0}
                dragging={draggingNodeId === node.id}
                dropIndicator={effectDropIndicator?.nodeId === node.id ? effectDropIndicator.position : null}
                key={node.id}
                node={node}
                onDelete={() => deleteEffect(activeLayer.id, node.id)}
                onDuplicate={() => duplicateEffect(activeLayer.id, node.id)}
                onMoveDown={() => {
                  const move = stackMoveTarget(activeLayer.effects.map((effect) => effect.id), index, 'down');
                  if (move) {
                    reorderEffect(activeLayer.id, node.id, move.targetId, move.position);
                  }
                }}
                onMoveUp={() => {
                  const move = stackMoveTarget(activeLayer.effects.map((effect) => effect.id), index, 'up');
                  if (move) {
                    reorderEffect(activeLayer.id, node.id, move.targetId, move.position);
                  }
                }}
                onDragEnd={() => {
                  setDraggingNodeId(null);
                  setEffectDropIndicator(null);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setEffectDropIndicator({ nodeId: node.id, position: effectRowDropPosition(event) });
                }}
                onDragStart={(event) => {
                  setDraggingNodeId(node.id);
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', node.id);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const sourceNodeId = event.dataTransfer.getData('text/plain') || draggingNodeId;
                  const position =
                    effectDropIndicator?.nodeId === node.id ? effectDropIndicator.position : effectRowDropPosition(event);

                  if (sourceNodeId) {
                    reorderEffect(activeLayer.id, sourceNodeId, node.id, position);
                  }

                  setDraggingNodeId(null);
                  setEffectDropIndicator(null);
                }}
                onSelect={() => selectEffect(node.id)}
                onToggle={() => toggleEffect(activeLayer.id, node.id)}
                soloing={effectSoloActive && effectSoloTarget?.nodeId === node.id}
              />
            ))}
          </div>
        )}
      </div>

      {selectedNode ? (
        <NodeEditor
          beginEffectParamChange={beginEffectParamChange}
          commitEffectParamChange={commitEffectParamChange}
          histogram={histogram}
          layerId={activeLayer.id}
          node={selectedNode}
          previewEffectOpacity={previewEffectOpacity}
          previewEffectParam={previewEffectParam}
          resetEffectParams={resetEffectParams}
          setEffectOpacity={setEffectOpacity}
          setEffectParam={setEffectParam}
        />
      ) : activeLayer.text ? null : (
        <div className="rounded border border-dashed border-border bg-input px-3 py-5 text-center text-[12px] text-muted">
          Select or add an adjustment node
        </div>
      )}

      <InspectorDisclosure
        id="position"
        onOpenChange={(open) => setInspectorDisclosureOpen('position', open)}
        open={inspectorDisclosures.position}
        summary={
          Math.round(activeLayer.offset.x).toString()
          + ', '
          + Math.round(activeLayer.offset.y).toString()
          + ' · '
          + Math.round(activeLayer.size.w).toString()
          + '×'
          + Math.round(activeLayer.size.h).toString()
        }
        title="Position & transform"
      >
        <LayerPositionSection
          handoffOpen={inspectorDisclosures['layer-handoff']}
          hasSelection={hasSelection}
          layer={activeLayer}
          onHandoffOpenChange={(open) => setInspectorDisclosureOpen('layer-handoff', open)}
        />
      </InspectorDisclosure>

      <InspectorDisclosure
        id="histogram"
        onOpenChange={(open) => setInspectorDisclosureOpen('histogram', open)}
        open={inspectorDisclosures.histogram}
        summary={histogram ? histogram.sampleCount.toLocaleString() + ' samples' : 'Tone readout'}
        title="Histogram"
      >
        <HistogramStrip histogram={histogram} />
      </InspectorDisclosure>

      {activeLayer.type === 'raster' ? (
        <InspectorDisclosure
          id="layer-effects"
          onOpenChange={(open) => setInspectorDisclosureOpen('layer-effects', open)}
          open={inspectorDisclosures['layer-effects']}
          summary={(activeLayer.styles?.length ?? 0).toString() + ' styles'}
          title="Layer Styles"
        >
          <LayerStylesSection layer={activeLayer} />
        </InspectorDisclosure>
      ) : null}
      <SaveLookDialog
        name={saveLookName}
        nodeCount={activeLayer.effects.length}
        onNameChange={setSaveLookName}
        onOpenChange={setSaveLookDialogOpen}
        onSubmit={submitSaveLook}
        open={saveLookDialogOpen}
      />
      <ConfirmDialog
        body={
          presetPendingDelete
            ? 'Delete the custom look preset "' + presetPendingDelete.label + '"? This removes it from local storage.'
            : 'Delete this custom look preset? This removes it from local storage.'
        }
        confirmLabel="Delete Preset"
        onConfirm={confirmDeletePreset}
        onOpenChange={(open) => {
          if (!open) {
            setDeletePresetId(null);
          }
        }}
        open={deletePresetId !== null}
        title="Delete Custom Look"
      />
    </div>
  );
}

function RasterSourceDetails({ layer }: { layer: Layer }) {
  const provenance = layer.sourceProvenance;

  if (!provenance) {
    return (
      <div aria-label="Raster source provenance" data-source-link-state="not-linked">
        <div className="flex items-center gap-1.5 px-3 pt-2 text-[10px] uppercase tracking-normal text-muted">
          <FileImage aria-hidden="true" className="h-3.5 w-3.5" />
          No original-file metadata
        </div>
        <p className="px-3 py-2 text-[10px] leading-4 text-muted">
          This raster has no retained original-file provenance. It is not linked to a file on disk and cannot reload from one.
        </p>
      </div>
    );
  }

  const modified = provenance.original.lastModified === null
    ? 'Unavailable'
    : new Date(provenance.original.lastModified).toLocaleString();
  const exactByteSize = provenance.original.byteSize.toLocaleString() + ' bytes';

  return (
    <div
      aria-label="Raster source provenance"
      data-source-link-state={provenance.capabilities.linkedFile}
    >
      <div className="flex items-center gap-1 px-3 pt-2">
        <span className="rounded border border-accent-muted bg-accent-muted px-1.5 py-0.5 text-[9px] uppercase tracking-normal text-primary">
          Embedded pixels
        </span>
        <span className="rounded border border-border bg-input px-1.5 py-0.5 text-[9px] uppercase tracking-normal text-muted">
          Not linked
        </span>
      </div>
      <dl className="grid grid-cols-[72px_minmax(0,1fr)] gap-x-2 gap-y-1.5 px-3 py-2 text-[10px] leading-4">
        <dt className="text-muted">Imported</dt>
        <dd className="text-secondary">{provenance.importMode === 'open' ? 'Opened as document' : 'Placed as layer'}</dd>
        <dt className="text-muted">File</dt>
        <dd className="break-all text-secondary">{provenance.original.name}</dd>
        <dt className="text-muted">Type</dt>
        <dd className="break-all font-mono text-secondary">{provenance.original.type}</dd>
        <dt className="text-muted">File size</dt>
        <dd className="text-secondary" title={exactByteSize}>
          {sourceByteSizeLabel(provenance.original.byteSize)} · {exactByteSize}
        </dd>
        <dt className="text-muted">Modified</dt>
        <dd className="text-secondary">{modified}</dd>
        <dt className="text-muted">Fingerprint</dt>
        <dd>
          <div className="text-secondary">{sourceFingerprintLabel(provenance)}</div>
          <code className="block break-all font-mono text-[9px] leading-3 text-muted">
            {provenance.original.fingerprint.value}
          </code>
        </dd>
      </dl>
      <p className="border-t border-border bg-panel px-3 py-2 text-[10px] leading-4 text-muted">
        The decoded pixels travel with this document. The original encoded file bytes and a live file handle are not retained; updating from disk requires reimporting the file.
      </p>
    </div>
  );
}

function SaveLookDialog({
  name,
  nodeCount,
  onNameChange,
  onOpenChange,
  onSubmit,
  open,
}: {
  name: string;
  nodeCount: number;
  onNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
}) {
  const canSave = name.trim().length > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Save Look">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canSave) {
            onSubmit();
          }
        }}
      >
        <label className="grid grid-cols-[72px_1fr] items-center gap-2 text-[12px] text-secondary">
          <span className="text-[11px] text-muted">Name</span>
          <input
            className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            value={name}
          />
        </label>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          Saves {nodeCount.toString()} non-destructive adjustment {nodeCount === 1 ? 'node' : 'nodes'} as a reusable preset.
        </div>
        <div className={DIALOG_FOOTER_CLASS}>
          <button
            className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={() => onOpenChange(false)}
            type="button"
          >
            Cancel
          </button>
          <button
            className="focus-ring h-8 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            disabled={!canSave}
            type="submit"
          >
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function SaveLayerStylePresetDialog({
  name,
  onNameChange,
  onOpenChange,
  onSubmit,
  open,
  styleCount,
}: {
  name: string;
  onNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
  styleCount: number;
}) {
  const canSave = name.trim().length > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Save Layer Styles Preset">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canSave) {
            onSubmit();
          }
        }}
      >
        <label className="grid grid-cols-[72px_1fr] items-center gap-2 text-[12px] text-secondary">
          <span className="text-[11px] text-muted">Name</span>
          <input
            className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            value={name}
          />
        </label>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          Saves {styleCount.toString()} layer {styleCount === 1 ? 'effect' : 'effects'} as a reusable preset.
        </div>
        <div className={DIALOG_FOOTER_CLASS}>
          <button
            className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={() => onOpenChange(false)}
            type="button"
          >
            Cancel
          </button>
          <button
            className="focus-ring h-8 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            disabled={!canSave}
            type="submit"
          >
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function SaveTextStylePresetDialog({
  name,
  onNameChange,
  onOpenChange,
  onSubmit,
  open,
}: {
  name: string;
  onNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
}) {
  const canSave = name.trim().length > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Save Type Style">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canSave) {
            onSubmit();
          }
        }}
      >
        <label className="grid grid-cols-[72px_1fr] items-center gap-2 text-[12px] text-secondary">
          <span className="text-[11px] text-muted">Name</span>
          <input
            className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            value={name}
          />
        </label>
        <div className={DIALOG_FOOTER_CLASS}>
          <button
            className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={() => onOpenChange(false)}
            type="button"
          >
            Cancel
          </button>
          <button
            className="focus-ring h-8 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            disabled={!canSave}
            type="submit"
          >
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function LayerPositionSection({
  handoffOpen,
  hasSelection,
  layer,
  onHandoffOpenChange,
}: {
  handoffOpen: boolean;
  hasSelection: boolean;
  layer: Layer;
  onHandoffOpenChange: (open: boolean) => void;
}) {
  const actions = useCanvasActions();
  const alignLayer = useEditorStore((state) => state.alignLayer);
  const snapLayerToAnchor = useEditorStore((state) => state.snapLayerToAnchor);
  const centerLayer = useEditorStore((state) => state.centerLayer);
  const resetLayerTransform = useEditorStore((state) => state.resetLayerTransform);
  const flipLayer = useEditorStore((state) => state.flipLayer);
  const fitLayerToBounds = useEditorStore((state) => state.fitLayerToBounds);
  const fillLayerToBounds = useEditorStore((state) => state.fillLayerToBounds);
  const cropLayerToBounds = useEditorStore((state) => state.cropLayerToBounds);
  const rotateLayerByDegrees = useEditorStore((state) => state.rotateLayerByDegrees);
  const setLayerOffset = useEditorStore((state) => state.setLayerOffset);
  const setLayerRotation = useEditorStore((state) => state.setLayerRotation);
  const [handoffFormat, setHandoffFormat] = useState<LayerClipboardFormat>('css');
  const [nudgeStep, setNudgeStep] = useState<1 | 10>(1);
  const canvasDisabledReason = layerPositionDisabledReason(layer, 'canvas', hasSelection);
  const selectionDisabledReason = layerPositionDisabledReason(layer, 'selection', hasSelection);
  const fitCanvasDisabledReason = pixelLayerFitDisabledReason(layer, 'canvas', hasSelection);
  const fitSelectionDisabledReason = pixelLayerFitDisabledReason(layer, 'selection', hasSelection);
  const fillCanvasDisabledReason = pixelLayerFitDisabledReason(layer, 'canvas', hasSelection, 'fill');
  const fillSelectionDisabledReason = pixelLayerFitDisabledReason(layer, 'selection', hasSelection, 'fill');
  const cropCanvasDisabledReason = pixelLayerFitDisabledReason(layer, 'canvas', hasSelection, 'crop');
  const cropSelectionDisabledReason = pixelLayerFitDisabledReason(layer, 'selection', hasSelection, 'crop');
  const canvasDisabled = Boolean(canvasDisabledReason);
  const cssClassName = layerCssClassName(layer.name);
  const handoffPayload = layerClipboardPayload(handoffFormat, layer);
  const handoffFormatLabel = LAYER_HANDOFF_FORMAT_OPTIONS.find((option) => option.value === handoffFormat)?.label ?? 'CSS';
  const copyLayerHandoff = async () => {
    try {
      await copyTextToClipboard(handoffPayload.text);
      actions?.showToast(handoffPayload.successMessage, 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, handoffPayload.errorMessage), 'error');
    }
  };
  const updateOffset = (axis: 'x' | 'y', value: number) => {
    if (!Number.isFinite(value)) {
      return;
    }

    setLayerOffset(layer.id, { ...layer.offset, [axis]: value });
  };
  const updateRotation = (degrees: number) => {
    if (!Number.isFinite(degrees)) {
      return;
    }

    setLayerRotation(layer.id, layerRotationRadians(degrees));
  };
  const nudgeLayer = (dx: number, dy: number) => {
    setLayerOffset(layer.id, { x: layer.offset.x + dx, y: layer.offset.y + dy });
  };
  const centerButton = (target: LayerAlignTarget, label: string, disabledReason: string | null) => (
    <TooltipButton
      className="focus-ring inline-flex h-7 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
      disabled={Boolean(disabledReason)}
      label={label}
      onClick={() => centerLayer(layer.id, target)}
      tooltip={disabledReason ?? label}
    >
      <AlignCenter aria-hidden="true" className="h-3.5 w-3.5" />
      {target === 'selection' ? 'Selection' : 'Canvas'}
    </TooltipButton>
  );
  const alignButton = (
    kind: LayerAlignKind,
    target: LayerAlignTarget,
    label: string,
    icon: ReactNode,
    disabledReason: string | null,
  ) => (
    <TextActionButton
      disabled={Boolean(disabledReason)}
      icon={icon}
      label={label}
      onClick={() => alignLayer(layer.id, kind, target)}
      tooltip={disabledReason ?? label}
    />
  );
  const anchorPad = (target: LayerAlignTarget, disabledReason: string | null) => (
    <div className="min-w-0 rounded border border-border bg-panel p-1.5">
      <div className="mb-1 truncate text-[10px] uppercase tracking-normal text-muted">
        {target === 'selection' ? 'Selection Anchor' : 'Canvas Anchor'}
      </div>
      <div className="grid grid-cols-3 gap-1">
        {LAYER_ANCHOR_OPTIONS.map((option) => {
          const label = 'Snap layer to ' + (target === 'selection' ? 'selection ' : 'canvas ') + option.label.toLowerCase();

          return (
            <TextActionButton
              disabled={Boolean(disabledReason)}
              icon={<LayerAnchorGlyph anchor={option.anchor} />}
              key={target + '-' + option.anchor}
              label={label}
              onClick={() => snapLayerToAnchor(layer.id, option.anchor, target)}
              tooltip={disabledReason ?? label}
            />
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="space-y-2 p-3">
      <div className="grid grid-cols-3 gap-2">
        <DraftNumberInput
          disabled={canvasDisabled}
          disabledTooltip={canvasDisabledReason}
          label="X"
          max={99999}
          min={-99999}
          onCommit={(value) => updateOffset('x', value)}
          step={1}
          value={Math.round(layer.offset.x)}
        />
        <DraftNumberInput
          disabled={canvasDisabled}
          disabledTooltip={canvasDisabledReason}
          label="Y"
          max={99999}
          min={-99999}
          onCommit={(value) => updateOffset('y', value)}
          step={1}
          value={Math.round(layer.offset.y)}
        />
        <DraftNumberInput
          aria-label="Layer rotation degrees"
          disabled={canvasDisabled}
          disabledTooltip={canvasDisabledReason}
          label="Deg"
          onCommit={(value) => updateRotation(value)}
          step={0.1}
          tooltip="Rotate layer in degrees"
          value={layerRotationDegrees(layer.rotation)}
        />
      </div>
      <div className="grid grid-cols-[auto_1fr] items-center gap-2">
        <ToggleGroup
          items={[
            { label: '1', value: '1', tooltip: 'Nudge by 1 px' },
            { label: '10', value: '10', tooltip: 'Nudge by 10 px' },
          ]}
          label="Layer nudge step"
          onValueChange={(value) => setNudgeStep(value === '10' ? 10 : 1)}
          value={nudgeStep.toString()}
        />
        <div className="grid grid-cols-4 gap-1">
          <TextActionButton
            disabled={canvasDisabled}
            icon={<ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />}
            label={'Nudge layer left ' + nudgeStep.toString() + ' px'}
            onClick={() => nudgeLayer(-nudgeStep, 0)}
            tooltip={canvasDisabledReason ?? 'Nudge layer left ' + nudgeStep.toString() + ' px'}
          />
          <TextActionButton
            disabled={canvasDisabled}
            icon={<ArrowUp aria-hidden="true" className="h-3.5 w-3.5" />}
            label={'Nudge layer up ' + nudgeStep.toString() + ' px'}
            onClick={() => nudgeLayer(0, -nudgeStep)}
            tooltip={canvasDisabledReason ?? 'Nudge layer up ' + nudgeStep.toString() + ' px'}
          />
          <TextActionButton
            disabled={canvasDisabled}
            icon={<ArrowDown aria-hidden="true" className="h-3.5 w-3.5" />}
            label={'Nudge layer down ' + nudgeStep.toString() + ' px'}
            onClick={() => nudgeLayer(0, nudgeStep)}
            tooltip={canvasDisabledReason ?? 'Nudge layer down ' + nudgeStep.toString() + ' px'}
          />
          <TextActionButton
            disabled={canvasDisabled}
            icon={<ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />}
            label={'Nudge layer right ' + nudgeStep.toString() + ' px'}
            onClick={() => nudgeLayer(nudgeStep, 0)}
            tooltip={canvasDisabledReason ?? 'Nudge layer right ' + nudgeStep.toString() + ' px'}
          />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-1">
        <TooltipButton
          className="focus-ring inline-flex h-7 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          disabled={canvasDisabled}
          label="Rotate layer left 90 degrees"
          onClick={() => rotateLayerByDegrees(layer.id, -90)}
          tooltip={canvasDisabledReason ?? 'Rotate layer left 90 degrees'}
        >
          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
          -90
        </TooltipButton>
        <TooltipButton
          className="focus-ring inline-flex h-7 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          disabled={canvasDisabled}
          label="Reset layer transform"
          onClick={() => resetLayerTransform(layer.id)}
          tooltip={canvasDisabledReason ?? 'Reset layer position and rotation'}
        >
          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
          Reset
        </TooltipButton>
        <TooltipButton
          className="focus-ring inline-flex h-7 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          disabled={canvasDisabled}
          label="Rotate layer right 90 degrees"
          onClick={() => rotateLayerByDegrees(layer.id, 90)}
          tooltip={canvasDisabledReason ?? 'Rotate layer right 90 degrees'}
        >
          <RotateCw aria-hidden="true" className="h-3.5 w-3.5" />
          +90
        </TooltipButton>
      </div>
      <div className="grid grid-cols-2 gap-1">
        <TooltipButton
          className="focus-ring inline-flex h-7 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          disabled={canvasDisabled}
          label="Flip layer horizontal"
          onClick={() => flipLayer(layer.id, 'horizontal')}
          tooltip={canvasDisabledReason ?? 'Flip layer horizontal'}
        >
          <FlipHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
          Flip H
        </TooltipButton>
        <TooltipButton
          className="focus-ring inline-flex h-7 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          disabled={canvasDisabled}
          label="Flip layer vertical"
          onClick={() => flipLayer(layer.id, 'vertical')}
          tooltip={canvasDisabledReason ?? 'Flip layer vertical'}
        >
          <FlipVertical aria-hidden="true" className="h-3.5 w-3.5" />
          Flip V
        </TooltipButton>
      </div>
      <div className="grid grid-cols-2 gap-1">
        <TooltipButton
          className="focus-ring inline-flex h-7 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          disabled={Boolean(fitCanvasDisabledReason)}
          label="Fit layer to canvas"
          onClick={() => fitLayerToBounds(layer.id)}
          tooltip={fitCanvasDisabledReason ?? 'Fit pixel layer inside the canvas'}
        >
          <Maximize2 aria-hidden="true" className="h-3.5 w-3.5" />
          Fit Canvas
        </TooltipButton>
        <TooltipButton
          className="focus-ring inline-flex h-7 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          disabled={Boolean(fitSelectionDisabledReason)}
          label="Fit layer to selection"
          onClick={() => fitLayerToBounds(layer.id, 'selection')}
          tooltip={fitSelectionDisabledReason ?? 'Fit pixel layer inside the selection'}
        >
          <Maximize2 aria-hidden="true" className="h-3.5 w-3.5" />
          Fit Selection
        </TooltipButton>
      </div>
      <div className="grid grid-cols-2 gap-1">
        <TooltipButton
          className="focus-ring inline-flex h-7 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          disabled={Boolean(fillCanvasDisabledReason)}
          label="Fill layer to canvas"
          onClick={() => fillLayerToBounds(layer.id)}
          tooltip={fillCanvasDisabledReason ?? 'Fill canvas by cropping this pixel layer'}
        >
          <Crop aria-hidden="true" className="h-3.5 w-3.5" />
          Fill Canvas
        </TooltipButton>
        <TooltipButton
          className="focus-ring inline-flex h-7 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          disabled={Boolean(fillSelectionDisabledReason)}
          label="Fill layer to selection"
          onClick={() => fillLayerToBounds(layer.id, 'selection')}
          tooltip={fillSelectionDisabledReason ?? 'Fill selection by cropping this pixel layer'}
        >
          <Crop aria-hidden="true" className="h-3.5 w-3.5" />
          Fill Selection
        </TooltipButton>
      </div>
      <div className="grid grid-cols-2 gap-1">
        <TooltipButton
          className="focus-ring inline-flex h-7 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          disabled={Boolean(cropCanvasDisabledReason)}
          label="Crop layer to canvas"
          onClick={() => cropLayerToBounds(layer.id)}
          tooltip={cropCanvasDisabledReason ?? 'Trim this pixel layer to the canvas bounds'}
        >
          <Scissors aria-hidden="true" className="h-3.5 w-3.5" />
          Crop Canvas
        </TooltipButton>
        <TooltipButton
          className="focus-ring inline-flex h-7 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          disabled={Boolean(cropSelectionDisabledReason)}
          label="Crop layer to selection"
          onClick={() => cropLayerToBounds(layer.id, 'selection')}
          tooltip={cropSelectionDisabledReason ?? 'Trim this pixel layer to the selection bounds'}
        >
          <Scissors aria-hidden="true" className="h-3.5 w-3.5" />
          Crop Selection
        </TooltipButton>
      </div>
      <div className="grid grid-cols-2 gap-1">
        {centerButton('canvas', 'Center layer in canvas', canvasDisabledReason)}
        {centerButton('selection', 'Center layer in selection', selectionDisabledReason)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {anchorPad('canvas', canvasDisabledReason)}
        {anchorPad('selection', selectionDisabledReason)}
      </div>
      <div className="grid grid-cols-6 gap-1">
        {alignButton(
          'left',
          'canvas',
          'Align layer left',
          <AlignHorizontalJustifyStart aria-hidden="true" className="h-3.5 w-3.5" />,
          canvasDisabledReason,
        )}
        {alignButton(
          'horizontal-center',
          'canvas',
          'Align layer horizontal center',
          <AlignHorizontalJustifyCenter aria-hidden="true" className="h-3.5 w-3.5" />,
          canvasDisabledReason,
        )}
        {alignButton(
          'right',
          'canvas',
          'Align layer right',
          <AlignHorizontalJustifyEnd aria-hidden="true" className="h-3.5 w-3.5" />,
          canvasDisabledReason,
        )}
        {alignButton(
          'top',
          'canvas',
          'Align layer top',
          <AlignVerticalJustifyStart aria-hidden="true" className="h-3.5 w-3.5" />,
          canvasDisabledReason,
        )}
        {alignButton(
          'vertical-center',
          'canvas',
          'Align layer vertical center',
          <AlignVerticalJustifyCenter aria-hidden="true" className="h-3.5 w-3.5" />,
          canvasDisabledReason,
        )}
        {alignButton(
          'bottom',
          'canvas',
          'Align layer bottom',
          <AlignVerticalJustifyEnd aria-hidden="true" className="h-3.5 w-3.5" />,
          canvasDisabledReason,
        )}
      </div>
      <div className="grid grid-cols-6 gap-1">
        {alignButton(
          'left',
          'selection',
          'Align layer to selection left',
          <AlignHorizontalJustifyStart aria-hidden="true" className="h-3.5 w-3.5" />,
          selectionDisabledReason,
        )}
        {alignButton(
          'horizontal-center',
          'selection',
          'Align layer to selection horizontal center',
          <AlignHorizontalJustifyCenter aria-hidden="true" className="h-3.5 w-3.5" />,
          selectionDisabledReason,
        )}
        {alignButton(
          'right',
          'selection',
          'Align layer to selection right',
          <AlignHorizontalJustifyEnd aria-hidden="true" className="h-3.5 w-3.5" />,
          selectionDisabledReason,
        )}
        {alignButton(
          'top',
          'selection',
          'Align layer to selection top',
          <AlignVerticalJustifyStart aria-hidden="true" className="h-3.5 w-3.5" />,
          selectionDisabledReason,
        )}
        {alignButton(
          'vertical-center',
          'selection',
          'Align layer to selection vertical center',
          <AlignVerticalJustifyCenter aria-hidden="true" className="h-3.5 w-3.5" />,
          selectionDisabledReason,
        )}
        {alignButton(
          'bottom',
          'selection',
          'Align layer to selection bottom',
          <AlignVerticalJustifyEnd aria-hidden="true" className="h-3.5 w-3.5" />,
          selectionDisabledReason,
        )}
      </div>
      <InspectorInlineDisclosure
        id="layer-handoff"
        onOpenChange={onHandoffOpenChange}
        open={handoffOpen}
        summary={handoffFormatLabel + ' · .' + cssClassName}
        title="Developer handoff"
      >
        <div className="px-3 pb-3">
          <div className="mb-1.5 grid grid-cols-[minmax(0,1fr)_104px] items-center gap-2">
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-normal text-muted">Position snippet</div>
              <div className="mt-0.5 truncate font-mono text-[10px] text-secondary">.{cssClassName}</div>
            </div>
            <Select
              label="Layer handoff format"
              onChange={(value) => setHandoffFormat(value as LayerClipboardFormat)}
              options={LAYER_HANDOFF_FORMAT_OPTIONS}
              value={handoffFormat}
            />
          </div>
          <pre
            aria-label="Layer position handoff preview"
            className="max-h-28 overflow-auto whitespace-pre-wrap break-words border border-border bg-panel-raised p-2 font-mono text-[10px] leading-4 text-secondary"
          >
            {handoffPayload.text}
          </pre>
          <button
            className="focus-ring mt-1.5 inline-flex h-7 w-full items-center justify-center gap-1.5 rounded border border-border bg-panel text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={() => void copyLayerHandoff()}
            type="button"
          >
            <Copy aria-hidden="true" className="h-3.5 w-3.5" />
            Copy {handoffFormatLabel}
          </button>
        </div>
      </InspectorInlineDisclosure>
    </div>
  );
}

function TextEditorSection({
  layer,
  onTextHandoffOpenChange,
  onTextStylesOpenChange,
  textHandoffOpen,
  textStylesOpen,
}: {
  layer: Layer;
  onTextHandoffOpenChange: (open: boolean) => void;
  onTextStylesOpenChange: (open: boolean) => void;
  textHandoffOpen: boolean;
  textStylesOpen: boolean;
}) {
  const actions = useCanvasActions();
  const applyTextStylePreset = useEditorStore((state) => state.applyTextStylePreset);
  const centerTextLayer = useEditorStore((state) => state.centerTextLayer);
  const customTextStylePresets = useEditorStore((state) => state.customTextStylePresets);
  const deleteCustomTextStylePreset = useEditorStore((state) => state.deleteCustomTextStylePreset);
  const fitTextLayerToBounds = useEditorStore((state) => state.fitTextLayerToBounds);
  const fitTextLayerToWidth = useEditorStore((state) => state.fitTextLayerToWidth);
  const rasterizeTextLayer = useEditorStore((state) => state.rasterizeTextLayer);
  const saveCurrentTextStyleAsPreset = useEditorStore((state) => state.saveCurrentTextStyleAsPreset);
  const setTextContent = useEditorStore((state) => state.setTextContent);
  const textLayerToSelection = useEditorStore((state) => state.textLayerToSelection);
  const [contentDraft, setContentDraft] = useState<string | null>(null);
  const contentCancelledRef = useRef(false);
  const [deleteTextStylePresetId, setDeleteTextStylePresetId] = useState<string | null>(null);
  const [handoffFormat, setHandoffFormat] = useState<TextLayerClipboardFormat>('html-css');
  const [saveTextStyleDialogOpen, setSaveTextStyleDialogOpen] = useState(false);
  const [saveTextStyleName, setSaveTextStyleName] = useState('Type Style');
  const [textStyleSearch, setTextStyleSearch] = useState('');
  const filteredBuiltInTextStylePresets = useMemo(() => filterTextStylePresets(TEXT_STYLE_PRESETS, textStyleSearch), [textStyleSearch]);
  const filteredCustomTextStylePresets = useMemo(
    () => filterTextStylePresets(customTextStylePresets, textStyleSearch),
    [customTextStylePresets, textStyleSearch],
  );
  const visibleTextStylePresetCount = filteredBuiltInTextStylePresets.length + filteredCustomTextStylePresets.length;
  const totalTextStylePresetCount = countTextStylePresets(customTextStylePresets);
  const textStylePresetEmptyState = visibleTextStylePresetCount === 0 ? textStylePresetSearchEmptyState(textStyleSearch) : null;
  // Drop any pending content draft when the edited layer changes so a new
  // selection never inherits the previous layer's unflushed textarea edit.
  useEffect(() => {
    setContentDraft(null);
    contentCancelledRef.current = false;
  }, [layer.id]);
  const text = layer.text;

  if (!text) {
    return null;
  }

  const update = (partial: Partial<NonNullable<Layer['text']>>) => setTextContent(layer.id, partial);
  const commitContentDraft = () => {
    if (contentCancelledRef.current) {
      contentCancelledRef.current = false;
      setContentDraft(null);
      return;
    }

    const next = resolveTextDraft(contentDraft, text.content);
    setContentDraft(null);
    if (next !== null) {
      update({ content: next });
    }
  };
  const textSourceSize = layerSourceSize(layer);
  const maxTextX = Math.max(0, textSourceSize.w - 1);
  const maxTextY = Math.max(0, textSourceSize.h - 1);
  const boldMeta = textStyleToggleMeta('bold', text.bold);
  const italicMeta = textStyleToggleMeta('italic', text.italic);
  const locked = layer.locked;
  const textStylePresetPendingDelete = customTextStylePresets.find((preset) => preset.id === deleteTextStylePresetId) ?? null;
  const handoffPayload = textLayerClipboardPayload(handoffFormat, text, layer.name, layer.size.w, layer.size.h);
  const handoffDetail = textLayerHandoffDetail(handoffFormat, layer.name);
  const openSaveTextStyleDialog = () => {
    setSaveTextStyleName(layer.name.trim() ? layer.name.trim() + ' Type' : 'Type Style');
    setSaveTextStyleDialogOpen(true);
  };
  const submitSaveTextStylePreset = () => {
    saveCurrentTextStyleAsPreset(saveTextStyleName);
    setSaveTextStyleDialogOpen(false);
  };
  const confirmDeleteTextStylePreset = () => {
    if (deleteTextStylePresetId) {
      deleteCustomTextStylePreset(deleteTextStylePresetId);
      setDeleteTextStylePresetId(null);
    }
  };
  const copyTextFormat = async (format: TextLayerClipboardFormat) => {
    const payload = textLayerClipboardPayload(format, text, layer.name, layer.size.w, layer.size.h);
    try {
      await copyTextToClipboard(payload.text);
      actions?.showToast(payload.successMessage, 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, payload.errorMessage), 'error');
    }
  };

  return (
    <>
      <div className="space-y-2 rounded border border-border bg-input p-3" data-inspector-primary="text">
        <div className="flex items-center justify-between">
          <span className="text-[10px] uppercase tracking-normal text-muted">Text</span>
          <div className="flex items-center gap-1">
            <span className="numeric text-[10px] text-muted">
              {Math.round(text.x)}, {Math.round(text.y)}
            </span>
            <Tooltip content="Copy this text layer's content" side="bottom">
              <button
                aria-label="Copy text layer content"
                className="focus-ring grid h-6 w-6 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                onClick={() => void copyTextFormat('text')}
                type="button"
              >
                <FileText aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          </div>
        </div>
      <textarea
        aria-label="Text layer content"
        className="focus-ring h-16 w-full resize-none rounded border border-border bg-input px-2 py-1.5 text-[12px] text-primary"
        onBlur={commitContentDraft}
        onChange={(event) => setContentDraft(event.currentTarget.value)}
        onFocus={(event) => setContentDraft(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            contentCancelledRef.current = true;
            event.currentTarget.blur();
          }
        }}
        spellCheck={false}
        value={contentDraft ?? text.content}
      />
      <div className="grid grid-cols-5 gap-1">
        <TextActionButton
          disabled={locked}
          icon={<AlignCenter aria-hidden="true" className="h-3.5 w-3.5" />}
          label="Center text in canvas"
          onClick={() => centerTextLayer(layer.id)}
          tooltip={locked ? 'Unlock the text layer to center it' : 'Center rendered text in the canvas'}
        />
        <TextActionButton
          disabled={locked}
          icon={<Sparkles aria-hidden="true" className="h-3.5 w-3.5" />}
          label="Fit text to canvas"
          onClick={() => fitTextLayerToBounds(layer.id)}
          tooltip={locked ? 'Unlock the text layer to fit it' : 'Fit rendered text inside the canvas'}
        />
        <TextActionButton
          disabled={locked}
          icon={<SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5" />}
          label="Fit text to canvas width"
          onClick={() => fitTextLayerToWidth(layer.id)}
          tooltip={locked ? 'Unlock the text layer to fit it' : 'Scale rendered text to the canvas width'}
        />
        <TextActionButton
          icon={<Search aria-hidden="true" className="h-3.5 w-3.5" />}
          label="Text to selection"
          onClick={() => textLayerToSelection(layer.id)}
          tooltip="Convert rendered text alpha into a live selection"
        />
        <TextActionButton
          disabled={locked}
          icon={<Layers aria-hidden="true" className="h-3.5 w-3.5" />}
          label="Rasterize text layer"
          onClick={() => rasterizeTextLayer(layer.id)}
          tooltip={locked ? 'Unlock the text layer to rasterize it' : 'Keep the pixels and stop editing this as type'}
	        />
	      </div>
      <div className="grid grid-cols-[64px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Font</span>
        <FontBrowser onChange={(fontFamily) => update({ fontFamily })} value={text.fontFamily} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberInput
          label="X"
          max={maxTextX}
          min={0}
          onChange={(event) => update({ x: event.currentTarget.valueAsNumber })}
          step={1}
          value={Math.round(text.x)}
        />
        <NumberInput
          label="Y"
          max={maxTextY}
          min={0}
          onChange={(event) => update({ y: event.currentTarget.valueAsNumber })}
          step={1}
          value={Math.round(text.y)}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberInput
          label="Size"
          max={400}
          min={6}
          onChange={(event) => update({ fontSize: event.currentTarget.valueAsNumber })}
          step={1}
          value={Math.round(text.fontSize)}
        />
        <NumberInput
          label="Line"
          max={3}
          min={0.5}
          onChange={(event) => update({ lineHeight: event.currentTarget.valueAsNumber })}
          step={0.05}
          value={Math.round(text.lineHeight * 100) / 100}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberInput
          label="Track"
          max={80}
          min={-20}
          onChange={(event) => update({ letterSpacing: event.currentTarget.valueAsNumber })}
          step={0.5}
          value={Math.round(text.letterSpacing * 10) / 10}
        />
        <NumberInput
          label="Weight"
          max={1000}
          min={1}
          onChange={(event) => update({ fontWeight: event.currentTarget.valueAsNumber })}
          step={1}
          value={Math.round(text.fontWeight ?? (text.bold ? 700 : 400))}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberInput
          label="Width %"
          max={200}
          min={50}
          onChange={(event) => update({ fontStretch: event.currentTarget.valueAsNumber })}
          step={1}
          value={Math.round(text.fontStretch ?? 100)}
        />
        <div className="flex items-end pb-1 text-[10px] leading-4 text-muted">
          Variable fonts map Weight to wght and Width to wdth.
        </div>
      </div>
      <div className="grid grid-cols-[64px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Align</span>
        <ToggleGroup
          items={textAlignToggleItems().map((item) => ({
            ...item,
            icon: textAlignIcon(item.value as NonNullable<Layer['text']>['align']),
          }))}
          label="Text alignment"
          onValueChange={(value) => update({ align: value as NonNullable<Layer['text']>['align'] })}
          value={text.align}
        />
      </div>
      <div className="grid grid-cols-[64px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Color</span>
        <label className="flex h-7 cursor-pointer items-center gap-2 rounded border border-border bg-input px-2">
          <input className="h-4 w-6 cursor-pointer rounded border border-border bg-transparent p-0" onChange={(event) => update({ color: event.currentTarget.value })} type="color" value={text.color} />
          <span className="font-mono text-[11px] uppercase text-secondary">{text.color}</span>
        </label>
      </div>
      <div className="flex gap-1">
        <TextStyleToggleButton
          active={text.bold}
          ariaLabel={boldMeta.ariaLabel}
          icon={<Bold aria-hidden="true" className="h-3.5 w-3.5" />}
          onClick={() => update({ bold: !text.bold })}
          tooltip={boldMeta.tooltip}
        />
        <TextStyleToggleButton
          active={text.italic}
          ariaLabel={italicMeta.ariaLabel}
          icon={<Italic aria-hidden="true" className="h-3.5 w-3.5" />}
          onClick={() => update({ italic: !text.italic })}
          tooltip={italicMeta.tooltip}
        />
      </div>
      <InspectorInlineDisclosure
        id="text-styles"
        onOpenChange={onTextStylesOpenChange}
        open={textStylesOpen}
        summary={totalTextStylePresetCount.toString() + ' styles'}
        title="Type styles"
      >
        <div className="px-3 pb-3">
          <div className="mb-1.5 flex items-center gap-2">
          <SearchInput
            className="h-7 min-w-0 flex-1"
            clearLabel="Clear Type Style search"
            countLabel={visibleTextStylePresetCount.toString() + '/' + totalTextStylePresetCount.toString()}
            countTooltip={
              visibleTextStylePresetCount.toString() +
              ' of ' +
              totalTextStylePresetCount.toString() +
              ' Type ' +
              (totalTextStylePresetCount === 1 ? 'Style' : 'Styles') +
              ' visible'
            }
            label="Search Type Styles"
            onChange={setTextStyleSearch}
            onClear={() => setTextStyleSearch('')}
            placeholder="Search Type Styles..."
            value={textStyleSearch}
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {textStylePresetEmptyState ? (
            <div className="flex min-h-6 min-w-0 flex-1 items-center gap-1.5 rounded border border-dashed border-border bg-panel px-2 text-[11px] text-muted">
              <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{textStylePresetEmptyState.body}</span>
              <button
                className="focus-ring h-5 rounded px-1.5 text-[10px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                onClick={() => setTextStyleSearch('')}
                type="button"
              >
                {textStylePresetEmptyState.actionLabel}
              </button>
            </div>
          ) : null}
          {filteredBuiltInTextStylePresets.map((preset) => {
            const presetMeta = textStylePresetButtonMeta(preset);

            return (
              <TooltipButton
                className="focus-ring h-6 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                key={preset.id}
                label={presetMeta.ariaLabel}
                onClick={() => applyTextStylePreset(preset.id)}
                tooltip={presetMeta.tooltip}
              >
                {preset.label}
              </TooltipButton>
            );
          })}
          {filteredCustomTextStylePresets.map((preset) => {
            const presetMeta = textStylePresetButtonMeta(preset);

            return (
            <span
              className="inline-flex h-6 items-center rounded border border-accent-muted bg-panel text-[11px] text-secondary"
              key={preset.id}
            >
              <TooltipButton
                className="focus-ring h-full rounded-l pl-2 pr-1 text-accent transition-colors duration-150 ease-pro hover:text-primary"
                label={presetMeta.ariaLabel}
                onClick={() => applyTextStylePreset(preset.id)}
                tooltip={presetMeta.tooltip}
              >
                {preset.label}
              </TooltipButton>
              <button
                aria-label={'Delete ' + preset.label}
                className="focus-ring grid h-full w-5 place-items-center rounded-r text-muted transition-colors duration-150 ease-pro hover:text-danger"
                onClick={() => setDeleteTextStylePresetId(preset.id)}
                type="button"
              >
                ×
              </button>
            </span>
            );
          })}
          <Tooltip content="Save this text layer's typography as a reusable preset" side="bottom">
            <button
              className="focus-ring h-6 rounded border border-dashed border-border px-2 text-[11px] text-muted transition-colors duration-150 ease-pro hover:border-accent hover:text-primary"
              onClick={openSaveTextStyleDialog}
              type="button"
            >
              + Save Type
            </button>
          </Tooltip>
          </div>
        </div>
      </InspectorInlineDisclosure>
      <InspectorInlineDisclosure
        id="text-handoff"
        onOpenChange={onTextHandoffOpenChange}
        open={textHandoffOpen}
        summary={handoffDetail}
        title="Developer handoff"
      >
        <div className="px-3 pb-3">
          <div className="mb-1.5 grid grid-cols-[minmax(0,1fr)_104px] items-center gap-2">
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-normal text-muted">Text snippet</div>
              <div className="mt-0.5 truncate font-mono text-[10px] text-secondary">{handoffDetail}</div>
            </div>
            <Select
              label="Text handoff format"
              onChange={(value) => setHandoffFormat(value as TextLayerClipboardFormat)}
              options={TEXT_HANDOFF_FORMAT_OPTIONS}
              value={handoffFormat}
            />
          </div>
          <pre
            aria-label="Text handoff preview"
            className="max-h-28 overflow-auto whitespace-pre-wrap break-words border border-border bg-panel-raised p-2 font-mono text-[10px] leading-4 text-secondary"
          >
            {handoffPayload.text}
          </pre>
          <button
            className="focus-ring mt-1.5 inline-flex h-7 w-full items-center justify-center gap-1.5 rounded border border-border bg-panel text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={() => void copyTextFormat(handoffFormat)}
            type="button"
          >
            <Copy aria-hidden="true" className="h-3.5 w-3.5" />
            Copy {TEXT_HANDOFF_FORMAT_OPTIONS.find((option) => option.value === handoffFormat)?.label ?? 'Snippet'}
          </button>
        </div>
      </InspectorInlineDisclosure>
      </div>
      <SaveTextStylePresetDialog
        name={saveTextStyleName}
        onNameChange={setSaveTextStyleName}
        onOpenChange={setSaveTextStyleDialogOpen}
        onSubmit={submitSaveTextStylePreset}
        open={saveTextStyleDialogOpen}
      />
      <ConfirmDialog
        body={
          textStylePresetPendingDelete
            ? 'Delete the custom type style "' + textStylePresetPendingDelete.label + '"? This removes it from local storage.'
            : 'Delete this custom type style? This removes it from local storage.'
        }
        confirmLabel="Delete Preset"
        onConfirm={confirmDeleteTextStylePreset}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTextStylePresetId(null);
          }
        }}
        open={deleteTextStylePresetId !== null}
        title="Delete Type Style"
      />
    </>
  );
}

function TextActionButton({
  disabled,
  icon,
  label,
  onClick,
  tooltip,
}: {
  disabled?: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void;
  tooltip: string;
}) {
  const className = clsx(
    'focus-ring grid h-7 place-items-center rounded border border-border bg-panel text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary',
    disabled && 'cursor-not-allowed opacity-40 hover:bg-panel hover:text-secondary',
  );

  if (disabled) {
    return (
      <Tooltip content={tooltip} side="bottom">
        <span
          aria-disabled="true"
          aria-label={label}
          className={className}
          role="button"
          tabIndex={0}
        >
          {icon}
        </span>
      </Tooltip>
    );
  }

  return (
    <Tooltip content={tooltip} side="bottom">
      <button
        aria-label={label}
        className={className}
        onClick={onClick}
        type="button"
      >
        {icon}
      </button>
    </Tooltip>
  );
}

function TooltipButton({
  children,
  className,
  disabled = false,
  label,
  onClick,
  tooltip,
}: {
  children: ReactNode;
  className: string;
  disabled?: boolean;
  label: string;
  onClick: () => void;
  tooltip: string;
}) {
  const controlClassName = clsx(
    className,
    disabled && 'cursor-not-allowed opacity-40 hover:border-border hover:text-muted',
  );

  if (disabled) {
    return (
      <Tooltip content={tooltip} side="bottom">
        <span
          aria-disabled="true"
          aria-label={label}
          className={controlClassName}
          role="button"
          tabIndex={0}
        >
          {children}
        </span>
      </Tooltip>
    );
  }

  return (
    <Tooltip content={tooltip} side="bottom">
      <button
        aria-label={label}
        className={controlClassName}
        onClick={onClick}
        type="button"
      >
        {children}
      </button>
    </Tooltip>
  );
}

function lookPresetAuditionTooltip(preset: OpPreset): string {
  const count = validOpPresetNodeCount(preset);
  return 'Preview ' + preset.label + ' · click or press Enter to apply '
    + count.toString() + ' editable adjustment ' + (count === 1 ? 'node' : 'nodes');
}

function LookPresetButton({
  children,
  className,
  disabled,
  label,
  onApply,
  onBlur,
  onFocus,
  onKeyDown,
  onPointerCancel,
  onPointerDown,
  onPointerEnter,
  onPointerLeave,
  presetId,
  previewing,
  tooltip,
}: {
  children: ReactNode;
  className: string;
  disabled: boolean;
  label: string;
  onApply: () => void;
  onBlur: () => void;
  onFocus: (event: FocusEvent<HTMLButtonElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onPointerCancel: () => void;
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerEnter: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerLeave: () => void;
  presetId: string;
  previewing: boolean;
  tooltip: string;
}) {
  const controlClassName = clsx(
    className,
    previewing && 'border-accent-muted bg-accent-muted/30 text-accent-hover',
    disabled && 'cursor-not-allowed opacity-40 hover:border-border hover:text-muted',
  );

  if (disabled) {
    return (
      <Tooltip content={tooltip} side="bottom">
        <span
          aria-disabled="true"
          aria-label={label}
          className={controlClassName}
          data-look-preset-id={presetId}
          data-look-previewing="false"
          role="button"
          tabIndex={0}
        >
          {children}
        </span>
      </Tooltip>
    );
  }

  return (
    <Tooltip content={tooltip} side="bottom">
      <button
        aria-describedby={LOOK_PRESET_AUDITION_HELP_ID}
        aria-label={label}
        className={controlClassName}
        data-look-preset-id={presetId}
        data-look-previewing={previewing ? 'true' : 'false'}
        onBlur={onBlur}
        onClick={onApply}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        onPointerCancel={onPointerCancel}
        onPointerDown={onPointerDown}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        type="button"
      >
        {children}
      </button>
    </Tooltip>
  );
}

function TextStyleToggleButton({
  active,
  ariaLabel,
  icon,
  onClick,
  tooltip,
}: {
  active: boolean;
  ariaLabel: string;
  icon: ReactNode;
  onClick: () => void;
  tooltip: string;
}) {
  return (
    <Tooltip content={tooltip} side="bottom">
      <button
        aria-label={ariaLabel}
        aria-pressed={active}
        className={clsx(
          'focus-ring grid h-7 flex-1 place-items-center rounded border text-[12px] transition-colors duration-150 ease-pro',
          active ? 'border-accent bg-accent-muted text-primary' : 'border-border bg-input text-secondary hover:text-primary',
        )}
        onClick={onClick}
        type="button"
      >
        {icon}
      </button>
    </Tooltip>
  );
}

function textAlignIcon(align: NonNullable<Layer['text']>['align']): ReactNode {
  if (align === 'center') {
    return <AlignCenter aria-hidden="true" className="h-3.5 w-3.5" />;
  }

  if (align === 'right') {
    return <AlignRight aria-hidden="true" className="h-3.5 w-3.5" />;
  }

  return <AlignLeft aria-hidden="true" className="h-3.5 w-3.5" />;
}

interface StyleParamSpec {
  name: string;
  label: string;
  kind: 'color' | 'slider' | 'choice';
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ value: string; label: string }>;
}

const STYLE_PARAM_SPECS: Record<LayerStyleType, StyleParamSpec[]> = {
  'drop-shadow': [
    { name: 'color', label: 'Color', kind: 'color' },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01 },
    { name: 'distance', label: 'Distance', kind: 'slider', min: 0, max: 100, step: 1 },
    { name: 'angle', label: 'Angle', kind: 'slider', min: -180, max: 180, step: 1 },
    { name: 'size', label: 'Size', kind: 'slider', min: 0, max: 100, step: 1 },
  ],
  'inner-shadow': [
    { name: 'color', label: 'Color', kind: 'color' },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01 },
    { name: 'distance', label: 'Distance', kind: 'slider', min: 0, max: 100, step: 1 },
    { name: 'angle', label: 'Angle', kind: 'slider', min: -180, max: 180, step: 1 },
    { name: 'size', label: 'Size', kind: 'slider', min: 0, max: 100, step: 1 },
  ],
  'outer-glow': [
    { name: 'color', label: 'Color', kind: 'color' },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01 },
    { name: 'size', label: 'Size', kind: 'slider', min: 0, max: 100, step: 1 },
  ],
  'inner-glow': [
    { name: 'color', label: 'Color', kind: 'color' },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01 },
    { name: 'size', label: 'Size', kind: 'slider', min: 0, max: 100, step: 1 },
  ],
  'bevel-emboss': [
    { name: 'highlightColor', label: 'Highlight', kind: 'color' },
    { name: 'shadowColor', label: 'Shadow', kind: 'color' },
    { name: 'angle', label: 'Angle', kind: 'slider', min: -180, max: 180, step: 1 },
    { name: 'size', label: 'Size', kind: 'slider', min: 1, max: 60, step: 1 },
    { name: 'depth', label: 'Depth', kind: 'slider', min: 0, max: 3, step: 0.05 },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01 },
  ],
  stroke: [
    { name: 'color', label: 'Color', kind: 'color' },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01 },
    { name: 'width', label: 'Width', kind: 'slider', min: 1, max: 50, step: 1 },
    {
      name: 'placement',
      label: 'Placement',
      kind: 'choice',
      options: [
        { value: 'outside', label: 'Outside' },
        { value: 'center', label: 'Center' },
        { value: 'inside', label: 'Inside' },
      ],
    },
  ],
  'color-overlay': [
    { name: 'color', label: 'Color', kind: 'color' },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01 },
  ],
  'gradient-overlay': [
    { name: 'color1', label: 'Color 1', kind: 'color' },
    { name: 'color2', label: 'Color 2', kind: 'color' },
    { name: 'angle', label: 'Angle', kind: 'slider', min: -180, max: 180, step: 1 },
    { name: 'opacity', label: 'Opacity', kind: 'slider', min: 0, max: 1, step: 0.01 },
  ],
};

interface LayerStyleSliderControlProps {
  spec: StyleParamSpec;
  value: number;
  defaultValue?: number;
  onSet: (value: number) => void;
}

/** Themed numeric row for a layer-style param, mirroring the Effect node editor's ScalarSliderControl. */
function LayerStyleSliderControl({ spec, value, defaultValue, onSet }: LayerStyleSliderControlProps) {
  const min = spec.min ?? 0;
  const max = spec.max ?? 100;
  const step = spec.step ?? 1;
  const noop = () => {};

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-muted">
        <span>{spec.label}</span>
        <ScrubValue
          begin={noop}
          className="-mr-1"
          commit={noop}
          defaultValue={defaultValue}
          format={formatNumber}
          label={spec.label}
          max={max}
          min={min}
          preview={onSet}
          step={step}
          suffix=""
          value={value}
        />
      </div>
      <div className="grid grid-cols-[1fr_68px] items-center gap-2">
        <Slider label={spec.label} max={max} min={min} onChange={onSet} step={step} value={value} />
        <NumberInput
          label={spec.label}
          max={max}
          min={min}
          onChange={(event) => onSet(clamp(Number(event.currentTarget.value), min, max))}
          step={step}
          value={Number(value.toFixed(3))}
        />
      </div>
    </div>
  );
}

function LayerStylesSection({ layer }: { layer: Layer }) {
  const addLayerStyle = useEditorStore((state) => state.addLayerStyle);
  const applyLayerStylePreset = useEditorStore((state) => state.applyLayerStylePreset);
  const toggleLayerStyle = useEditorStore((state) => state.toggleLayerStyle);
  const duplicateLayerStyle = useEditorStore((state) => state.duplicateLayerStyle);
  const setLayerStylesEnabled = useEditorStore((state) => state.setLayerStylesEnabled);
  const reorderLayerStyle = useEditorStore((state) => state.reorderLayerStyle);
  const setLayerStyleParam = useEditorStore((state) => state.setLayerStyleParam);
  const resetLayerStyleParams = useEditorStore((state) => state.resetLayerStyleParams);
  const deleteLayerStyle = useEditorStore((state) => state.deleteLayerStyle);
  const customLayerStylePresets = useEditorStore((state) => state.customLayerStylePresets);
  const saveCurrentLayerStylesAsPreset = useEditorStore((state) => state.saveCurrentLayerStylesAsPreset);
  const deleteCustomLayerStylePreset = useEditorStore((state) => state.deleteCustomLayerStylePreset);
  const [draggingStyleId, setDraggingStyleId] = useState<string | null>(null);
  const [styleDropIndicator, setStyleDropIndicator] = useState<{ styleId: string; position: EffectDropPosition } | null>(
    null,
  );
  const [saveStyleDialogOpen, setSaveStyleDialogOpen] = useState(false);
  const [saveStyleName, setSaveStyleName] = useState('Layer FX');
  const [deleteStylePresetId, setDeleteStylePresetId] = useState<string | null>(null);
  const [styleAddPopoverOpen, setStyleAddPopoverOpen] = useState(false);
  const [styleSearch, setStyleSearch] = useState('');
  const [stylePresetSearch, setStylePresetSearch] = useState('');
  const [activeStyleType, setActiveStyleType] = useState<LayerStyleType | null>(null);
  const styleSearchInputRef = useRef<HTMLInputElement | null>(null);
  const activeStyleButtonRef = useRef<HTMLButtonElement | null>(null);
  const styles = layer.styles ?? [];
  const styleCount = styles.length;
  const saveStyleMeta = layerStylePresetSaveMeta(styleCount);
  const enabledStyleCount = styles.filter((style) => style.enabled).length;
  const layerStylesToggle = layerStyleStackToggleMeta(layer.name, styleCount, enabledStyleCount);
  const LayerStylesToggleIcon = layerStylesToggle.nextEnabled ? Eye : EyeOff;
  const styleOptions = useMemo(layerStyleAddOptions, []);
  const filteredStyleOptions = useMemo(() => filterLayerStyleOptions(styleOptions, styleSearch), [styleOptions, styleSearch]);
  const firstVisibleStyle = firstLayerStyleOption(filteredStyleOptions);
  const activeVisibleStyle = filteredStyleOptions.find((option) => option.type === activeStyleType) ?? firstVisibleStyle;
  const styleSearchActive = styleSearch.trim().length > 0;
  const styleEmptyState = filteredStyleOptions.length === 0 ? layerStyleSearchEmptyState(styleSearch) : null;
  const filteredBuiltInLayerStylePresets = useMemo(() => filterLayerStylePresets(LAYER_STYLE_PRESETS, stylePresetSearch), [stylePresetSearch]);
  const filteredCustomLayerStylePresets = useMemo(
    () => filterLayerStylePresets(customLayerStylePresets, stylePresetSearch),
    [customLayerStylePresets, stylePresetSearch],
  );
  const visibleLayerStylePresetCount = filteredBuiltInLayerStylePresets.length + filteredCustomLayerStylePresets.length;
  const totalLayerStylePresetCount = LAYER_STYLE_PRESETS.length + customLayerStylePresets.length;
  const layerStylePresetEmptyState =
    visibleLayerStylePresetCount === 0 ? layerStylePresetSearchEmptyState(stylePresetSearch) : null;
  const stylePresetPendingDelete = customLayerStylePresets.find((preset) => preset.id === deleteStylePresetId) ?? null;
  useEffect(() => {
    if (!styleAddPopoverOpen) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      styleSearchInputRef.current?.focus();
      styleSearchInputRef.current?.select();
    });

    return () => window.cancelAnimationFrame(frame);
  }, [styleAddPopoverOpen]);

  useEffect(() => {
    if (!styleAddPopoverOpen) {
      return;
    }

    const activeStillVisible = activeStyleType ? filteredStyleOptions.some((option) => option.type === activeStyleType) : false;
    const nextActiveType = activeStillVisible ? activeStyleType : (filteredStyleOptions[0]?.type ?? null);

    if (nextActiveType !== activeStyleType) {
      setActiveStyleType(nextActiveType);
    }
  }, [activeStyleType, filteredStyleOptions, styleAddPopoverOpen]);

  useEffect(() => {
    if (!styleAddPopoverOpen || !activeStyleType) {
      return;
    }

    activeStyleButtonRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeStyleType, styleAddPopoverOpen]);

  const closeStyleAddPopover = () => {
    setStyleAddPopoverOpen(false);
    setActiveStyleType(null);
  };
  const submitStyleOption = (type: LayerStyleType) => {
    addLayerStyle(type);
    closeStyleAddPopover();
  };
  const submitActiveStyle = () => {
    if (activeVisibleStyle) {
      submitStyleOption(activeVisibleStyle.type);
    }
  };
  const moveActiveStyle = (direction: -1 | 1) => {
    setActiveStyleType((currentType) => adjacentLayerStyleOption(filteredStyleOptions, currentType, direction)?.type ?? null);
  };
  const openSaveStyleDialog = () => {
    if (styleCount === 0) {
      return;
    }

    setSaveStyleName(layer.name.trim() ? layer.name.trim() + ' FX' : 'Layer FX');
    setSaveStyleDialogOpen(true);
  };
  const submitSaveStylePreset = () => {
    saveCurrentLayerStylesAsPreset(saveStyleName);
    setSaveStyleDialogOpen(false);
  };
  const confirmDeleteStylePreset = () => {
    if (deleteStylePresetId) {
      deleteCustomLayerStylePreset(deleteStylePresetId);
      setDeleteStylePresetId(null);
    }
  };

  return (
    <>
      <div className="space-y-2 p-3">
      <div className="flex items-center justify-between">
        <span className="text-[10px] uppercase tracking-normal text-muted">Layer Styles</span>
        <div className="flex items-center gap-1">
          <TooltipIconButton
            active={layerStylesToggle.active}
            className="h-6 w-6"
            disabled={styleCount === 0}
            label={layerStylesToggle.ariaLabel}
            onClick={() => setLayerStylesEnabled(layer.id, layerStylesToggle.nextEnabled)}
            side="bottom"
            size="sm"
            tooltip={layerStylesToggle.tooltip}
          >
            <LayerStylesToggleIcon aria-hidden="true" className="h-3 w-3" />
          </TooltipIconButton>
          <Popover.Root
            open={styleAddPopoverOpen}
            onOpenChange={(open) => {
              setStyleAddPopoverOpen(open);
              if (!open) {
                setActiveStyleType(null);
              }
            }}
          >
            <Popover.Trigger asChild>
              <button
                className="focus-ring inline-flex h-6 items-center gap-1 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                type="button"
              >
                <Plus aria-hidden="true" className="h-3 w-3" />
                Add
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="end"
                className="z-50 w-[278px] rounded border border-border bg-panel-raised p-2 text-[12px] text-primary shadow-xl shadow-black/30"
                sideOffset={6}
              >
                <div className="mb-2 flex h-7 items-center gap-2 rounded border border-border bg-input px-2">
                  <input
                    aria-label="Search layer styles"
                    className="focus-ring h-5 min-w-0 flex-1 rounded bg-transparent px-1 text-[12px] text-primary placeholder:text-muted"
                    onChange={(event) => setStyleSearch(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowDown') {
                        event.preventDefault();
                        moveActiveStyle(1);
                        return;
                      }

                      if (event.key === 'ArrowUp') {
                        event.preventDefault();
                        moveActiveStyle(-1);
                        return;
                      }

                      if (event.key === 'Enter' && activeVisibleStyle) {
                        event.preventDefault();
                        submitActiveStyle();
                      }
                    }}
                    placeholder="Search layer styles..."
                    ref={styleSearchInputRef}
                    value={styleSearch}
                  />
                  <span className="numeric shrink-0 text-[10px] text-muted">
                    {filteredStyleOptions.length}/{styleOptions.length}
                  </span>
                  {styleSearchActive ? (
                    <button
                      aria-label="Clear layer style search"
                      className="focus-ring grid h-5 w-5 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                      onClick={() => setStyleSearch('')}
                      type="button"
                    >
                      <X aria-hidden="true" className="h-3 w-3" />
                    </button>
                  ) : null}
                </div>
                <div className="space-y-1">
                  {styleEmptyState ? (
                    <div className="rounded border border-dashed border-border bg-input px-3 py-5 text-center">
                      <Search aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
                      <div className="text-[12px] font-medium text-secondary">{styleEmptyState.title}</div>
                      <div className="mx-auto mt-1 max-w-[210px] text-[11px] leading-4 text-muted">{styleEmptyState.body}</div>
                      <button
                        className="focus-ring mt-3 h-7 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                        onClick={() => setStyleSearch('')}
                        type="button"
                      >
                        {styleEmptyState.actionLabel}
                      </button>
                    </div>
                  ) : null}
                  {filteredStyleOptions.map((option) => {
                    const active = option.type === activeStyleType;

                    return (
                      <Popover.Close asChild key={option.type}>
                        <button
                          aria-current={active ? 'true' : undefined}
                          aria-label={'Add ' + option.label + ' layer style. ' + option.description}
                          className={clsx(
                            'focus-ring block min-h-[54px] w-full rounded px-2 py-1.5 text-left transition-colors duration-150 ease-pro',
                            active ? 'bg-active text-primary' : 'text-secondary hover:bg-hover hover:text-primary',
                          )}
                          onClick={() => submitStyleOption(option.type)}
                          onMouseEnter={() => setActiveStyleType(option.type)}
                          ref={active ? activeStyleButtonRef : undefined}
                          type="button"
                        >
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate text-[12px] font-medium">{option.label}</span>
                            <span className="shrink-0 rounded border border-border bg-input px-1.5 py-0.5 text-[10px] uppercase tracking-normal text-muted">
                              {option.category}
                            </span>
                          </span>
                          <span className="mt-0.5 block text-[10px] leading-4 text-muted">{option.description}</span>
                        </button>
                      </Popover.Close>
                    );
                  })}
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>
      </div>

      <SearchInput
        className="h-7"
        clearLabel="Clear layer styles preset search"
        countLabel={visibleLayerStylePresetCount.toString() + '/' + totalLayerStylePresetCount.toString()}
        countTooltip={
          visibleLayerStylePresetCount.toString() +
          ' of ' +
          totalLayerStylePresetCount.toString() +
          ' layer styles ' +
          (totalLayerStylePresetCount === 1 ? 'preset' : 'presets') +
          ' visible'
        }
        label="Search layer style presets"
        onChange={setStylePresetSearch}
        onClear={() => setStylePresetSearch('')}
        placeholder="Search style presets..."
        value={stylePresetSearch}
      />

      <div className="flex flex-wrap gap-1">
        {layerStylePresetEmptyState ? (
          <div className="flex min-h-6 min-w-0 flex-1 items-center gap-1.5 rounded border border-dashed border-border bg-input px-2 text-[11px] text-muted">
            <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{layerStylePresetEmptyState.body}</span>
            <button
              className="focus-ring h-5 rounded px-1.5 text-[10px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={() => setStylePresetSearch('')}
              type="button"
            >
              {layerStylePresetEmptyState.actionLabel}
            </button>
          </div>
        ) : null}
        {filteredBuiltInLayerStylePresets.map((preset) => {
          const presetMeta = layerStylePresetButtonMeta(preset);

          return (
            <TooltipButton
              className="focus-ring h-6 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              key={preset.id}
              label={presetMeta.ariaLabel}
              onClick={() => applyLayerStylePreset(preset.id)}
              tooltip={presetMeta.tooltip}
            >
              {preset.label}
            </TooltipButton>
          );
        })}
        {filteredCustomLayerStylePresets.map((preset) => {
          const presetMeta = layerStylePresetButtonMeta(preset);

          return (
            <span
              className="inline-flex h-6 items-center rounded border border-accent-muted bg-input text-[11px] text-secondary"
              key={preset.id}
            >
              <TooltipButton
                className="focus-ring h-full rounded-l pl-2 pr-1 text-accent transition-colors duration-150 ease-pro hover:text-primary"
                label={presetMeta.ariaLabel}
                onClick={() => applyLayerStylePreset(preset.id)}
                tooltip={presetMeta.tooltip}
              >
                {preset.label}
              </TooltipButton>
              <button
                aria-label={'Delete ' + preset.label}
                className="focus-ring grid h-full w-5 place-items-center rounded-r text-muted transition-colors duration-150 ease-pro hover:text-danger"
                onClick={() => setDeleteStylePresetId(preset.id)}
                type="button"
              >
                ×
              </button>
            </span>
          );
        })}
        <TooltipButton
          className="focus-ring h-6 rounded border border-dashed border-border px-2 text-[11px] text-muted transition-colors duration-150 ease-pro hover:border-accent hover:text-primary"
          disabled={saveStyleMeta.disabled}
          label={saveStyleMeta.ariaLabel}
          onClick={openSaveStyleDialog}
          tooltip={saveStyleMeta.tooltip}
        >
          + Save styles
        </TooltipButton>
      </div>

      {styles.length === 0 ? (
        <div className="rounded border border-dashed border-border bg-input px-3 py-4 text-center">
          <Sparkles aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
          <div className="text-[12px] font-medium text-secondary">No layer styles yet</div>
          <div className="mx-auto mt-1 max-w-[220px] text-[11px] leading-4 text-muted">
            Add a common finish, or use presets for full style stacks.
          </div>
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            {EMPTY_LAYER_STYLE_QUICK_STARTS.map((option) => (
              <button
                className="focus-ring h-7 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                key={option.type}
                onClick={() => addLayerStyle(option.type)}
                type="button"
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        styles.map((style, index) => {
          const styleLabel = LAYER_STYLE_LABELS[style.type];
          const toggleStyleLabel = (style.enabled ? 'Disable ' : 'Enable ') + styleLabel;
          const duplicateStyleLabel = 'Duplicate ' + styleLabel;
          const deleteStyleLabel = 'Delete ' + styleLabel;
          const moveStyleUpLabel = 'Move ' + styleLabel + ' up';
          const moveStyleDownLabel = 'Move ' + styleLabel + ' down';
          const resetStyleLabel = 'Reset ' + styleLabel + ' to defaults';
          const styleDefaults = layerStyleDefaultParams(style.type);
          const styleAtDefault =
            Object.keys(style.params).length === Object.keys(styleDefaults).length &&
            Object.keys(styleDefaults).every((key) => style.params[key] === styleDefaults[key]);
          const styleIds = styles.map((candidate) => candidate.id);
          const moveStyleUp = stackMoveTarget(styleIds, index, 'up');
          const moveStyleDown = stackMoveTarget(styleIds, index, 'down');

          return (
            <div
              className={clsx(
                'relative rounded border border-border bg-canvas p-2 transition-opacity duration-150 ease-pro',
                draggingStyleId === style.id && 'opacity-50',
              )}
              key={style.id}
              onDragOver={(event) => {
                event.preventDefault();
                setStyleDropIndicator({ styleId: style.id, position: effectRowDropPosition(event) });
              }}
              onDrop={(event) => {
                event.preventDefault();
                const sourceStyleId = event.dataTransfer.getData('application/x-gimpshop-layer-style') || draggingStyleId;
                const position =
                  styleDropIndicator?.styleId === style.id ? styleDropIndicator.position : effectRowDropPosition(event);

                if (sourceStyleId) {
                  reorderLayerStyle(layer.id, sourceStyleId, style.id, position);
                }

                setDraggingStyleId(null);
                setStyleDropIndicator(null);
              }}
            >
              {styleDropIndicator?.styleId === style.id ? (
                <span
                  className={clsx(
                    'pointer-events-none absolute left-1 right-1 h-px bg-accent',
                    styleDropIndicator.position === 'above' ? 'top-0' : 'bottom-0',
                  )}
                />
              ) : null}
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1">
                  <button
                    aria-label={'Drag ' + styleLabel}
                    className="focus-ring grid h-5 w-5 shrink-0 cursor-grab place-items-center rounded text-muted active:cursor-grabbing"
                    draggable
                    onDragEnd={() => {
                      setDraggingStyleId(null);
                      setStyleDropIndicator(null);
                    }}
                    onDragStart={(event) => {
                      setDraggingStyleId(style.id);
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('application/x-gimpshop-layer-style', style.id);
                    }}
                    type="button"
                  >
                    <GripVertical aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-medium text-primary">{styleLabel}</div>
                    <div className="truncate text-[10px] text-muted">{layerStyleMetaText(style)}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <Tooltip content={moveStyleUpLabel} side="left">
                    <button
                      aria-label={moveStyleUpLabel}
                      className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:text-primary disabled:pointer-events-none disabled:opacity-40"
                      disabled={!moveStyleUp}
                      onClick={() => {
                        if (moveStyleUp) {
                          reorderLayerStyle(layer.id, style.id, moveStyleUp.targetId, moveStyleUp.position);
                        }
                      }}
                      type="button"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                  <Tooltip content={moveStyleDownLabel} side="left">
                    <button
                      aria-label={moveStyleDownLabel}
                      className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:text-primary disabled:pointer-events-none disabled:opacity-40"
                      disabled={!moveStyleDown}
                      onClick={() => {
                        if (moveStyleDown) {
                          reorderLayerStyle(layer.id, style.id, moveStyleDown.targetId, moveStyleDown.position);
                        }
                      }}
                      type="button"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                  <Tooltip content={resetStyleLabel} side="left">
                    <button
                      aria-label={resetStyleLabel}
                      className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:text-primary disabled:pointer-events-none disabled:opacity-40"
                      disabled={styleAtDefault}
                      onClick={() => resetLayerStyleParams(layer.id, style.id)}
                      type="button"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                  <Tooltip content={toggleStyleLabel} side="left">
                    <button
                      aria-label={toggleStyleLabel}
                      className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:text-primary"
                      onClick={() => toggleLayerStyle(style.id)}
                      type="button"
                    >
                      {style.enabled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    </button>
                  </Tooltip>
                  <Tooltip content={duplicateStyleLabel} side="left">
                    <button
                      aria-label={duplicateStyleLabel}
                      className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:text-primary"
                      onClick={() => duplicateLayerStyle(style.id)}
                      type="button"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                  <Tooltip content={deleteStyleLabel} side="left">
                    <button
                      aria-label={deleteStyleLabel}
                      className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:text-danger"
                      onClick={() => deleteLayerStyle(style.id)}
                      type="button"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                </div>
              </div>
              <div className="space-y-1.5">
                {STYLE_PARAM_SPECS[style.type].map((spec) => {
                  const value = style.params[spec.name];

                  if (spec.kind === 'color') {
                    const hex = typeof value === 'string' ? value : '#000000';
                    return (
                      <div className="grid grid-cols-[64px_1fr] items-center gap-2" key={spec.name}>
                        <span className="text-[11px] text-muted">{spec.label}</span>
                        <label className="flex h-7 cursor-pointer items-center gap-2 rounded border border-border bg-input px-2">
                          <input className="h-4 w-6 cursor-pointer rounded border border-border bg-transparent p-0" onChange={(event) => setLayerStyleParam(style.id, spec.name, event.currentTarget.value)} type="color" value={hex} />
                          <span className="font-mono text-[11px] uppercase text-secondary">{hex}</span>
                        </label>
                      </div>
                    );
                  }

                  if (spec.kind === 'choice') {
                    return (
                      <div className="grid grid-cols-[64px_1fr] items-center gap-2" key={spec.name}>
                        <span className="text-[11px] text-muted">{spec.label}</span>
                        <Select label={spec.label} onChange={(next) => setLayerStyleParam(style.id, spec.name, next)} options={spec.options ?? []} value={typeof value === 'string' ? value : ''} />
                      </div>
                    );
                  }

                  const numeric = typeof value === 'number' ? value : 0;
                  const numericDefault = typeof styleDefaults[spec.name] === 'number' ? (styleDefaults[spec.name] as number) : undefined;
                  return (
                    <LayerStyleSliderControl
                      defaultValue={numericDefault}
                      key={spec.name}
                      onSet={(next) => setLayerStyleParam(style.id, spec.name, next)}
                      spec={spec}
                      value={numeric}
                    />
                  );
                })}
              </div>
            </div>
          );
        })
      )}
      </div>
      <SaveLayerStylePresetDialog
        name={saveStyleName}
        onNameChange={setSaveStyleName}
        onOpenChange={setSaveStyleDialogOpen}
        onSubmit={submitSaveStylePreset}
        open={saveStyleDialogOpen}
        styleCount={styleCount}
      />
      <ConfirmDialog
        body={
          stylePresetPendingDelete
            ? 'Delete the custom layer styles preset "' + stylePresetPendingDelete.label + '"? This removes it from local storage.'
            : 'Delete this custom layer styles preset? This removes it from local storage.'
        }
        confirmLabel="Delete Preset"
        onConfirm={confirmDeleteStylePreset}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteStylePresetId(null);
          }
        }}
        open={deleteStylePresetId !== null}
        title="Delete Layer Styles Preset"
      />
    </>
  );
}

function effectRowDropPosition(event: React.DragEvent<HTMLElement>): EffectDropPosition {
  const rect = event.currentTarget.getBoundingClientRect();
  return event.clientY - rect.top < rect.height / 2 ? 'above' : 'below';
}

interface EffectRowProps {
  active: boolean;
  canMoveDown: boolean;
  canMoveUp: boolean;
  dragging: boolean;
  dropIndicator: EffectDropPosition | null;
  node: AdjustmentNode;
  onDelete: () => void;
  onDuplicate: () => void;
  onDragEnd: () => void;
  onDragOver: (event: React.DragEvent<HTMLElement>) => void;
  onDragStart: (event: React.DragEvent<HTMLElement>) => void;
  onDrop: (event: React.DragEvent<HTMLElement>) => void;
  onMoveDown: () => void;
  onMoveUp: () => void;
  onSelect: () => void;
  onToggle: () => void;
  soloing: boolean;
}

function EffectRow({ active, canMoveDown, canMoveUp, dragging, dropIndicator, node, onDelete, onDuplicate, onDragEnd, onDragOver, onDragStart, onDrop, onMoveDown, onMoveUp, onSelect, onToggle, soloing }: EffectRowProps) {
  const definition = getOpDefinition(node.type);
  const rowMeta = effectRowMetaText(node);
  const rowMetaWithSolo = rowMeta + (soloing ? ' · Solo preview' : '');
  const VisibilityIcon = node.enabled ? Eye : EyeOff;

  return (
    <div
      className={clsx(
        'relative grid min-h-[38px] grid-cols-[22px_1fr_28px_28px_28px_28px_28px] items-center gap-1 border-b border-border px-2 py-1.5 last:border-b-0',
        'transition-colors duration-150 ease-pro hover:bg-hover',
        active && 'bg-active shadow-[inset_2px_0_0_var(--accent)]',
        soloing && 'bg-accent-muted/35 ring-1 ring-inset ring-accent-muted',
        dragging && 'opacity-50',
      )}
      data-effect-soloing={soloing ? 'true' : 'false'}
      draggable
      onClick={onSelect}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDragStart={onDragStart}
      onDrop={onDrop}
    >
      {dropIndicator ? (
        <span
          className={clsx(
            'pointer-events-none absolute left-1 right-1 h-px bg-accent',
            dropIndicator === 'above' ? 'top-0' : 'bottom-0',
          )}
        />
      ) : null}
      <GripVertical aria-hidden="true" className="h-4 w-4 text-muted" />
      <button className="focus-ring min-w-0 rounded px-1 text-left" type="button">
        <span className="block truncate text-[12px] font-medium text-primary">{definition.label}</span>
        <span className={clsx('block truncate text-[10px]', soloing ? 'text-accent-hover' : 'text-muted')}>{rowMetaWithSolo}</span>
      </button>
      <Tooltip content={'Move ' + definition.label + ' up'} side="left">
        <IconButton
          disabled={!canMoveUp}
          label={'Move ' + definition.label + ' up'}
          onClick={(event) => {
            event.stopPropagation();
            onMoveUp();
          }}
          size="sm"
        >
          <ArrowUp aria-hidden="true" className="h-3.5 w-3.5" />
        </IconButton>
      </Tooltip>
      <Tooltip content={'Move ' + definition.label + ' down'} side="left">
        <IconButton
          disabled={!canMoveDown}
          label={'Move ' + definition.label + ' down'}
          onClick={(event) => {
            event.stopPropagation();
            onMoveDown();
          }}
          size="sm"
        >
          <ArrowDown aria-hidden="true" className="h-3.5 w-3.5" />
        </IconButton>
      </Tooltip>
      <Tooltip content={(node.enabled ? 'Disable ' : 'Enable ') + definition.label + ' effect'} side="left">
        <IconButton
          active={!node.enabled}
          label={(node.enabled ? 'Disable ' : 'Enable ') + definition.label + ' effect'}
          onClick={(event) => {
            event.stopPropagation();
            onToggle();
          }}
          size="sm"
        >
          <VisibilityIcon aria-hidden="true" className="h-3.5 w-3.5" />
        </IconButton>
      </Tooltip>
      <Tooltip content="Duplicate node" side="left">
        <IconButton
          label="Duplicate node"
          onClick={(event) => {
            event.stopPropagation();
            onDuplicate();
          }}
          size="sm"
        >
          <Copy aria-hidden="true" className="h-3.5 w-3.5" />
        </IconButton>
      </Tooltip>
      <Tooltip content="Delete node" side="left">
        <IconButton
          label="Delete node"
          onClick={(event) => {
            event.stopPropagation();
            onDelete();
          }}
          size="sm"
        >
          <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
        </IconButton>
      </Tooltip>
    </div>
  );
}

interface NodeEditorProps {
  beginEffectParamChange: (layerId: string, nodeId: string, kind?: 'param' | 'opacity') => void;
  commitEffectParamChange: (layerId: string, nodeId: string) => void;
  histogram: HistogramData | null;
  layerId: string;
  node: AdjustmentNode;
  previewEffectOpacity: (layerId: string, nodeId: string, value: number) => void;
  previewEffectParam: (layerId: string, nodeId: string, paramName: string, value: AdjustmentParamValue) => void;
  resetEffectParams: (layerId: string, nodeId: string) => void;
  setEffectOpacity: (layerId: string, nodeId: string, value: number) => void;
  setEffectParam: (layerId: string, nodeId: string, paramName: string, value: AdjustmentParamValue) => void;
}

function NodeEditor({
  beginEffectParamChange,
  commitEffectParamChange,
  histogram,
  layerId,
  node,
  previewEffectOpacity,
  previewEffectParam,
  resetEffectParams,
  setEffectOpacity,
  setEffectParam,
}: NodeEditorProps) {
  const definition = getOpDefinition(node.type);
  const begin = () => beginEffectParamChange(layerId, node.id, 'param');
  const beginOpacity = () => beginEffectParamChange(layerId, node.id, 'opacity');
  const commit = () => commitEffectParamChange(layerId, node.id);
  const preview = (paramName: string, value: AdjustmentParamValue) => previewEffectParam(layerId, node.id, paramName, value);
  const setParam = (paramName: string, value: AdjustmentParamValue) => setEffectParam(layerId, node.id, paramName, value);
  const opacityPercent = effectOpacityPercent(node);

  return (
    <div className="min-h-0 rounded border border-border bg-input">
      <div className="flex items-center justify-between gap-2 border-b border-border bg-panel-raised px-3 py-2">
        <div className="min-w-0">
          <div className="truncate text-[12px] font-medium text-primary">{definition.label}</div>
          <div className="text-[10px] uppercase tracking-normal text-muted">{definition.category}</div>
        </div>
        <TooltipIconButton
          label={'Reset ' + definition.label + ' to defaults'}
          onClick={() => resetEffectParams(layerId, node.id)}
          side="left"
          size="sm"
          tooltip="Reset to defaults"
        >
          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
      </div>
      <div className="border-b border-border px-3 py-2">
        <div className="flex items-center justify-between text-[11px] text-muted">
          <span>Adjustment/filter opacity</span>
          <span className="numeric text-secondary">{opacityPercent}%</span>
        </div>
        <div
          className="mt-1 grid grid-cols-[1fr_56px] items-center gap-2"
          onPointerDown={beginOpacity}
        >
          <Slider
            label="Adjustment or filter opacity"
            max={1}
            min={0}
            onChange={(value) => previewEffectOpacity(layerId, node.id, value)}
            onCommit={commit}
            step={0.01}
            value={node.opacity ?? 1}
          />
          <DraftNumberInput
            aria-label="Adjustment or filter opacity percent"
            label=""
            max={100}
            min={0}
            onCommit={(value) => setEffectOpacity(layerId, node.id, clamp(value, 0, 100) / 100)}
            step={1}
            value={opacityPercent}
          />
        </div>
      </div>
      <div className="space-y-3 p-3">
        {definition.params.length === 0 ? (
          <div className="rounded border border-border bg-canvas px-3 py-4 text-center text-[12px] text-muted">
            This node has no editable parameters.
          </div>
        ) : (
          definition.params.map((spec) => (
            <ParamControl
              begin={begin}
              commit={commit}
              histogram={histogram}
              key={spec.name}
              node={node}
              preview={preview}
              setParam={setParam}
              spec={spec}
            />
          ))
        )}
      </div>
    </div>
  );
}

interface ParamControlProps {
  begin: () => void;
  commit: () => void;
  histogram: HistogramData | null;
  node: AdjustmentNode;
  preview: (paramName: string, value: AdjustmentParamValue) => void;
  setParam: (paramName: string, value: AdjustmentParamValue) => void;
  spec: ParamSpec;
}

function ParamControl({ begin, commit, histogram, node, preview, setParam, spec }: ParamControlProps) {
  const value = node.params[spec.name];

  if (spec.kind === 'choice') {
    return (
      <div className="grid grid-cols-[78px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">{spec.label}</span>
        <Select label={spec.label} onChange={(next) => setParam(spec.name, next)} options={spec.options} value={typeof value === 'string' ? value : String(spec.defaultValue)} />
      </div>
    );
  }

  if (spec.kind === 'checkbox') {
    return (
      <label className="flex h-8 items-center justify-between rounded border border-border bg-canvas px-2 text-[12px] text-secondary">
        <span>{spec.label}</span>
        <input
          checked={typeof value === 'boolean' ? value : Boolean(spec.defaultValue)}
          className="h-4 w-4 accent-[var(--accent)]"
          onChange={(event) => setParam(spec.name, event.currentTarget.checked)}
          type="checkbox"
        />
      </label>
    );
  }

  if (spec.kind === 'color') {
    const hex = typeof value === 'string' ? value : String(spec.defaultValue);
    return (
      <div className="grid grid-cols-[78px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">{spec.label}</span>
        <label className="flex h-8 cursor-pointer items-center gap-2 rounded border border-border bg-canvas px-2">
          <input
            aria-label={spec.label}
            className="h-5 w-7 cursor-pointer rounded border border-border bg-transparent p-0"
            onChange={(event) => setParam(spec.name, event.currentTarget.value)}
            type="color"
            value={hex}
          />
          <span className="font-mono text-[11px] uppercase text-secondary">{hex}</span>
        </label>
      </div>
    );
  }

  if (spec.kind === 'levels') {
    return <LevelsWidget begin={begin} commit={commit} histogram={histogram} levels={isLevelsMap(value) ? value : defaultLevelsMap()} onPreview={(levels) => preview(spec.name, levels)} onSet={(levels) => setParam(spec.name, levels)} />;
  }

  if (spec.kind === 'curve') {
    return <CurvesWidget begin={begin} commit={commit} curves={isCurveMap(value) ? value : defaultCurveMap()} histogram={histogram} onPreview={(curves) => preview(spec.name, curves)} onSet={(curves) => setParam(spec.name, curves)} />;
  }

  if (Array.isArray(value)) {
    return <ArraySliderControl begin={begin} commit={commit} spec={spec} value={value} onPreview={(next) => preview(spec.name, next)} onSet={(next) => setParam(spec.name, next)} />;
  }

  return (
    <ScalarSliderControl
      begin={begin}
      commit={commit}
      spec={spec}
      value={typeof value === 'number' ? value : typeof spec.defaultValue === 'number' ? spec.defaultValue : 0}
      onPreview={(next) => preview(spec.name, next)}
      onSet={(next) => setParam(spec.name, next)}
    />
  );
}

interface ScalarSliderControlProps {
  begin: () => void;
  commit: () => void;
  spec: Extract<ParamSpec, { kind: 'slider' | 'angle' }>;
  value: number;
  onPreview: (value: number) => void;
  onSet: (value: number) => void;
}

function ScalarSliderControl({ begin, commit, spec, value, onPreview, onSet }: ScalarSliderControlProps) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-muted">
        <span>{spec.label}</span>
        <ScrubValue
          begin={begin}
          className="-mr-1"
          commit={commit}
          defaultValue={typeof spec.defaultValue === 'number' ? spec.defaultValue : undefined}
          format={formatNumber}
          label={spec.label}
          max={spec.max}
          min={spec.min}
          preview={onPreview}
          step={spec.step}
          suffix={spec.suffix ?? ''}
          value={value}
        />
      </div>
      <div className="grid grid-cols-[1fr_68px] items-center gap-2" onPointerDown={begin}>
        <Slider label={spec.label} max={spec.max} min={spec.min} onChange={onPreview} onCommit={commit} step={spec.step} value={value} />
        <NumberInput
          label=""
          max={spec.max}
          min={spec.min}
          onChange={(event) => onSet(clamp(Number(event.currentTarget.value), spec.min, spec.max))}
          step={spec.step}
          value={Number(value.toFixed(3))}
        />
      </div>
    </div>
  );
}

interface ArraySliderControlProps {
  begin: () => void;
  commit: () => void;
  spec: Extract<ParamSpec, { kind: 'slider' | 'angle' }>;
  value: number[];
  onPreview: (value: number[]) => void;
  onSet: (value: number[]) => void;
}

function ArraySliderControl({ begin, commit, spec, value, onPreview, onSet }: ArraySliderControlProps) {
  const labels = value.length === 9 ? SELECTIVE_COLOR_RANGES : value.length === 7 ? HUE_RANGE_LABELS : BALANCE_RANGES;

  return (
    <div className="space-y-2 rounded border border-border bg-canvas p-2">
      <div className="text-[11px] font-medium text-secondary">{spec.label}</div>
      {value.map((entry, index) => {
        const label = labels[index] ?? 'Value ' + (index + 1).toString();
        const update = (next: number, live: boolean) => {
          const copy = [...value];
          copy[index] = clamp(next, spec.min, spec.max);

          if (live) {
            onPreview(copy);
          } else {
            onSet(copy);
          }
        };

        const entryDefault = Array.isArray(spec.defaultValue) && typeof spec.defaultValue[index] === 'number'
          ? (spec.defaultValue[index] as number)
          : undefined;

        return (
          <div className="space-y-1" key={label}>
            <div className="flex justify-between text-[10px] text-muted">
              <span>{label}</span>
              <ScrubValue
                begin={begin}
                commit={commit}
                defaultValue={entryDefault}
                format={formatNumber}
                label={label}
                max={spec.max}
                min={spec.min}
                preview={(next) => update(next, true)}
                step={spec.step}
                value={entry}
              />
            </div>
            <div className="grid grid-cols-[1fr_62px] items-center gap-2" onPointerDown={begin}>
              <Slider label={spec.label + ' ' + label} max={spec.max} min={spec.min} onChange={(next) => update(next, true)} onCommit={commit} step={spec.step} value={entry} />
              <input
                className="focus-ring numeric h-7 rounded border border-border bg-input px-1.5 text-right text-[11px] text-primary"
                max={spec.max}
                min={spec.min}
                onChange={(event) => update(Number(event.currentTarget.value), false)}
                step={spec.step}
                type="number"
                value={Number(entry.toFixed(3))}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

interface LevelsWidgetProps {
  begin: () => void;
  commit: () => void;
  histogram: HistogramData | null;
  levels: LevelsMap;
  onPreview: (levels: LevelsMap) => void;
  onSet: (levels: LevelsMap) => void;
}

function LevelsWidget({ begin, commit, histogram, levels, onPreview, onSet }: LevelsWidgetProps) {
  const [channel, setChannel] = useState<LevelsChannel>('value');
  const current = levels[channel];

  const update = (field: keyof typeof current, next: number | boolean, live: boolean) => {
    const nextLevels: LevelsMap = {
      ...levels,
      [channel]: {
        ...current,
        [field]: next,
      },
    };

    if (live) {
      onPreview(nextLevels);
    } else {
      onSet(nextLevels);
    }
  };

  return (
    <div className="space-y-3 rounded border border-border bg-canvas p-2">
      <div className="grid grid-cols-[72px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Channel</span>
        <Select
          label="Levels channel"
          onChange={(next) => setChannel(next as LevelsChannel)}
          options={TONE_CHANNELS.map((entry) => ({ value: entry, label: CHANNEL_LABELS[entry] }))}
          value={channel}
        />
      </div>
      <HistogramGraph channel={channel} histogram={histogram} />
      <div className="space-y-2" onPointerDown={begin}>
        <DualSlider label="Input" max={1} min={0} step={0.001} values={[current.lowInput, current.highInput]} onChange={(low, high) => onPreview({ ...levels, [channel]: { ...current, lowInput: low, highInput: high } })} onCommit={commit} />
        <ScalarSliderControl begin={begin} commit={commit} spec={{ name: 'gamma', label: 'Gamma', kind: 'slider', min: 0.1, max: 10, step: 0.01, defaultValue: 1 }} value={current.gamma} onPreview={(next) => update('gamma', next, true)} onSet={(next) => update('gamma', next, false)} />
        <DualSlider label="Output" max={1} min={0} step={0.001} values={[current.lowOutput, current.highOutput]} onChange={(low, high) => onPreview({ ...levels, [channel]: { ...current, lowOutput: low, highOutput: high } })} onCommit={commit} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex items-center gap-2 text-[11px] text-secondary">
          <input checked={current.clampInput} className="h-4 w-4 accent-[var(--accent)]" onChange={(event) => update('clampInput', event.currentTarget.checked, false)} type="checkbox" />
          Clamp input
        </label>
        <label className="flex items-center gap-2 text-[11px] text-secondary">
          <input checked={current.clampOutput} className="h-4 w-4 accent-[var(--accent)]" onChange={(event) => update('clampOutput', event.currentTarget.checked, false)} type="checkbox" />
          Clamp output
        </label>
      </div>
    </div>
  );
}

interface CurvesWidgetProps {
  begin: () => void;
  commit: () => void;
  curves: CurveMap;
  histogram: HistogramData | null;
  onPreview: (curves: CurveMap) => void;
  onSet: (curves: CurveMap) => void;
}

function CurvesWidget({ begin, commit, curves, histogram, onPreview, onSet }: CurvesWidgetProps) {
  const [channel, setChannel] = useState<CurveChannel>('value');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const points = normalizedPoints(curves[channel]);
  const path = curvePath(points);

  const updatePoints = (nextPoints: CurveControlPoint[], live: boolean) => {
    const nextCurves: CurveMap = {
      ...curves,
      [channel]: normalizedPoints(nextPoints),
    };

    if (live) {
      onPreview(nextCurves);
    } else {
      onSet(nextCurves);
    }
  };

  const eventPoint = (event: MouseEvent<SVGSVGElement> | PointerEvent<SVGSVGElement | SVGCircleElement>): CurveControlPoint => {
    const rect = svgRef.current?.getBoundingClientRect();

    if (!rect) {
      return { x: 0, y: 0 };
    }

    return {
      x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
      y: clamp(1 - (event.clientY - rect.top) / rect.height, 0, 1),
    };
  };

  return (
    <div className="space-y-3 rounded border border-border bg-canvas p-2">
      <div className="grid grid-cols-[72px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Channel</span>
        <Select
          label="Curve channel"
          onChange={(next) => setChannel(next as CurveChannel)}
          options={COLOR_CURVE_CHANNELS.map((entry) => ({ value: entry, label: CHANNEL_LABELS[entry] }))}
          value={channel}
        />
      </div>
      <svg
        className="h-[178px] w-full rounded border border-border bg-input"
        onDoubleClick={(event) => {
          const point = eventPoint(event);
          updatePoints([...points, point], false);
        }}
        onPointerMove={(event) => {
          if (dragIndex === null) {
            return;
          }

          const point = eventPoint(event);
          const next = points.map((entry, index) => (index === dragIndex ? point : entry));
          updatePoints(next, true);
        }}
        onPointerUp={() => {
          if (dragIndex !== null) {
            setDragIndex(null);
            commit();
          }
        }}
        ref={svgRef}
        role="img"
        viewBox="0 0 256 178"
      >
        <HistogramSvg channel={channel} histogram={histogram} height={178} />
        <path d="M0 178 L256 0" stroke="rgba(255,255,255,0.12)" strokeDasharray="4 4" />
        <path d={path} fill="none" stroke="var(--accent-hover)" strokeLinecap="round" strokeWidth="2.2" />
        {points.map((point, index) => (
          <circle
            className="cursor-grab fill-[var(--bg-panel-raised)] stroke-[var(--accent-hover)] active:cursor-grabbing"
            cx={point.x * 256}
            cy={(1 - point.y) * 178}
            key={index.toString() + '-' + point.x.toFixed(3)}
            onPointerDown={(event) => {
              begin();
              setDragIndex(index);
              event.currentTarget.setPointerCapture(event.pointerId);
              event.stopPropagation();
            }}
            r="5"
            strokeWidth="2"
          />
        ))}
      </svg>
      <div className="grid grid-cols-2 gap-2">
        <button
          className="focus-ring h-7 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={() => updatePoints(identityPoints(), false)}
          type="button"
        >
          Reset channel
        </button>
        <div className="numeric flex h-7 items-center justify-end rounded border border-border bg-input px-2 text-[11px] text-muted">
          {points.length} points
        </div>
      </div>
    </div>
  );
}

interface DualSliderProps {
  label: string;
  max: number;
  min: number;
  step: number;
  values: readonly [number, number];
  onChange: (low: number, high: number) => void;
  onCommit: () => void;
}

function DualSlider({ label, max, min, onChange, onCommit, step, values }: DualSliderProps) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[11px] text-muted">
        <span>{label}</span>
        <span className="numeric text-secondary">{formatNumber(values[0])} / {formatNumber(values[1])}</span>
      </div>
      <div className="space-y-1">
        <Slider label={label + ' black'} max={max} min={min} onChange={(next) => onChange(Math.min(next, values[1]), values[1])} onCommit={onCommit} step={step} value={values[0]} />
        <Slider label={label + ' white'} max={max} min={min} onChange={(next) => onChange(values[0], Math.max(next, values[0]))} onCommit={onCommit} step={step} value={values[1]} />
      </div>
    </div>
  );
}

const HISTOGRAM_CHANNEL_ITEMS = [
  { value: 'value', label: 'RGB' },
  { value: 'red', label: 'R' },
  { value: 'green', label: 'G' },
  { value: 'blue', label: 'B' },
];

const HISTOGRAM_SOLO_COLORS: Record<string, { fill: string; stroke: string }> = {
  red: { fill: 'rgba(239,68,68,0.24)', stroke: 'rgba(248,113,113,0.95)' },
  green: { fill: 'rgba(34,197,94,0.22)', stroke: 'rgba(74,222,128,0.95)' },
  blue: { fill: 'rgba(59,130,246,0.26)', stroke: 'rgba(96,165,250,0.98)' },
};

function HistogramStrip({ histogram }: { histogram: HistogramData | null }) {
  const [channel, setChannel] = useState<CurveChannel | LevelsChannel>('value');
  const [logScale, setLogScale] = useState(false);

  return (
    <div className="p-2">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <ToggleGroup
          items={HISTOGRAM_CHANNEL_ITEMS}
          label="Histogram channel"
          onValueChange={(value) => setChannel(value as CurveChannel | LevelsChannel)}
          value={channel}
        />
        <ToggleGroup
          items={[
            { value: 'lin', label: 'Lin', tooltip: 'Linear scale' },
            { value: 'log', label: 'Log', tooltip: 'Log scale — reveals detail hidden under tall spikes' },
          ]}
          label="Histogram scale"
          onValueChange={(value) => setLogScale(value === 'log')}
          value={logScale ? 'log' : 'lin'}
        />
      </div>
      <div className="mb-1 flex justify-between text-[11px] text-muted">
        <span>Histogram</span>
        <span className="numeric">{histogram ? histogram.sampleCount.toLocaleString() + ' samples' : 'No sample'}</span>
      </div>
      <HistogramGraph channel={channel} histogram={histogram} logScale={logScale} solo={channel !== 'value'} />
    </div>
  );
}

function HistogramGraph({
  channel,
  histogram,
  logScale = false,
  solo = false,
}: {
  channel: CurveChannel | LevelsChannel;
  histogram: HistogramData | null;
  logScale?: boolean;
  solo?: boolean;
}) {
  return (
    <svg className="h-14 w-full rounded border border-border bg-input" preserveAspectRatio="none" viewBox="0 0 256 56">
      <HistogramSvg channel={channel} height={56} histogram={histogram} logScale={logScale} solo={solo} />
    </svg>
  );
}

function HistogramSvg({
  channel,
  height,
  histogram,
  logScale = false,
  solo = false,
}: {
  channel: CurveChannel | LevelsChannel;
  height: number;
  histogram: HistogramData | null;
  logScale?: boolean;
  solo?: boolean;
}) {
  if (!histogram || histogram.max <= 0) {
    return (
      <>
        <rect fill="rgba(255,255,255,0.025)" height={height} width="256" />
        <path d={'M0 ' + height.toString() + ' L256 ' + height.toString()} stroke="rgba(255,255,255,0.08)" />
      </>
    );
  }

  // Solo mode isolates one channel in its own colour; otherwise show the RGB
  // overlay with the selected channel's line on top (the curve/levels editors).
  if (solo && channel !== 'value') {
    const values = channelHistogram(histogram, channel);
    const color = HISTOGRAM_SOLO_COLORS[channel] ?? { fill: 'rgba(236,236,240,0.16)', stroke: 'rgba(236,236,240,0.85)' };

    return (
      <>
        <path d={histogramArea(values, histogram.max, height, logScale)} fill={color.fill} />
        <path d={histogramLine(values, histogram.max, height, logScale)} fill="none" stroke={color.stroke} strokeWidth="1.4" />
      </>
    );
  }

  const main = channelHistogram(histogram, channel);

  return (
    <>
      <path d={histogramArea(histogram.red, histogram.max, height, logScale)} fill="rgba(239,68,68,0.18)" />
      <path d={histogramArea(histogram.green, histogram.max, height, logScale)} fill="rgba(34,197,94,0.14)" />
      <path d={histogramArea(histogram.blue, histogram.max, height, logScale)} fill="rgba(59,130,246,0.18)" />
      <path d={histogramLine(main, histogram.max, height, logScale)} fill="none" stroke="rgba(236,236,240,0.72)" strokeWidth="1.4" />
    </>
  );
}

function channelHistogram(histogram: HistogramData, channel: CurveChannel | LevelsChannel): Uint32Array {
  if (channel === 'red') return histogram.red;
  if (channel === 'green') return histogram.green;
  if (channel === 'blue') return histogram.blue;
  return histogram.luminance;
}

function histogramNorm(value: number, max: number, log: boolean): number {
  if (max <= 0) {
    return 0;
  }

  return log ? Math.log1p(value) / Math.log1p(max) : value / max;
}

function histogramArea(values: Uint32Array, max: number, height: number, log = false): string {
  const parts = ['M0 ' + height.toString()];

  for (let index = 0; index < values.length; index += 1) {
    const x = (index / (values.length - 1)) * 256;
    const y = height - histogramNorm(values[index] ?? 0, max, log) * height;
    parts.push('L' + x.toFixed(2) + ' ' + y.toFixed(2));
  }

  parts.push('L256 ' + height.toString() + ' Z');
  return parts.join(' ');
}

function histogramLine(values: Uint32Array, max: number, height: number, log = false): string {
  const parts: string[] = [];

  for (let index = 0; index < values.length; index += 1) {
    const x = (index / (values.length - 1)) * 256;
    const y = height - histogramNorm(values[index] ?? 0, max, log) * height;
    parts.push((index === 0 ? 'M' : 'L') + x.toFixed(2) + ' ' + y.toFixed(2));
  }

  return parts.join(' ');
}

function curvePath(points: CurveControlPoint[]): string {
  const samples = 96;
  const parts: string[] = [];

  for (let index = 0; index < samples; index += 1) {
    const x = index / (samples - 1);
    const y = evaluateCurve(points, x);
    const command = index === 0 ? 'M' : 'L';
    parts.push(command + (x * 256).toFixed(2) + ' ' + ((1 - y) * 178).toFixed(2));
  }

  return parts.join(' ');
}

function evaluateCurve(points: CurveControlPoint[], x: number): number {
  const sorted = normalizedPoints(points);
  let segment = 0;

  while (segment < sorted.length - 2 && x > sorted[segment + 1]!.x) {
    segment += 1;
  }

  const p0 = sorted[segment]!;
  const p3 = sorted[Math.min(segment + 1, sorted.length - 1)]!;
  const dx = Math.max(p3.x - p0.x, 1e-6);
  const t = clamp((x - p0.x) / dx, 0, 1);
  const prev = sorted[Math.max(0, segment - 1)]!;
  const next = sorted[Math.min(sorted.length - 1, segment + 2)]!;
  const slope0 = slope(prev, p3);
  const slope3 = slope(p0, next);
  const x1 = p0.x + dx / 3;
  const x2 = p0.x + (2 * dx) / 3;
  const y1 = p0.y + slope0 * (x1 - p0.x);
  const y2 = p3.y - slope3 * (p3.x - x2);
  const omt = 1 - t;
  return clamp(p0.y * omt * omt * omt + 3 * y1 * omt * omt * t + 3 * y2 * omt * t * t + p3.y * t * t * t, 0, 1);
}

function normalizedPoints(points: CurveControlPoint[]): CurveControlPoint[] {
  const sorted = points
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
    .map((point) => ({ x: clamp(point.x, 0, 1), y: clamp(point.y, 0, 1) }))
    .sort((a, b) => a.x - b.x);

  if (sorted.length === 0) {
    return identityPoints();
  }

  if (sorted[0]!.x > 0) {
    sorted.unshift({ x: 0, y: sorted[0]!.y });
  }

  if (sorted[sorted.length - 1]!.x < 1) {
    sorted.push({ x: 1, y: sorted[sorted.length - 1]!.y });
  }

  return sorted;
}

function identityPoints(): CurveControlPoint[] {
  return [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ];
}

function slope(a: CurveControlPoint, b: CurveControlPoint): number {
  return (b.y - a.y) / Math.max(b.x - a.x, 1e-6);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

function formatNumber(value: number): string {
  if (Math.abs(value) >= 10) {
    return value.toFixed(1);
  }

  return value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}
