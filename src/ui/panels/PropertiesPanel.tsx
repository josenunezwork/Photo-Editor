import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { clsx } from 'clsx';
import { AlignCenter, AlignLeft, AlignRight, Bold, Copy, Eye, EyeOff, FileImage, GripVertical, Italic, Layers, Plus, Search, SlidersHorizontal, Sparkles, Trash2, X } from 'lucide-react';

import {
  CHANNEL_LABELS,
  COLOR_CURVE_CHANNELS,
  HUE_RANGE_LABELS,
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
import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import { OP_PRESETS } from '@/engine/ops/presets';
import { effectOpacityPercent, effectRowMetaText, emptyEffectQuickStartOptions } from '@/lib/effectMeta';
import {
  LAYER_STYLE_LABELS,
  adjacentLayerStyleOption,
  emptyLayerStyleQuickStartOptions,
  filterLayerStyleOptions,
  firstLayerStyleOption,
  layerStyleAddOptions,
  layerStyleMetaText,
  layerStyleSearchEmptyState,
} from '@/lib/layerStyleMeta';
import { adjacentOp, countOps, filterOpCategories, firstOp, flattenOps, opDescription, opSearchEmptyState } from '@/lib/opSearch';
import { propertiesPanelEmptyState, type PropertiesPanelEmptyAction } from '@/lib/propertiesPanelState';
import { TEXT_FONT_OPTIONS } from '@/lib/textOptions';
import { textAlignToggleItems, textStyleToggleMeta } from '@/lib/toolStatus';
import type { HistogramData } from '@/model/Histogram';
import type { Layer, LayerStyleType } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ConfirmDialog, Dialog, IconButton, NumberInput, Select, Slider, ToggleGroup, Tooltip } from '@/ui/primitives';
import { DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

const TONE_CHANNELS: LevelsChannel[] = ['value', 'red', 'green', 'blue'];
const BALANCE_RANGES = ['Shadows', 'Midtones', 'Highlights'];
const EMPTY_EFFECT_QUICK_STARTS = emptyEffectQuickStartOptions();
const EMPTY_LAYER_STYLE_QUICK_STARTS = emptyLayerStyleQuickStartOptions();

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

export function PropertiesPanel() {
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const activeLayerId = useEditorStore((state) => state.activeLayerId);
  const selectedEffectId = useEditorStore((state) => state.selectedEffectId);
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
  const setEffectOpacity = useEditorStore((state) => state.setEffectOpacity);
  const previewEffectOpacity = useEditorStore((state) => state.previewEffectOpacity);
  const beginEffectParamChange = useEditorStore((state) => state.beginEffectParamChange);
  const previewEffectParam = useEditorStore((state) => state.previewEffectParam);
  const commitEffectParamChange = useEditorStore((state) => state.commitEffectParamChange);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [histogram, setHistogram] = useState<HistogramData | null>(null);
  const activeLayer = document?.layers.find((layer) => layer.id === activeLayerId) ?? null;
  const selectedNode = activeLayer?.effects.find((effect) => effect.id === selectedEffectId) ?? activeLayer?.effects[0] ?? null;
  const categories = useMemo(opDefinitionsByCategory, []);
  const [addPopoverOpen, setAddPopoverOpen] = useState(false);
  const [opSearch, setOpSearch] = useState('');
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
  const emptyState = !activeLayer ? propertiesPanelEmptyState(Boolean(document)) : null;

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
    if (!activeLayer || !bridge) {
      setHistogram(null);
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      setHistogram(bridge.captureHistogram(activeLayer));
    });

    return () => window.cancelAnimationFrame(frame);
  }, [activeLayer, bridge, document?.revision]);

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

  const canAddToLayer = activeLayer.type === 'raster' || activeLayer.type === 'adjustment';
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
  const allEffectsEnabled = effectCount > 0 && enabledEffectCount === effectCount;
  const noEffectsEnabled = effectCount > 0 && enabledEffectCount === 0;
  const nextEffectStackEnabled = !allEffectsEnabled;
  const effectStackToggleLabel = allEffectsEnabled
    ? 'Bypass effect stack'
    : noEffectsEnabled
      ? 'Enable effect stack'
      : 'Enable disabled nodes';
  const EffectStackIcon = allEffectsEnabled ? EyeOff : Eye;

  return (
    <div className="flex min-h-[520px] flex-col gap-3 p-3">
      <div className="rounded border border-border bg-input">
        <div className="flex items-center justify-between border-b border-border bg-panel-raised px-3 py-2">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-primary">{activeLayer.name}</div>
            <div className="text-[10px] uppercase tracking-normal text-muted">{layerKindLabel}</div>
          </div>
          <div className="flex items-center gap-1">
            <Tooltip content={effectStackToggleLabel} side="bottom">
              <IconButton
                active={effectCount > 0 && !allEffectsEnabled}
                disabled={effectCount === 0}
                label={effectStackToggleLabel}
                onClick={() => setEffectStackEnabled(activeLayer.id, nextEffectStackEnabled)}
                size="sm"
              >
                <EffectStackIcon aria-hidden="true" className="h-3.5 w-3.5" />
              </IconButton>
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
                  <div className="max-h-[420px] space-y-3 overflow-y-auto pr-1">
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
        <div className="flex items-start gap-2 border-b border-border bg-panel px-3 py-1.5">
          <span className="shrink-0 pt-1 text-[10px] uppercase tracking-normal text-muted">Presets</span>
          <div className="flex flex-1 flex-wrap gap-1">
            {OP_PRESETS.map((preset) => (
              <button
                className="focus-ring h-6 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                disabled={!canAddToLayer}
                key={preset.id}
                onClick={() => applyPreset(preset.id)}
                type="button"
              >
                {preset.label}
              </button>
            ))}
            {customPresets.map((preset) => (
              <span
                className="inline-flex h-6 items-center rounded border border-accent-muted bg-input text-[11px] text-secondary"
                key={preset.id}
              >
                <button
                  className="focus-ring h-full rounded-l pl-2 pr-1 text-accent transition-colors duration-150 ease-pro hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                  disabled={!canAddToLayer}
                  onClick={() => applyPreset(preset.id)}
                  type="button"
                >
                  {preset.label}
                </button>
                <button
                  aria-label={'Delete ' + preset.label}
                  className="focus-ring grid h-full w-5 place-items-center rounded-r text-muted transition-colors duration-150 ease-pro hover:text-danger"
                  onClick={() => setDeletePresetId(preset.id)}
                  type="button"
                >
                  ×
                </button>
              </span>
            ))}
            <Tooltip content="Save this layer's effect stack as a reusable preset" side="bottom">
              <button
                className="focus-ring h-6 rounded border border-dashed border-border px-2 text-[11px] text-muted transition-colors duration-150 ease-pro hover:border-accent hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                disabled={activeLayer.effects.length === 0}
                onClick={openSaveLookDialog}
                type="button"
              >
                + Save look
              </button>
            </Tooltip>
          </div>
        </div>
        {activeLayer.effects.length === 0 ? (
          <div className="px-3 py-5 text-center">
            <SlidersHorizontal aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
            <div className="text-[12px] font-medium text-secondary">No live adjustments yet</div>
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
          <div className="max-h-[210px] overflow-y-auto">
            {activeLayer.effects.map((node) => (
              <EffectRow
                active={selectedNode?.id === node.id}
                dragging={draggingNodeId === node.id}
                key={node.id}
                node={node}
                onDelete={() => deleteEffect(activeLayer.id, node.id)}
                onDuplicate={() => duplicateEffect(activeLayer.id, node.id)}
                onDragEnd={() => setDraggingNodeId(null)}
                onDragOver={(event) => event.preventDefault()}
                onDragStart={(event) => {
                  setDraggingNodeId(node.id);
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', node.id);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const sourceNodeId = event.dataTransfer.getData('text/plain') || draggingNodeId;

                  if (sourceNodeId) {
                    reorderEffect(activeLayer.id, sourceNodeId, node.id);
                  }

                  setDraggingNodeId(null);
                }}
                onSelect={() => selectEffect(node.id)}
                onToggle={() => toggleEffect(activeLayer.id, node.id)}
              />
            ))}
          </div>
        )}
      </div>

      {activeLayer.text ? <TextEditorSection layer={activeLayer} /> : null}

      <HistogramStrip histogram={histogram} />

      {selectedNode ? (
        <NodeEditor
          beginEffectParamChange={beginEffectParamChange}
          commitEffectParamChange={commitEffectParamChange}
          histogram={histogram}
          layerId={activeLayer.id}
          node={selectedNode}
          previewEffectOpacity={previewEffectOpacity}
          previewEffectParam={previewEffectParam}
          setEffectOpacity={setEffectOpacity}
          setEffectParam={setEffectParam}
        />
      ) : activeLayer.text ? null : (
        <div className="rounded border border-dashed border-border bg-input px-3 py-5 text-center text-[12px] text-muted">
          Select or add an adjustment node
        </div>
      )}

      {activeLayer.type === 'raster' ? <LayerStylesSection layer={activeLayer} /> : null}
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
    <Dialog open={open} onOpenChange={onOpenChange} title="Save Layer Effects Preset">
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

function TextEditorSection({ layer }: { layer: Layer }) {
  const setTextContent = useEditorStore((state) => state.setTextContent);
  const text = layer.text;

  if (!text) {
    return null;
  }

  const update = (partial: Partial<NonNullable<Layer['text']>>) => setTextContent(layer.id, partial);
  const maxTextX = Math.max(0, layer.size.w - 1);
  const maxTextY = Math.max(0, layer.size.h - 1);
  const boldMeta = textStyleToggleMeta('bold', text.bold);
  const italicMeta = textStyleToggleMeta('italic', text.italic);

  return (
    <div className="space-y-2 rounded border border-border bg-input p-3">
      <div className="flex items-center justify-between">
        <span className="text-[10px] uppercase tracking-normal text-muted">Text</span>
        <span className="numeric text-[10px] text-muted">
          {Math.round(text.x)}, {Math.round(text.y)}
        </span>
      </div>
      <textarea
        className="focus-ring h-16 w-full resize-none rounded border border-border bg-input px-2 py-1.5 text-[12px] text-primary"
        onChange={(event) => update({ content: event.currentTarget.value })}
        spellCheck={false}
        value={text.content}
      />
      <div className="grid grid-cols-[64px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Font</span>
        <Select label="Font" onChange={(value) => update({ fontFamily: value })} options={TEXT_FONT_OPTIONS} value={text.fontFamily} />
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
    </div>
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

function LayerStylesSection({ layer }: { layer: Layer }) {
  const addLayerStyle = useEditorStore((state) => state.addLayerStyle);
  const applyLayerStylePreset = useEditorStore((state) => state.applyLayerStylePreset);
  const toggleLayerStyle = useEditorStore((state) => state.toggleLayerStyle);
  const duplicateLayerStyle = useEditorStore((state) => state.duplicateLayerStyle);
  const setLayerStylesEnabled = useEditorStore((state) => state.setLayerStylesEnabled);
  const reorderLayerStyle = useEditorStore((state) => state.reorderLayerStyle);
  const setLayerStyleParam = useEditorStore((state) => state.setLayerStyleParam);
  const deleteLayerStyle = useEditorStore((state) => state.deleteLayerStyle);
  const customLayerStylePresets = useEditorStore((state) => state.customLayerStylePresets);
  const saveCurrentLayerStylesAsPreset = useEditorStore((state) => state.saveCurrentLayerStylesAsPreset);
  const deleteCustomLayerStylePreset = useEditorStore((state) => state.deleteCustomLayerStylePreset);
  const [draggingStyleId, setDraggingStyleId] = useState<string | null>(null);
  const [saveStyleDialogOpen, setSaveStyleDialogOpen] = useState(false);
  const [saveStyleName, setSaveStyleName] = useState('Layer FX');
  const [deleteStylePresetId, setDeleteStylePresetId] = useState<string | null>(null);
  const [styleAddPopoverOpen, setStyleAddPopoverOpen] = useState(false);
  const [styleSearch, setStyleSearch] = useState('');
  const [activeStyleType, setActiveStyleType] = useState<LayerStyleType | null>(null);
  const styleSearchInputRef = useRef<HTMLInputElement | null>(null);
  const activeStyleButtonRef = useRef<HTMLButtonElement | null>(null);
  const styles = layer.styles ?? [];
  const styleCount = styles.length;
  const enabledStyleCount = styles.filter((style) => style.enabled).length;
  const allStylesEnabled = styleCount > 0 && enabledStyleCount === styleCount;
  const noStylesEnabled = styleCount > 0 && enabledStyleCount === 0;
  const nextLayerStylesEnabled = !allStylesEnabled;
  const layerStylesToggleLabel = allStylesEnabled
    ? 'Bypass layer effects'
    : noStylesEnabled
      ? 'Enable layer effects'
      : 'Enable disabled layer effects';
  const LayerStylesToggleIcon = allStylesEnabled ? EyeOff : Eye;
  const styleOptions = useMemo(layerStyleAddOptions, []);
  const filteredStyleOptions = useMemo(() => filterLayerStyleOptions(styleOptions, styleSearch), [styleOptions, styleSearch]);
  const firstVisibleStyle = firstLayerStyleOption(filteredStyleOptions);
  const activeVisibleStyle = filteredStyleOptions.find((option) => option.type === activeStyleType) ?? firstVisibleStyle;
  const styleSearchActive = styleSearch.trim().length > 0;
  const styleEmptyState = filteredStyleOptions.length === 0 ? layerStyleSearchEmptyState(styleSearch) : null;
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
      <div className="space-y-2 border-t border-border pt-2">
      <div className="flex items-center justify-between">
        <span className="text-[10px] uppercase tracking-normal text-muted">Layer Effects</span>
        <div className="flex items-center gap-1">
          <Tooltip content={layerStylesToggleLabel} side="bottom">
            <IconButton
              active={styleCount > 0 && !allStylesEnabled}
              className="h-6 w-6"
              disabled={styleCount === 0}
              label={layerStylesToggleLabel}
              onClick={() => setLayerStylesEnabled(layer.id, nextLayerStylesEnabled)}
              size="sm"
            >
              <LayerStylesToggleIcon aria-hidden="true" className="h-3 w-3" />
            </IconButton>
          </Tooltip>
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
                    aria-label="Search layer effects"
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
                    placeholder="Search layer effects..."
                    ref={styleSearchInputRef}
                    value={styleSearch}
                  />
                  <span className="numeric shrink-0 text-[10px] text-muted">
                    {filteredStyleOptions.length}/{styleOptions.length}
                  </span>
                  {styleSearchActive ? (
                    <button
                      aria-label="Clear layer effect search"
                      className="focus-ring grid h-5 w-5 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                      onClick={() => setStyleSearch('')}
                      type="button"
                    >
                      <X aria-hidden="true" className="h-3 w-3" />
                    </button>
                  ) : null}
                </div>
                <div className="max-h-[360px] space-y-1 overflow-y-auto pr-1">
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
                          aria-label={'Add ' + option.label + ' layer effect. ' + option.description}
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

      <div className="flex flex-wrap gap-1">
        {LAYER_STYLE_PRESETS.map((preset) => (
          <button
            className="focus-ring h-6 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            key={preset.id}
            onClick={() => applyLayerStylePreset(preset.id)}
            type="button"
          >
            {preset.label}
          </button>
        ))}
        {customLayerStylePresets.map((preset) => (
          <span
            className="inline-flex h-6 items-center rounded border border-accent-muted bg-input text-[11px] text-secondary"
            key={preset.id}
          >
            <button
              className="focus-ring h-full rounded-l pl-2 pr-1 text-accent transition-colors duration-150 ease-pro hover:text-primary"
              onClick={() => applyLayerStylePreset(preset.id)}
              type="button"
            >
              {preset.label}
            </button>
            <button
              aria-label={'Delete ' + preset.label}
              className="focus-ring grid h-full w-5 place-items-center rounded-r text-muted transition-colors duration-150 ease-pro hover:text-danger"
              onClick={() => setDeleteStylePresetId(preset.id)}
              type="button"
            >
              ×
            </button>
          </span>
        ))}
        <Tooltip content="Save this layer's effects as a reusable preset" side="bottom">
          <button
            className="focus-ring h-6 rounded border border-dashed border-border px-2 text-[11px] text-muted transition-colors duration-150 ease-pro hover:border-accent hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
            disabled={styleCount === 0}
            onClick={openSaveStyleDialog}
            type="button"
          >
            + Save FX
          </button>
        </Tooltip>
      </div>

      {styles.length === 0 ? (
        <div className="rounded border border-dashed border-border bg-input px-3 py-4 text-center">
          <Sparkles aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
          <div className="text-[12px] font-medium text-secondary">No layer effects yet</div>
          <div className="mx-auto mt-1 max-w-[220px] text-[11px] leading-4 text-muted">
            Add a common finish, or use presets for full effect stacks.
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
        styles.map((style) => {
          const styleLabel = LAYER_STYLE_LABELS[style.type];
          const toggleStyleLabel = (style.enabled ? 'Disable ' : 'Enable ') + styleLabel;
          const duplicateStyleLabel = 'Duplicate ' + styleLabel;
          const deleteStyleLabel = 'Delete ' + styleLabel;

          return (
            <div
              className={clsx(
                'rounded border border-border bg-canvas p-2 transition-opacity duration-150 ease-pro',
                draggingStyleId === style.id && 'opacity-50',
              )}
              key={style.id}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const sourceStyleId = event.dataTransfer.getData('application/x-gimpshop-layer-style') || draggingStyleId;

                if (sourceStyleId) {
                  reorderLayerStyle(layer.id, sourceStyleId, style.id);
                }

                setDraggingStyleId(null);
              }}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1">
                  <button
                    aria-label={'Drag ' + styleLabel}
                    className="focus-ring grid h-5 w-5 shrink-0 cursor-grab place-items-center rounded text-muted active:cursor-grabbing"
                    draggable
                    onDragEnd={() => setDraggingStyleId(null)}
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
                  return (
                    <div className="grid grid-cols-[64px_1fr_44px] items-center gap-2" key={spec.name}>
                      <span className="text-[11px] text-muted">{spec.label}</span>
                      <input
                        className="h-1.5 w-full cursor-pointer accent-[var(--accent)]"
                        max={spec.max}
                        min={spec.min}
                        onChange={(event) => setLayerStyleParam(style.id, spec.name, Number(event.currentTarget.value))}
                        step={spec.step}
                        type="range"
                        value={numeric}
                      />
                      <span className="text-right text-[11px] tabular-nums text-secondary">{spec.step && spec.step < 1 ? numeric.toFixed(2) : Math.round(numeric)}</span>
                    </div>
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
            ? 'Delete the custom layer effects preset "' + stylePresetPendingDelete.label + '"? This removes it from local storage.'
            : 'Delete this custom layer effects preset? This removes it from local storage.'
        }
        confirmLabel="Delete Preset"
        onConfirm={confirmDeleteStylePreset}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteStylePresetId(null);
          }
        }}
        open={deleteStylePresetId !== null}
        title="Delete Layer Effects Preset"
      />
    </>
  );
}

interface EffectRowProps {
  active: boolean;
  dragging: boolean;
  node: AdjustmentNode;
  onDelete: () => void;
  onDuplicate: () => void;
  onDragEnd: () => void;
  onDragOver: (event: React.DragEvent<HTMLElement>) => void;
  onDragStart: (event: React.DragEvent<HTMLElement>) => void;
  onDrop: (event: React.DragEvent<HTMLElement>) => void;
  onSelect: () => void;
  onToggle: () => void;
}

function EffectRow({ active, dragging, node, onDelete, onDuplicate, onDragEnd, onDragOver, onDragStart, onDrop, onSelect, onToggle }: EffectRowProps) {
  const definition = getOpDefinition(node.type);
  const rowMeta = effectRowMetaText(node);
  const VisibilityIcon = node.enabled ? Eye : EyeOff;

  return (
    <div
      className={clsx(
        'grid min-h-[38px] grid-cols-[22px_1fr_28px_28px_28px] items-center gap-1 border-b border-border px-2 py-1.5 last:border-b-0',
        'transition-colors duration-150 ease-pro hover:bg-hover',
        active && 'bg-active shadow-[inset_2px_0_0_var(--accent)]',
        dragging && 'opacity-50',
      )}
      draggable
      onClick={onSelect}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDragStart={onDragStart}
      onDrop={onDrop}
    >
      <GripVertical aria-hidden="true" className="h-4 w-4 text-muted" />
      <button className="focus-ring min-w-0 rounded px-1 text-left" type="button">
        <span className="block truncate text-[12px] font-medium text-primary">{definition.label}</span>
        <span className="block truncate text-[10px] text-muted">{rowMeta}</span>
      </button>
      <Tooltip content={node.enabled ? 'Disable node' : 'Enable node'} side="left">
        <IconButton
          active={!node.enabled}
          label={node.enabled ? 'Disable node' : 'Enable node'}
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
  beginEffectParamChange: (layerId: string, nodeId: string) => void;
  commitEffectParamChange: (layerId: string, nodeId: string) => void;
  histogram: HistogramData | null;
  layerId: string;
  node: AdjustmentNode;
  previewEffectOpacity: (layerId: string, nodeId: string, value: number) => void;
  previewEffectParam: (layerId: string, nodeId: string, paramName: string, value: AdjustmentParamValue) => void;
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
  setEffectOpacity,
  setEffectParam,
}: NodeEditorProps) {
  const definition = getOpDefinition(node.type);
  const begin = () => beginEffectParamChange(layerId, node.id);
  const commit = () => commitEffectParamChange(layerId, node.id);
  const preview = (paramName: string, value: AdjustmentParamValue) => previewEffectParam(layerId, node.id, paramName, value);
  const setParam = (paramName: string, value: AdjustmentParamValue) => setEffectParam(layerId, node.id, paramName, value);
  const opacityPercent = effectOpacityPercent(node);

  return (
    <div className="min-h-0 rounded border border-border bg-input">
      <div className="border-b border-border bg-panel-raised px-3 py-2">
        <div className="text-[12px] font-medium text-primary">{definition.label}</div>
        <div className="text-[10px] uppercase tracking-normal text-muted">{definition.category}</div>
      </div>
      <div className="border-b border-border px-3 py-2">
        <div className="flex items-center justify-between text-[11px] text-muted">
          <span>Effect Opacity</span>
          <span className="numeric text-secondary">{opacityPercent}%</span>
        </div>
        <div
          className="mt-1 grid grid-cols-[1fr_56px] items-center gap-2"
          onPointerDown={begin}
        >
          <Slider
            label="Effect opacity"
            max={1}
            min={0}
            onChange={(value) => previewEffectOpacity(layerId, node.id, value)}
            onCommit={commit}
            step={0.01}
            value={node.opacity ?? 1}
          />
          <NumberInput
            label=""
            max={100}
            min={0}
            onChange={(event) => setEffectOpacity(layerId, node.id, clamp(Number(event.currentTarget.value), 0, 100) / 100)}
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
        <span className="numeric text-secondary">{formatNumber(value)}{spec.suffix ?? ''}</span>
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
  const labels = value.length === 7 ? HUE_RANGE_LABELS : BALANCE_RANGES;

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

        return (
          <div className="space-y-1" key={label}>
            <div className="flex justify-between text-[10px] text-muted">
              <span>{label}</span>
              <span className="numeric text-secondary">{formatNumber(entry)}</span>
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

function HistogramStrip({ histogram }: { histogram: HistogramData | null }) {
  return (
    <div className="rounded border border-border bg-input p-2">
      <div className="mb-1 flex justify-between text-[11px] text-muted">
        <span>Histogram</span>
        <span className="numeric">{histogram ? histogram.sampleCount.toLocaleString() + ' samples' : 'No sample'}</span>
      </div>
      <HistogramGraph channel="value" histogram={histogram} />
    </div>
  );
}

function HistogramGraph({ channel, histogram }: { channel: CurveChannel | LevelsChannel; histogram: HistogramData | null }) {
  return (
    <svg className="h-14 w-full rounded border border-border bg-input" preserveAspectRatio="none" viewBox="0 0 256 56">
      <HistogramSvg channel={channel} histogram={histogram} height={56} />
    </svg>
  );
}

function HistogramSvg({ channel, height, histogram }: { channel: CurveChannel | LevelsChannel; height: number; histogram: HistogramData | null }) {
  if (!histogram || histogram.max <= 0) {
    return (
      <>
        <rect fill="rgba(255,255,255,0.025)" height={height} width="256" />
        <path d={'M0 ' + height.toString() + ' L256 ' + height.toString()} stroke="rgba(255,255,255,0.08)" />
      </>
    );
  }

  const main = channelHistogram(histogram, channel);

  return (
    <>
      <path d={histogramArea(histogram.red, histogram.max, height)} fill="rgba(239,68,68,0.18)" />
      <path d={histogramArea(histogram.green, histogram.max, height)} fill="rgba(34,197,94,0.14)" />
      <path d={histogramArea(histogram.blue, histogram.max, height)} fill="rgba(59,130,246,0.18)" />
      <path d={histogramLine(main, histogram.max, height)} fill="none" stroke="rgba(236,236,240,0.72)" strokeWidth="1.4" />
    </>
  );
}

function channelHistogram(histogram: HistogramData, channel: CurveChannel | LevelsChannel): Uint32Array {
  if (channel === 'red') return histogram.red;
  if (channel === 'green') return histogram.green;
  if (channel === 'blue') return histogram.blue;
  return histogram.luminance;
}

function histogramArea(values: Uint32Array, max: number, height: number): string {
  const parts = ['M0 ' + height.toString()];

  for (let index = 0; index < values.length; index += 1) {
    const x = (index / (values.length - 1)) * 256;
    const y = height - ((values[index] ?? 0) / max) * height;
    parts.push('L' + x.toFixed(2) + ' ' + y.toFixed(2));
  }

  parts.push('L256 ' + height.toString() + ' Z');
  return parts.join(' ');
}

function histogramLine(values: Uint32Array, max: number, height: number): string {
  const parts: string[] = [];

  for (let index = 0; index < values.length; index += 1) {
    const x = (index / (values.length - 1)) * 256;
    const y = height - ((values[index] ?? 0) / max) * height;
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
