import { useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';

import * as ContextMenu from '@radix-ui/react-context-menu';
import { clsx } from 'clsx';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  FolderPlus,
  ImagePlus,
  Lock,
  Pencil,
  Plus,
  Search,
  SquareDashed,
  Trash2,
  Unlock,
} from 'lucide-react';

import { BLEND_MODE_GROUPS, LEGACY_BLEND_MODE_GROUPS } from '@/engine/blendModes';
import { layerDeleteSummary, layerMaskApplySummary, layerMaskDeleteSummary } from '@/lib/layerDelete';
import { layerMaskCreateOptions } from '@/lib/layerMaskActions';
import {
  layerListEmptyState,
  layerMaskActionMeta,
  layerPanelFooterActionMeta,
  layerPanelHeaderControlMeta,
  layerPanelLockActionMeta,
  layerPanelSearchMeta,
  layerRowMetaText,
  layerTargetActionMeta,
  layerVisibilityActionMeta,
} from '@/lib/layerMeta';
import {
  filterLayerTreeTopDown,
  getLayerDepth,
  type Document,
  type LayerColorFilter,
} from '@/model/Document';
import type { Layer, LayerColorLabel } from '@/model/Layer';
import type { BlendMode } from '@/model/types';
import { useEditorStore, type LayerDropPosition } from '@/state/editorStore';
import { ConfirmDialog, Dropdown, IconButton, NumberInput, SearchInput, Select, Slider, Tooltip, TooltipIconButton, type SelectOptionGroup } from '@/ui/primitives';
import { dropdownItemDisabledMeta } from '@/ui/primitives/dropdownMeta';

interface DropIndicator {
  layerId: string;
  position: LayerDropPosition;
}

const layerColorOptions: Array<{ value: LayerColorLabel; label: string; color: string | null }> = [
  { value: 'none', label: 'None', color: null },
  { value: 'red', label: 'Red', color: '#ef4444' },
  { value: 'orange', label: 'Orange', color: '#f97316' },
  { value: 'yellow', label: 'Yellow', color: '#eab308' },
  { value: 'green', label: 'Green', color: '#22c55e' },
  { value: 'blue', label: 'Blue', color: '#3b82f6' },
  { value: 'purple', label: 'Purple', color: '#a855f7' },
  { value: 'gray', label: 'Gray', color: '#8b8b96' },
];
const layerColorFilterOptions: Array<{ value: LayerColorFilter; label: string; color: string | null }> = [
  { value: 'all', label: 'All labels', color: null },
  ...layerColorOptions,
];

const layerColorByValue = new Map(layerColorOptions.map((option) => [option.value, option]));

function layerColorAction(colorLabel: LayerColorLabel): string {
  return 'label:' + colorLabel;
}

function layerColorFromAction(action: string): LayerColorLabel | null {
  if (!action.startsWith('label:')) {
    return null;
  }

  const value = action.slice('label:'.length);
  return layerColorOptions.some((option) => option.value === value) ? value as LayerColorLabel : null;
}

function layerColorFilterLabel(option: { value: LayerColorFilter; label: string }): string {
  if (option.value === 'all') {
    return 'Show all layer labels';
  }

  if (option.value === 'none') {
    return 'Filter unlabeled layers';
  }

  return 'Filter ' + option.label.toLowerCase() + ' labeled layers';
}

function buildBlendGroups(): SelectOptionGroup[] {
  return [...BLEND_MODE_GROUPS, ...LEGACY_BLEND_MODE_GROUPS]
    .filter((group) => group.modes.length > 0)
    .map((group) => ({
      label: group.label,
      options: group.modes.map((mode) => ({ value: mode.id, label: mode.label })),
    }));
}

function opacityPercent(layer: Layer | null): number {
  return layer ? Math.round(layer.opacity * 100) : 0;
}

function dropPosition(event: DragEvent<HTMLElement>, layer: Layer): LayerDropPosition {
  const rect = event.currentTarget.getBoundingClientRect();
  const y = event.clientY - rect.top;

  if (layer.type === 'group' && event.clientX - rect.left > 52 && y > rect.height * 0.28 && y < rect.height * 0.72) {
    return 'inside';
  }

  return y < rect.height / 2 ? 'above' : 'below';
}

function contextMenuItems(layer: Layer, hasSelection: boolean) {
  const maskCreateOptions = layerMaskCreateOptions(layer, hasSelection);

  return [
    { label: 'Rename', action: 'rename' },
    { label: 'Duplicate', action: 'duplicate' },
    { label: 'Delete', action: 'delete' },
    { label: '-' },
    { label: layer.locked ? 'Unlock' : 'Lock', action: 'lock' },
    { label: layer.visible ? 'Hide' : 'Show', action: 'visibility' },
    { label: 'Show only this layer', action: 'solo' },
    { label: 'Show all layers', action: 'show-all' },
    { label: '-' },
    ...layerColorOptions.map((option) => ({
      label: (layer.colorLabel === option.value ? '✓ ' : '') + 'Label: ' + option.label,
      action: layerColorAction(option.value),
    })),
    { label: '-' },
    {
      label: 'Add white mask',
      action: 'mask-white',
      disabled: maskCreateOptions[0]?.disabled ?? true,
      disabledReason: maskCreateOptions[0]?.disabledReason,
    },
    {
      label: 'Add black mask',
      action: 'mask-black',
      disabled: maskCreateOptions[1]?.disabled ?? true,
      disabledReason: maskCreateOptions[1]?.disabledReason,
    },
    {
      label: 'Mask from selection',
      action: 'mask-selection',
      disabled: maskCreateOptions[2]?.disabled ?? true,
      disabledReason: maskCreateOptions[2]?.disabledReason,
    },
    {
      label: layer.maskEnabled ? 'Disable mask' : 'Enable mask',
      action: 'mask-toggle',
      disabled: !layer.hasMask,
      disabledReason: !layer.hasMask ? 'Add a layer mask first' : undefined,
    },
    {
      label: 'Apply mask',
      action: 'mask-apply',
      disabled: !layer.hasMask || layer.type !== 'raster',
      disabledReason: !layer.hasMask
        ? 'Add a layer mask first'
        : layer.type !== 'raster'
          ? 'Select a raster layer with a mask first'
          : undefined,
    },
    {
      label: 'Delete mask',
      action: 'mask-delete',
      disabled: !layer.hasMask,
      disabledReason: !layer.hasMask ? 'Add a layer mask first' : undefined,
    },
    { label: '-' },
    { label: 'Group layer', action: 'group' },
    { label: 'Ungroup', action: 'ungroup', disabled: layer.type !== 'group' },
  ] as const;
}

export function LayersPanel() {
  const document = useEditorStore((state) => state.document);
  const activeLayerId = useEditorStore((state) => state.activeLayerId);
  const activeEditTarget = useEditorStore((state) => state.activeEditTarget);
  const thumbnails = useEditorStore((state) => state.layerThumbnails);
  const setActiveLayer = useEditorStore((state) => state.setActiveLayer);
  const setActiveEditTarget = useEditorStore((state) => state.setActiveEditTarget);
  const addLayer = useEditorStore((state) => state.addLayer);
  const addGroup = useEditorStore((state) => state.addGroup);
  const duplicateActiveLayer = useEditorStore((state) => state.duplicateActiveLayer);
  const deleteActiveLayer = useEditorStore((state) => state.deleteActiveLayer);
  const moveActiveLayer = useEditorStore((state) => state.moveActiveLayer);
  const moveActiveLayerToBoundary = useEditorStore((state) => state.moveActiveLayerToBoundary);
  const reorderLayer = useEditorStore((state) => state.reorderLayer);
  const setLayerVisibility = useEditorStore((state) => state.setLayerVisibility);
  const isolateLayerVisibility = useEditorStore((state) => state.isolateLayerVisibility);
  const showAllLayers = useEditorStore((state) => state.showAllLayers);
  const setLayerLocked = useEditorStore((state) => state.setLayerLocked);
  const setLayerName = useEditorStore((state) => state.setLayerName);
  const setLayerColorLabel = useEditorStore((state) => state.setLayerColorLabel);
  const setLayerOpacity = useEditorStore((state) => state.setLayerOpacity);
  const beginLayerOpacityChange = useEditorStore((state) => state.beginLayerOpacityChange);
  const previewLayerOpacity = useEditorStore((state) => state.previewLayerOpacity);
  const commitLayerOpacityChange = useEditorStore((state) => state.commitLayerOpacityChange);
  const setLayerBlendMode = useEditorStore((state) => state.setLayerBlendMode);
  const toggleGroupCollapsed = useEditorStore((state) => state.toggleGroupCollapsed);
  const addLayerMask = useEditorStore((state) => state.addLayerMask);
  const deleteLayerMask = useEditorStore((state) => state.deleteLayerMask);
  const toggleLayerMaskEnabled = useEditorStore((state) => state.toggleLayerMaskEnabled);
  const applyLayerMask = useEditorStore((state) => state.applyLayerMask);
  const groupActiveLayer = useEditorStore((state) => state.groupActiveLayer);
  const ungroupLayer = useEditorStore((state) => state.ungroupLayer);
  const [renamingLayerId, setRenamingLayerId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const renameCancelledRef = useRef(false);
  const [deleteLayerId, setDeleteLayerId] = useState<string | null>(null);
  const [deleteMaskLayerId, setDeleteMaskLayerId] = useState<string | null>(null);
  const [applyMaskLayerId, setApplyMaskLayerId] = useState<string | null>(null);
  const [draggingLayerId, setDraggingLayerId] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null);
  const [layerSearch, setLayerSearch] = useState('');
  const [layerColorFilter, setLayerColorFilter] = useState<LayerColorFilter>('all');
  const blendGroups = useMemo(buildBlendGroups, []);
  const activeLayer = document?.layers.find((layer) => layer.id === activeLayerId) ?? null;
  const hasSelection = Boolean(document?.selection?.bounds);
  const layerSearchResult = useMemo(
    () => (
      document
        ? filterLayerTreeTopDown(document, { colorLabel: layerColorFilter, query: layerSearch })
        : { layers: [], matchingLayerIds: new Set<string>(), query: '', colorLabel: 'all' as const }
    ),
    [document, layerColorFilter, layerSearch],
  );
  const layers = layerSearchResult.layers;
  const layerFilterActive = layerSearchResult.query.length > 0 || layerSearchResult.colorLabel !== 'all';
  const matchedLayerCount = layerSearchResult.matchingLayerIds.size;
  const emptyState = layerListEmptyState({
    colorLabel: layerSearchResult.colorLabel,
    hasDocument: Boolean(document),
    query: layerSearchResult.query,
  });
  const maskCreateOptions = useMemo(
    () => layerMaskCreateOptions(activeLayer, hasSelection),
    [activeLayer, hasSelection],
  );
  const canCreateMask = maskCreateOptions.some((option) => !option.disabled);
  const opacity = opacityPercent(activeLayer);
  const opacityDisplay = activeLayer ? opacity.toString() + '%' : '--';
  const pendingDelete = useMemo(() => layerDeleteSummary(document, deleteLayerId), [deleteLayerId, document]);
  const pendingMaskDelete = useMemo(() => layerMaskDeleteSummary(document, deleteMaskLayerId), [deleteMaskLayerId, document]);
  const pendingMaskApply = useMemo(() => layerMaskApplySummary(document, applyMaskLayerId), [applyMaskLayerId, document]);
  const footerActionContext = { activeLayer, hasDocument: Boolean(document) };
  const blendControlMeta = layerPanelHeaderControlMeta('blend-mode', activeLayer);
  const opacityControlMeta = layerPanelHeaderControlMeta('opacity', activeLayer);
  const lockActionMeta = layerPanelLockActionMeta(activeLayer);
  const layerSearchMeta = layerPanelSearchMeta(Boolean(document));
  const addLayerMeta = layerPanelFooterActionMeta('add-layer', footerActionContext);
  const addGroupMeta = layerPanelFooterActionMeta('add-group', footerActionContext);
  const addMaskMeta = layerPanelFooterActionMeta('add-mask', footerActionContext);
  const duplicateLayerMeta = layerPanelFooterActionMeta('duplicate', footerActionContext);
  const deleteLayerMeta = layerPanelFooterActionMeta('delete', footerActionContext);
  const moveLayerBottomMeta = layerPanelFooterActionMeta('move-bottom', footerActionContext);
  const moveLayerDownMeta = layerPanelFooterActionMeta('move-down', footerActionContext);
  const moveLayerUpMeta = layerPanelFooterActionMeta('move-up', footerActionContext);
  const moveLayerTopMeta = layerPanelFooterActionMeta('move-top', footerActionContext);

  const clearLayerFilters = () => {
    setLayerSearch('');
    setLayerColorFilter('all');
  };

  const startRename = (layer: Layer) => {
    renameCancelledRef.current = false;
    setRenamingLayerId(layer.id);
    setRenameValue(layer.name);
  };
  const cancelRename = () => {
    renameCancelledRef.current = true;
    setRenamingLayerId(null);
    setRenameValue('');
  };
  const commitRename = (layerId: string) => {
    if (renameCancelledRef.current) {
      renameCancelledRef.current = false;
      return;
    }

    const layer = document?.layers.find((candidate) => candidate.id === layerId);
    const trimmed = renameValue.trim();

    if (trimmed && trimmed !== layer?.name) {
      setLayerName(layerId, trimmed);
    }

    setRenamingLayerId(null);
    setRenameValue('');
  };
  const requestDeleteLayer = (layer: Layer) => {
    setActiveLayer(layer.id);
    setDeleteMaskLayerId(null);
    setApplyMaskLayerId(null);
    setDeleteLayerId(layer.id);
  };
  const requestDeleteMask = (layer: Layer) => {
    setActiveLayer(layer.id);
    setDeleteLayerId(null);
    setApplyMaskLayerId(null);
    setDeleteMaskLayerId(layer.id);
  };
  const requestApplyMask = (layer: Layer) => {
    setActiveLayer(layer.id);
    setDeleteLayerId(null);
    setDeleteMaskLayerId(null);
    setApplyMaskLayerId(layer.id);
  };
  const confirmDeleteLayer = () => {
    if (!pendingDelete) {
      return;
    }

    setActiveLayer(pendingDelete.layerId);
    deleteActiveLayer();
    setDeleteLayerId(null);
  };
  const confirmDeleteMask = () => {
    if (!pendingMaskDelete) {
      return;
    }

    setActiveLayer(pendingMaskDelete.layerId);
    deleteLayerMask(pendingMaskDelete.layerId);
    setDeleteMaskLayerId(null);
  };
  const confirmApplyMask = () => {
    if (!pendingMaskApply) {
      return;
    }

    setActiveLayer(pendingMaskApply.layerId);
    applyLayerMask(pendingMaskApply.layerId);
    setApplyMaskLayerId(null);
  };

  const runContextAction = (layer: Layer, action: string) => {
    setActiveLayer(layer.id);

    if (action === 'rename') startRename(layer);
    if (action === 'duplicate') duplicateActiveLayer();
    if (action === 'delete') requestDeleteLayer(layer);
    if (action === 'lock') setLayerLocked(layer.id, !layer.locked);
    if (action === 'visibility') setLayerVisibility(layer.id, !layer.visible);
    if (action === 'solo') isolateLayerVisibility(layer.id);
    if (action === 'show-all') showAllLayers();
    const colorLabel = layerColorFromAction(action);
    if (colorLabel) setLayerColorLabel(layer.id, colorLabel);
    if (action === 'mask-white') addLayerMask('white');
    if (action === 'mask-black') addLayerMask('black');
    if (action === 'mask-selection') addLayerMask('selection');
    if (action === 'mask-toggle') toggleLayerMaskEnabled(layer.id);
    if (action === 'mask-apply') requestApplyMask(layer);
    if (action === 'mask-delete') requestDeleteMask(layer);
    if (action === 'group') groupActiveLayer();
    if (action === 'ungroup') ungroupLayer(layer.id);
  };

  return (
    <div className="flex min-h-[420px] flex-col gap-2 p-3">
      <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-2">
        <div className="min-w-0">
          <Select
            className="w-full"
            disabled={!activeLayer}
            groups={blendGroups}
            label={blendControlMeta.ariaLabel}
            onChange={(value) => {
              if (activeLayer) {
                setLayerBlendMode(activeLayer.id, value as BlendMode);
              }
            }}
            tooltip={blendControlMeta.tooltip}
            value={activeLayer?.blendMode ?? 'normal'}
          />
        </div>
        <div
          aria-disabled={!activeLayer}
          className={clsx(
            'flex items-center gap-2 rounded border border-border bg-input px-2 transition-opacity duration-150 ease-pro',
            !activeLayer && 'cursor-not-allowed opacity-60',
          )}
          onPointerDown={() => {
            if (activeLayer) {
              beginLayerOpacityChange(activeLayer.id);
            }
          }}
        >
          <Slider
            ariaLabel={opacityControlMeta.ariaLabel}
            disabled={!activeLayer}
            label="Layer opacity"
            onChange={(value) => {
              if (activeLayer) {
                previewLayerOpacity(activeLayer.id, value / 100);
              }
            }}
            onCommit={() => {
              if (activeLayer) {
                commitLayerOpacityChange(activeLayer.id);
              }
            }}
            tooltip={opacityControlMeta.tooltip}
            value={opacity}
            valueText={opacityDisplay}
          />
          <span className="numeric w-8 text-right text-[11px] text-secondary">{opacityDisplay}</span>
        </div>
      </div>

      <div className="grid grid-cols-[1fr_76px] gap-2">
        <div className="flex items-center gap-1 rounded border border-border bg-input px-2 py-1 text-[11px] text-muted">
          <span className="mr-1">Lock</span>
          <TooltipIconButton
            active={activeLayer?.locked ?? false}
            disabled={!activeLayer}
            label={lockActionMeta.ariaLabel}
            onClick={() => activeLayer && setLayerLocked(activeLayer.id, !activeLayer.locked)}
            side="bottom"
            size="sm"
            tooltip={lockActionMeta.tooltip}
          >
            {activeLayer?.locked ? <Lock aria-hidden="true" className="h-3.5 w-3.5" /> : <Unlock aria-hidden="true" className="h-3.5 w-3.5" />}
          </TooltipIconButton>
          <span className="ml-auto truncate">{activeLayer ? activeLayer.name : 'No layer'}</span>
        </div>
        <NumberInput
          aria-label={opacityControlMeta.ariaLabel}
          className="h-7"
          disabled={!activeLayer}
          label="Op"
          max={100}
          min={0}
          onChange={(event) => activeLayer && setLayerOpacity(activeLayer.id, Number(event.currentTarget.value) / 100)}
          placeholder="--"
          tooltip={opacityControlMeta.tooltip}
          value={activeLayer ? opacity : ''}
        />
      </div>

      <SearchInput
        clearLabel="Clear layer search"
        countLabel={layerFilterActive ? matchedLayerCount.toString() + '/' + (document?.layers.length ?? 0).toString() : undefined}
        disabled={!document}
        disabledLabel={layerSearchMeta.ariaLabel}
        disabledTooltip={layerSearchMeta.tooltip}
        label={layerSearchMeta.ariaLabel}
        onChange={setLayerSearch}
        onClear={() => setLayerSearch('')}
        placeholder="Search layers"
        value={layerSearch}
      />

      <div className="flex h-8 items-center gap-1 rounded border border-border bg-input px-2">
        {layerColorFilterOptions.map((option) => {
          const active = layerColorFilter === option.value;
          const label = layerColorFilterLabel(option);

          return (
            <Tooltip content={label} key={option.value} side="bottom">
              <button
                aria-label={label}
                className={clsx(
                  'focus-ring grid h-6 w-6 place-items-center rounded border transition-colors duration-150 ease-pro disabled:cursor-not-allowed disabled:opacity-40',
                  active ? 'border-accent bg-active' : 'border-border hover:border-accent hover:bg-hover',
                )}
                disabled={!document}
                onClick={() => setLayerColorFilter(option.value)}
                type="button"
              >
                {option.value === 'all' ? (
                  <span
                    aria-hidden="true"
                    className="h-3.5 w-3.5 rounded-sm border border-border"
                    style={{ background: 'conic-gradient(#ef4444, #f97316, #eab308, #22c55e, #3b82f6, #a855f7, #ef4444)' }}
                  />
                ) : option.color ? (
                  <span aria-hidden="true" className="h-3.5 w-3.5 rounded-sm" style={{ backgroundColor: option.color }} />
                ) : (
                  <span aria-hidden="true" className="h-3.5 w-3.5 rounded-sm border border-dashed border-muted" />
                )}
              </button>
            </Tooltip>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-hidden rounded border border-border bg-input">
        {layers.length === 0 || !document ? (
          <div className="flex min-h-[220px] flex-col items-center justify-center px-3 py-6 text-center">
            {emptyState.kind === 'clear-filters' ? (
              <Search aria-hidden="true" className="mb-2 h-5 w-5 text-muted" />
            ) : (
              <ImagePlus aria-hidden="true" className="mb-2 h-5 w-5 text-muted" />
            )}
            <div className="text-[12px] font-medium text-secondary">{emptyState.title}</div>
            <div className="mt-1 max-w-[220px] text-[11px] leading-4 text-muted">{emptyState.body}</div>
            {emptyState.kind === 'create-stack' ? (
              <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                <button
                  className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                  onClick={() => addLayer()}
                  type="button"
                >
                  <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                  Add layer
                </button>
                <button
                  className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                  onClick={() => addGroup()}
                  type="button"
                >
                  <FolderPlus aria-hidden="true" className="h-3.5 w-3.5" />
                  Add group
                </button>
              </div>
            ) : null}
            {emptyState.kind === 'clear-filters' ? (
              <button
                className="focus-ring mt-3 h-7 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                onClick={clearLayerFilters}
                type="button"
              >
                Clear filters
              </button>
            ) : null}
          </div>
        ) : (
          <div className="max-h-[420px] overflow-y-auto">
            {layers.map((layer) => (
              <LayerRow
                active={layer.id === activeLayerId}
                canDrag={!layerFilterActive}
                document={document}
                dragging={draggingLayerId === layer.id}
                dropIndicator={dropIndicator?.layerId === layer.id ? dropIndicator.position : null}
                forceExpanded={layerFilterActive}
                hasSelection={hasSelection}
                key={layer.id}
                layer={layer}
                matchedSearch={layerSearchResult.matchingLayerIds.has(layer.id)}
                onContextAction={runContextAction}
                onDragEnd={() => {
                  setDraggingLayerId(null);
                  setDropIndicator(null);
                }}
                onDragOver={(event) => {
                  if (layerFilterActive) {
                    return;
                  }

                  event.preventDefault();
                  setDropIndicator({ layerId: layer.id, position: dropPosition(event, layer) });
                }}
                onDragStart={(event) => {
                  if (layerFilterActive) {
                    event.preventDefault();
                    return;
                  }

                  setDraggingLayerId(layer.id);
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', layer.id);
                }}
                onDrop={(event) => {
                  if (layerFilterActive) {
                    return;
                  }

                  event.preventDefault();
                  const sourceId = event.dataTransfer.getData('text/plain') || draggingLayerId;
                  const position = dropIndicator?.layerId === layer.id ? dropIndicator.position : dropPosition(event, layer);

                  if (sourceId) {
                    reorderLayer(sourceId, layer.id, position);
                  }

                  setDraggingLayerId(null);
                  setDropIndicator(null);
                }}
                onRenameCommit={commitRename}
                onRenameKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    event.stopPropagation();
                    commitRename(layer.id);
                  }

                  if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    cancelRename();
                  }
                }}
                onRenameStart={() => startRename(layer)}
                onRenameValueChange={setRenameValue}
                onSelect={() => setActiveLayer(layer.id)}
                onSelectPixels={() => setActiveLayer(layer.id)}
                onSelectMask={() => {
                  setActiveLayer(layer.id);
                  setActiveEditTarget({ kind: 'mask', layerId: layer.id });
                }}
                onToggleMaskEnabled={() => {
                  setActiveLayer(layer.id);
                  toggleLayerMaskEnabled(layer.id);
                }}
                onToggleCollapse={() => toggleGroupCollapsed(layer.id)}
                maskActive={activeEditTarget?.kind === 'mask' && activeEditTarget.layerId === layer.id}
                pixelActive={activeEditTarget?.kind === 'layer' && activeEditTarget.layerId === layer.id}
                onToggleVisibility={(solo) => {
                  if (solo) {
                    isolateLayerVisibility(layer.id);
                    return;
                  }

                  setLayerVisibility(layer.id, !layer.visible);
                }}
                renaming={renamingLayerId === layer.id}
                renameValue={renameValue}
                thumbnail={thumbnails[layer.id]}
              />
            ))}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between rounded border border-border bg-input p-1">
        <div className="flex items-center gap-1">
          <PanelButton disabled={!document} icon={Plus} label={addLayerMeta.ariaLabel} onClick={addLayer} tooltip={addLayerMeta.tooltip} />
          <PanelButton disabled={!document} icon={FolderPlus} label={addGroupMeta.ariaLabel} onClick={addGroup} tooltip={addGroupMeta.tooltip} />
          <Dropdown
            align="end"
            items={maskCreateOptions.map((option) => ({
              disabled: option.disabled,
              disabledReason: option.disabledReason,
              label: option.label,
              onSelect: () => addLayerMask(option.fill),
            }))}
            trigger={(
              <IconButton className="disabled:pointer-events-none" disabled={!canCreateMask} label={addMaskMeta.ariaLabel} size="sm">
                <SquareDashed aria-hidden="true" className="h-3.5 w-3.5" />
              </IconButton>
            )}
            triggerDisabled={!canCreateMask}
            triggerDisabledLabel={addMaskMeta.ariaLabel}
            triggerTooltip={addMaskMeta.tooltip}
          />
          <PanelButton disabled={!activeLayer} icon={Copy} label={duplicateLayerMeta.ariaLabel} onClick={duplicateActiveLayer} tooltip={duplicateLayerMeta.tooltip} />
          <PanelButton disabled={!activeLayer} icon={Trash2} label={deleteLayerMeta.ariaLabel} onClick={() => activeLayer && requestDeleteLayer(activeLayer)} tooltip={deleteLayerMeta.tooltip} />
        </div>
        <div className="flex items-center gap-1">
          <PanelButton disabled={!activeLayer} icon={ArrowDownToLine} label={moveLayerBottomMeta.ariaLabel} onClick={() => moveActiveLayerToBoundary(-1)} tooltip={moveLayerBottomMeta.tooltip} />
          <PanelButton disabled={!activeLayer} icon={ArrowDown} label={moveLayerDownMeta.ariaLabel} onClick={() => moveActiveLayer(-1)} tooltip={moveLayerDownMeta.tooltip} />
          <PanelButton disabled={!activeLayer} icon={ArrowUp} label={moveLayerUpMeta.ariaLabel} onClick={() => moveActiveLayer(1)} tooltip={moveLayerUpMeta.tooltip} />
          <PanelButton disabled={!activeLayer} icon={ArrowUpToLine} label={moveLayerTopMeta.ariaLabel} onClick={() => moveActiveLayerToBoundary(1)} tooltip={moveLayerTopMeta.tooltip} />
        </div>
      </div>
      {pendingDelete ? (
        <ConfirmDialog
          body={pendingDelete.body}
          confirmLabel={pendingDelete.confirmLabel}
          onConfirm={confirmDeleteLayer}
          onOpenChange={(open) => {
            if (!open) {
              setDeleteLayerId(null);
            }
          }}
          open={true}
          title={pendingDelete.title}
        />
      ) : null}
      {pendingMaskDelete ? (
        <ConfirmDialog
          body={pendingMaskDelete.body}
          confirmLabel={pendingMaskDelete.confirmLabel}
          onConfirm={confirmDeleteMask}
          onOpenChange={(open) => {
            if (!open) {
              setDeleteMaskLayerId(null);
            }
          }}
          open={true}
          title={pendingMaskDelete.title}
        />
      ) : null}
      {pendingMaskApply ? (
        <ConfirmDialog
          body={pendingMaskApply.body}
          confirmLabel={pendingMaskApply.confirmLabel}
          onConfirm={confirmApplyMask}
          onOpenChange={(open) => {
            if (!open) {
              setApplyMaskLayerId(null);
            }
          }}
          open={true}
          title={pendingMaskApply.title}
        />
      ) : null}
    </div>
  );
}

interface LayerRowProps {
  active: boolean;
  canDrag: boolean;
  document: Document;
  dragging: boolean;
  dropIndicator: LayerDropPosition | null;
  forceExpanded: boolean;
  hasSelection: boolean;
  layer: Layer;
  matchedSearch: boolean;
  renaming: boolean;
  renameValue: string;
  thumbnail?: { layer?: string; mask?: string };
  onContextAction: (layer: Layer, action: string) => void;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
  onRenameCommit: (layerId: string) => void;
  onRenameKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onRenameStart: () => void;
  onRenameValueChange: (value: string) => void;
  onSelect: () => void;
  onSelectPixels: () => void;
  onSelectMask: () => void;
  onToggleMaskEnabled: () => void;
  onToggleCollapse: () => void;
  onToggleVisibility: (solo: boolean) => void;
  maskActive: boolean;
  pixelActive: boolean;
}

function LayerRow({
  active,
  canDrag,
  document,
  dragging,
  dropIndicator,
  forceExpanded,
  hasSelection,
  layer,
  matchedSearch,
  renaming,
  renameValue,
  thumbnail,
  onContextAction,
  onDragEnd,
  onDragOver,
  onDragStart,
  onDrop,
  onRenameCommit,
  onRenameKeyDown,
  onRenameStart,
  onRenameValueChange,
  onSelect,
  onSelectPixels,
  onSelectMask,
  onToggleMaskEnabled,
  onToggleCollapse,
  onToggleVisibility,
  maskActive,
  pixelActive,
}: LayerRowProps) {
  const depth = getLayerDepth(document, layer);
  const VisibilityIcon = layer.visible ? Eye : EyeOff;
  const groupVisuallyExpanded = forceExpanded || !layer.collapsed;
  const FolderIcon = groupVisuallyExpanded ? FolderOpen : Folder;
  const Chevron = groupVisuallyExpanded ? ChevronDown : ChevronRight;
  const colorLabel = layerColorByValue.get(layer.colorLabel);
  const rowMeta = layerRowMetaText(layer);
  const visibilityMeta = layerVisibilityActionMeta(layer);
  const targetMeta = layerTargetActionMeta(layer, pixelActive);
  const maskMeta = layerMaskActionMeta(layer, maskActive);

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          className={clsx(
            'relative grid min-h-[48px] grid-cols-[22px_34px_minmax(0,1fr)_34px_18px] items-center gap-2 border-b border-border px-2 py-1.5 text-left last:border-b-0',
            'transition-colors duration-150 ease-pro hover:bg-hover',
            active && 'bg-active text-primary shadow-[inset_2px_0_0_var(--accent)]',
            matchedSearch && !active && 'bg-accent-muted/25',
            dragging && 'opacity-45',
          )}
          draggable={canDrag}
          onClick={onSelect}
          onDragEnd={onDragEnd}
          onDragOver={onDragOver}
          onDragStart={onDragStart}
          onDrop={onDrop}
          style={{ paddingLeft: 8 + depth * 14 }}
        >
          {colorLabel?.color ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-1.5 left-0 top-1.5 w-1 rounded-r"
              style={{ backgroundColor: colorLabel.color }}
            />
          ) : null}
          {dropIndicator ? (
            <span
              className={clsx(
                'pointer-events-none absolute left-1 right-1 h-px bg-accent',
                dropIndicator === 'above' && 'top-0',
                dropIndicator === 'below' && 'bottom-0',
                dropIndicator === 'inside' && 'inset-x-2 top-1/2 h-[2px] -translate-y-1/2 rounded bg-accent',
              )}
            />
          ) : null}
          <Tooltip content={visibilityMeta.tooltip} side="left">
            <button
              className="focus-ring grid h-6 w-6 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              aria-label={visibilityMeta.ariaLabel}
              onClick={(event: MouseEvent<HTMLButtonElement>) => {
                event.stopPropagation();
                onToggleVisibility(event.altKey);
              }}
              type="button"
            >
              <VisibilityIcon aria-hidden="true" className="h-4 w-4" />
            </button>
          </Tooltip>
          <Tooltip content={targetMeta.tooltip} side="left">
            <button
              aria-label={targetMeta.ariaLabel}
              className={clsx(
                'focus-ring grid h-8 w-8 place-items-center overflow-hidden rounded border checkerboard transition-colors duration-150 ease-pro hover:border-accent',
                pixelActive ? 'border-accent shadow-[0_0_0_1px_var(--accent)]' : 'border-border',
              )}
              onClick={(event) => {
                event.stopPropagation();
                onSelectPixels();
              }}
              type="button"
            >
              {layer.type === 'group' ? (
                <FolderIcon aria-hidden="true" className="h-4 w-4 text-accent-hover" />
              ) : thumbnail?.layer ? (
                <img alt="" className="h-full w-full object-cover" draggable={false} src={thumbnail.layer} />
              ) : (
                <ImagePlus aria-hidden="true" className="h-4 w-4 text-accent-muted" />
              )}
            </button>
          </Tooltip>
          <div className="min-w-0">
            {renaming ? (
              <input
                autoFocus
                className="focus-ring h-6 w-full rounded border border-accent bg-input px-1.5 text-[12px] text-primary"
                onBlur={() => onRenameCommit(layer.id)}
                onChange={(event) => onRenameValueChange(event.currentTarget.value)}
                onClick={(event) => event.stopPropagation()}
                onFocus={(event) => event.currentTarget.select()}
                onKeyDown={onRenameKeyDown}
                onPointerDown={(event) => event.stopPropagation()}
                value={renameValue}
              />
            ) : (
              <div className="flex min-w-0 items-center gap-1">
                {layer.type === 'group' ? (
                  <Tooltip content={groupVisuallyExpanded ? 'Collapse group' : 'Expand group'} side="left">
                    <button
                      aria-label={groupVisuallyExpanded ? 'Collapse group' : 'Expand group'}
                      className="focus-ring grid h-5 w-5 shrink-0 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                      onClick={(event) => {
                        event.stopPropagation();
                        onToggleCollapse();
                      }}
                      type="button"
                    >
                      <Chevron aria-hidden="true" className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                ) : null}
                <button
                  className={clsx(
                    'focus-ring min-w-0 flex-1 truncate rounded px-1 text-left text-[12px] font-medium',
                    matchedSearch ? 'text-accent-hover' : 'text-primary',
                  )}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelect();
                  }}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    onRenameStart();
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'F2') {
                      event.preventDefault();
                      event.stopPropagation();
                      onRenameStart();
                    }
                  }}
                  type="button"
                >
                  {layer.name}
                </button>
                <Tooltip content="Rename layer" side="left">
                  <button
                    aria-label={'Rename ' + layer.name}
                    className="focus-ring grid h-5 w-5 shrink-0 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                    onClick={(event) => {
                      event.stopPropagation();
                      onRenameStart();
                    }}
                    type="button"
                  >
                    <Pencil aria-hidden="true" className="h-3 w-3" />
                  </button>
                </Tooltip>
              </div>
            )}
            <div className="mt-0.5 truncate px-1 text-[10px] text-muted">{rowMeta}</div>
          </div>
          {layer.hasMask ? (
            <Tooltip content={maskMeta.tooltip} side="left">
              <button
                aria-label={maskMeta.ariaLabel}
                className={clsx(
                  'focus-ring grid h-8 w-8 place-items-center overflow-hidden rounded border checkerboard',
                  maskActive && 'border-accent shadow-[0_0_0_1px_var(--accent)]',
                  !maskActive && layer.maskEnabled && 'border-border',
                  !layer.maskEnabled && 'border-danger opacity-55',
                )}
                onClick={(event) => {
                  event.stopPropagation();
                  if (event.shiftKey) {
                    onToggleMaskEnabled();
                    return;
                  }

                  onSelectMask();
                }}
                type="button"
              >
                {thumbnail?.mask ? <img alt="" className="h-full w-full object-cover" draggable={false} src={thumbnail.mask} /> : <SquareDashed aria-hidden="true" className="h-4 w-4 text-secondary" />}
              </button>
            </Tooltip>
          ) : (
            <span />
          )}
          {layer.locked ? <Lock aria-hidden="true" className="h-3.5 w-3.5 text-muted" /> : <span />}
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="z-50 min-w-[190px] rounded border border-border bg-panel-raised p-1 text-[12px] text-primary shadow-xl shadow-black/30">
          {contextMenuItems(layer, hasSelection).map((item, index) => {
            if (item.label === '-') {
              return <ContextMenu.Separator className="my-1 h-px bg-border" key={'separator-' + index.toString()} />;
            }

            const action = 'action' in item ? item.action : '';
            const disabled = 'disabled' in item ? item.disabled : false;
            const disabledReason = 'disabledReason' in item ? item.disabledReason : undefined;
            const disabledMeta = dropdownItemDisabledMeta(item.label, disabled, disabledReason);

            return (
              <ContextMenu.Item
                aria-label={disabledMeta.ariaLabel}
                className="focus-ring flex min-h-7 cursor-default select-none items-center justify-between gap-3 rounded px-2 py-1 text-secondary outline-none transition-colors duration-150 ease-pro data-[disabled]:cursor-not-allowed data-[disabled]:opacity-55 data-[highlighted]:bg-hover data-[highlighted]:text-primary"
                disabled={disabled}
                key={item.label}
                onSelect={() => action && onContextAction(layer, action)}
              >
                <span className="min-w-0 truncate">{item.label}</span>
                {disabledMeta.reasonLabel ? (
                  <span className="max-w-[150px] truncate rounded border border-border bg-input px-1.5 py-0.5 text-[10px] leading-none text-muted">
                    {disabledMeta.reasonLabel}
                  </span>
                ) : null}
              </ContextMenu.Item>
            );
          })}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

interface PanelButtonProps {
  disabled?: boolean;
  icon: typeof Plus;
  label: string;
  onClick: () => void;
  tooltip?: string;
}

function PanelButton({ disabled = false, icon: Icon, label, onClick, tooltip }: PanelButtonProps) {
  return (
    <TooltipIconButton disabled={disabled} label={label} onClick={onClick} side="bottom" size="sm" tooltip={tooltip ?? label}>
      <Icon aria-hidden="true" className="h-4 w-4" />
    </TooltipIconButton>
  );
}
