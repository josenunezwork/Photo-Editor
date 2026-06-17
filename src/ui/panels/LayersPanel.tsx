import { useMemo, useState, type DragEvent, type KeyboardEvent } from 'react';

import * as ContextMenu from '@radix-ui/react-context-menu';
import { clsx } from 'clsx';
import {
  ArrowDown,
  ArrowUp,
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
  Plus,
  SquareDashed,
  Trash2,
  Unlock,
} from 'lucide-react';

import { BLEND_MODE_GROUPS, LEGACY_BLEND_MODE_GROUPS } from '@/engine/blendModes';
import {
  flattenLayerTreeTopDown,
  getLayerDepth,
  type Document,
} from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { BlendMode } from '@/model/types';
import { useEditorStore, type LayerDropPosition } from '@/state/editorStore';
import { IconButton, NumberInput, Select, Slider, Tooltip, type SelectOptionGroup } from '@/ui/primitives';

interface DropIndicator {
  layerId: string;
  position: LayerDropPosition;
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
  return Math.round((layer?.opacity ?? 1) * 100);
}

function dropPosition(event: DragEvent<HTMLElement>, layer: Layer): LayerDropPosition {
  const rect = event.currentTarget.getBoundingClientRect();
  const y = event.clientY - rect.top;

  if (layer.type === 'group' && event.clientX - rect.left > 52 && y > rect.height * 0.28 && y < rect.height * 0.72) {
    return 'inside';
  }

  return y < rect.height / 2 ? 'above' : 'below';
}

function contextMenuItems(layer: Layer) {
  return [
    { label: 'Duplicate', action: 'duplicate' },
    { label: 'Delete', action: 'delete' },
    { label: '-' },
    { label: layer.locked ? 'Unlock' : 'Lock', action: 'lock' },
    { label: layer.visible ? 'Hide' : 'Show', action: 'visibility' },
    { label: '-' },
    { label: 'Add white mask', action: 'mask-white' },
    { label: 'Add black mask', action: 'mask-black' },
    { label: 'Mask from selection', action: 'mask-selection' },
    { label: layer.maskEnabled ? 'Disable mask' : 'Enable mask', action: 'mask-toggle', disabled: !layer.hasMask },
    { label: 'Apply mask', action: 'mask-apply', disabled: !layer.hasMask || layer.type !== 'raster' },
    { label: 'Delete mask', action: 'mask-delete', disabled: !layer.hasMask },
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
  const reorderLayer = useEditorStore((state) => state.reorderLayer);
  const setLayerVisibility = useEditorStore((state) => state.setLayerVisibility);
  const setLayerLocked = useEditorStore((state) => state.setLayerLocked);
  const setLayerName = useEditorStore((state) => state.setLayerName);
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
  const [draggingLayerId, setDraggingLayerId] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null);
  const blendGroups = useMemo(buildBlendGroups, []);
  const activeLayer = document?.layers.find((layer) => layer.id === activeLayerId) ?? null;
  const layers = document ? flattenLayerTreeTopDown(document) : [];
  const opacity = opacityPercent(activeLayer);

  const commitRename = (layerId: string) => {
    setLayerName(layerId, renameValue);
    setRenamingLayerId(null);
  };

  const runContextAction = (layer: Layer, action: string) => {
    setActiveLayer(layer.id);

    if (action === 'duplicate') duplicateActiveLayer();
    if (action === 'delete') deleteActiveLayer();
    if (action === 'lock') setLayerLocked(layer.id, !layer.locked);
    if (action === 'visibility') setLayerVisibility(layer.id, !layer.visible);
    if (action === 'mask-white') addLayerMask('white');
    if (action === 'mask-black') addLayerMask('black');
    if (action === 'mask-selection') addLayerMask('selection');
    if (action === 'mask-toggle') toggleLayerMaskEnabled(layer.id);
    if (action === 'mask-apply') applyLayerMask(layer.id);
    if (action === 'mask-delete') deleteLayerMask(layer.id);
    if (action === 'group') groupActiveLayer();
    if (action === 'ungroup') ungroupLayer(layer.id);
  };

  return (
    <div className="flex min-h-[420px] flex-col gap-2 p-3">
      <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-2">
        <Select
          groups={blendGroups}
          label="Layer blend mode"
          onChange={(value) => {
            if (activeLayer) {
              setLayerBlendMode(activeLayer.id, value as BlendMode);
            }
          }}
          value={activeLayer?.blendMode ?? 'normal'}
        />
        <div
          className="flex items-center gap-2 rounded border border-border bg-input px-2"
          onPointerDown={() => {
            if (activeLayer) {
              beginLayerOpacityChange(activeLayer.id);
            }
          }}
        >
          <Slider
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
            value={opacity}
          />
          <span className="numeric w-8 text-right text-[11px] text-secondary">{opacity}%</span>
        </div>
      </div>

      <div className="grid grid-cols-[1fr_76px] gap-2">
        <div className="flex items-center gap-1 rounded border border-border bg-input px-2 py-1 text-[11px] text-muted">
          <span className="mr-1">Lock</span>
          <Tooltip content={activeLayer?.locked ? 'Unlock layer' : 'Lock layer'} side="bottom">
            <IconButton
              active={activeLayer?.locked ?? false}
              disabled={!activeLayer}
              label={activeLayer?.locked ? 'Unlock layer' : 'Lock layer'}
              onClick={() => activeLayer && setLayerLocked(activeLayer.id, !activeLayer.locked)}
              size="sm"
            >
              {activeLayer?.locked ? <Lock aria-hidden="true" className="h-3.5 w-3.5" /> : <Unlock aria-hidden="true" className="h-3.5 w-3.5" />}
            </IconButton>
          </Tooltip>
          <span className="ml-auto truncate">{activeLayer ? activeLayer.name : 'No layer'}</span>
        </div>
        <NumberInput
          className="h-7"
          label="Op"
          max={100}
          min={0}
          onChange={(event) => activeLayer && setLayerOpacity(activeLayer.id, Number(event.currentTarget.value) / 100)}
          value={opacity}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-hidden rounded border border-border bg-input">
        {layers.length === 0 || !document ? (
          <div className="px-3 py-5 text-center text-[12px] text-muted">No layers</div>
        ) : (
          <div className="max-h-[420px] overflow-y-auto">
            {layers.map((layer) => (
              <LayerRow
                active={layer.id === activeLayerId}
                document={document}
                dragging={draggingLayerId === layer.id}
                dropIndicator={dropIndicator?.layerId === layer.id ? dropIndicator.position : null}
                key={layer.id}
                layer={layer}
                onContextAction={runContextAction}
                onDragEnd={() => {
                  setDraggingLayerId(null);
                  setDropIndicator(null);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDropIndicator({ layerId: layer.id, position: dropPosition(event, layer) });
                }}
                onDragStart={(event) => {
                  setDraggingLayerId(layer.id);
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', layer.id);
                }}
                onDrop={(event) => {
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
                    commitRename(layer.id);
                  }

                  if (event.key === 'Escape') {
                    setRenamingLayerId(null);
                  }
                }}
                onRenameStart={() => {
                  setRenamingLayerId(layer.id);
                  setRenameValue(layer.name);
                }}
                onRenameValueChange={setRenameValue}
                onSelect={() => setActiveLayer(layer.id)}
                onSelectMask={() => {
                  setActiveLayer(layer.id);
                  setActiveEditTarget({ kind: 'mask', layerId: layer.id });
                }}
                onToggleCollapse={() => toggleGroupCollapsed(layer.id)}
                maskActive={activeEditTarget?.kind === 'mask' && activeEditTarget.layerId === layer.id}
                onToggleVisibility={() => setLayerVisibility(layer.id, !layer.visible)}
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
          <PanelButton disabled={!document} icon={Plus} label="Add layer" onClick={addLayer} />
          <PanelButton disabled={!document} icon={FolderPlus} label="Add group" onClick={addGroup} />
          <PanelButton disabled={!activeLayer} icon={SquareDashed} label="Add white mask" onClick={() => addLayerMask('white')} />
          <PanelButton disabled={!activeLayer} icon={Copy} label="Duplicate layer" onClick={duplicateActiveLayer} />
          <PanelButton disabled={!activeLayer} icon={Trash2} label="Delete layer" onClick={deleteActiveLayer} />
        </div>
        <div className="flex items-center gap-1">
          <PanelButton disabled={!activeLayer} icon={ArrowDown} label="Move layer down" onClick={() => moveActiveLayer(-1)} />
          <PanelButton disabled={!activeLayer} icon={ArrowUp} label="Move layer up" onClick={() => moveActiveLayer(1)} />
        </div>
      </div>
    </div>
  );
}

interface LayerRowProps {
  active: boolean;
  document: Document;
  dragging: boolean;
  dropIndicator: LayerDropPosition | null;
  layer: Layer;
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
  onSelectMask: () => void;
  onToggleCollapse: () => void;
  onToggleVisibility: () => void;
  maskActive: boolean;
}

function LayerRow({
  active,
  document,
  dragging,
  dropIndicator,
  layer,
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
  onSelectMask,
  onToggleCollapse,
  onToggleVisibility,
  maskActive,
}: LayerRowProps) {
  const depth = getLayerDepth(document, layer);
  const VisibilityIcon = layer.visible ? Eye : EyeOff;
  const FolderIcon = layer.collapsed ? Folder : FolderOpen;
  const Chevron = layer.collapsed ? ChevronRight : ChevronDown;

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          className={clsx(
            'relative grid min-h-[48px] grid-cols-[22px_34px_minmax(0,1fr)_34px_18px] items-center gap-2 border-b border-border px-2 py-1.5 text-left last:border-b-0',
            'transition-colors duration-150 ease-pro hover:bg-hover',
            active && 'bg-active text-primary shadow-[inset_2px_0_0_var(--accent)]',
            dragging && 'opacity-45',
          )}
          draggable
          onClick={onSelect}
          onDragEnd={onDragEnd}
          onDragOver={onDragOver}
          onDragStart={onDragStart}
          onDrop={onDrop}
          style={{ paddingLeft: 8 + depth * 14 }}
        >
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
          <button
            className="focus-ring grid h-6 w-6 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={(event) => {
              event.stopPropagation();
              onToggleVisibility();
            }}
            type="button"
          >
            <VisibilityIcon aria-hidden="true" className="h-4 w-4" />
          </button>
          <div className="grid h-8 w-8 place-items-center overflow-hidden rounded border border-border checkerboard">
            {layer.type === 'group' ? (
              <FolderIcon aria-hidden="true" className="h-4 w-4 text-accent-hover" />
            ) : thumbnail?.layer ? (
              <img alt="" className="h-full w-full object-cover" draggable={false} src={thumbnail.layer} />
            ) : (
              <ImagePlus aria-hidden="true" className="h-4 w-4 text-accent-muted" />
            )}
          </div>
          <div className="min-w-0">
            {renaming ? (
              <input
                autoFocus
                className="focus-ring h-6 w-full rounded border border-accent bg-input px-1.5 text-[12px] text-primary"
                onBlur={() => onRenameCommit(layer.id)}
                onChange={(event) => onRenameValueChange(event.currentTarget.value)}
                onClick={(event) => event.stopPropagation()}
                onKeyDown={onRenameKeyDown}
                value={renameValue}
              />
            ) : (
              <button
                className="focus-ring block min-w-0 max-w-full truncate rounded px-1 text-left text-[12px] font-medium text-primary"
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  onRenameStart();
                }}
                type="button"
              >
                {layer.type === 'group' ? (
                  <span
                    className="mr-1 inline-flex rounded align-[-2px] hover:bg-hover"
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggleCollapse();
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.stopPropagation();
                        onToggleCollapse();
                      }
                    }}
                    role="button"
                    tabIndex={0}
                  >
                    <Chevron aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
                  </span>
                ) : null}
                {layer.name}
              </button>
            )}
            <div className="mt-0.5 truncate px-1 text-[10px] text-muted">
              {layer.type === 'group' ? 'Group' : Math.round(layer.opacity * 100).toString() + '% - ' + layer.blendMode}
            </div>
          </div>
          {layer.hasMask ? (
            <button
              className={clsx(
                'focus-ring grid h-8 w-8 place-items-center overflow-hidden rounded border checkerboard',
                maskActive && 'border-accent shadow-[0_0_0_1px_var(--accent)]',
                !maskActive && layer.maskEnabled && 'border-border',
                !layer.maskEnabled && 'border-danger opacity-55',
              )}
              onClick={(event) => {
                event.stopPropagation();
                onSelectMask();
              }}
              type="button"
            >
              {thumbnail?.mask ? <img alt="" className="h-full w-full object-cover" draggable={false} src={thumbnail.mask} /> : <SquareDashed aria-hidden="true" className="h-4 w-4 text-secondary" />}
            </button>
          ) : (
            <span />
          )}
          {layer.locked ? <Lock aria-hidden="true" className="h-3.5 w-3.5 text-muted" /> : <span />}
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="z-50 min-w-[190px] rounded border border-border bg-panel-raised p-1 text-[12px] text-primary shadow-xl shadow-black/30">
          {contextMenuItems(layer).map((item, index) =>
            item.label === '-' ? (
              <ContextMenu.Separator className="my-1 h-px bg-border" key={'separator-' + index.toString()} />
            ) : (
              <ContextMenu.Item
                className="focus-ring flex h-7 cursor-default select-none items-center rounded px-2 text-secondary outline-none transition-colors duration-150 ease-pro data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-hover data-[highlighted]:text-primary"
                disabled={'disabled' in item ? item.disabled : false}
                key={item.label}
                onSelect={() => onContextAction(layer, item.action)}
              >
                {item.label}
              </ContextMenu.Item>
            ),
          )}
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
}

function PanelButton({ disabled = false, icon: Icon, label, onClick }: PanelButtonProps) {
  return (
    <Tooltip content={label} side="bottom">
      <IconButton disabled={disabled} label={label} onClick={onClick} size="sm">
        <Icon aria-hidden="true" className="h-4 w-4" />
      </IconButton>
    </Tooltip>
  );
}
