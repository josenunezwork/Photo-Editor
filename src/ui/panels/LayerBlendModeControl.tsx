import { useMemo } from 'react';

import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { BlendMode } from '@/model/types';
import { blendModeOptionGroupsForLayerType } from '@/lib/shell/blendModeOptions';
import type { SmallPhotoVariant } from '@/lib/shell/smallPhotoPictures';
import { layerPanelHeaderControlMeta } from '@/lib/layer/layerPanelMeta';
import { normalizeLayerOperationIds, useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Select, type SelectOptionGroup } from '@/ui/primitives/Select';
import { BlendModePicture, blendPictureFrame, blendPictureTile, layerHasBackdrop } from './layerBlendPictures';
import { LAYER_BLEND_MODE_WORKFLOW_COPY as COPY, MIXED_BLEND_MODE_VALUE } from './layerBlendModeWorkflowCopy';
import { useSmallPhotoPictures } from './adjust/useSmallPhotoPictures';
import { useLayerBlendModeWorkflow } from './useLayerBlendModeWorkflow';

interface Props {
  document: Document | null;
  activeLayer: Layer | null;
  selectedLayerIds: readonly string[];
  filterKey: string;
}

export function LayerBlendModeControl({ document, activeLayer, selectedLayerIds, filterKey }: Props) {
  const actions = useCanvasActions();
  const workflow = useLayerBlendModeWorkflow(actions, filterKey);
  const targets = useMemo(() => {
    if (!document || !activeLayer) return [];
    const ids = new Set(normalizeLayerOperationIds(document, selectedLayerIds, 'property'));
    return document.layers.filter((layer) => ids.has(layer.id));
  }, [document, activeLayer, selectedLayerIds]);
  const editable = targets.length > 0 && targets.every((layer) => layer.type !== 'adjustment');
  const groupsOnly = targets.length > 0 && targets.every((layer) => layer.type === 'group');
  const mixed = targets.some((layer) => layer.blendMode !== targets[0]?.blendMode);
  const groups = useMemo<SelectOptionGroup[]>(() => [
    ...(mixed ? [{ label: COPY.selection, options: [{ label: COPY.mixed, value: MIXED_BLEND_MODE_VALUE, disabled: true }] }] : []),
    ...blendModeOptionGroupsForLayerType(activeLayer?.type ?? null)
      .map((group) => ({ ...group, options: groupsOnly ? group.options : group.options.filter((option) => option.value !== 'pass-through') }))
      .filter((group) => group.options.length > 0),
  ], [activeLayer?.type, mixed, groupsOnly]);
  const alone = document !== null && editable && !targets.some((layer) => layerHasBackdrop(document, layer));
  const pictured = document !== null && editable && !alone && Boolean(actions?.smallPhotoSource);
  // Strings, so the variants keep their identity (and their pictures) while the layers and modes on offer are the same.
  const targetKey = targets.map((layer) => layer.id).join('\n');
  const modeKey = groups.flatMap((group) => group.options.filter((option) => !option.disabled).map((option) => option.value)).join('\n');
  const chosen = activeLayer?.blendMode ?? 'normal';
  const variants = useMemo(() => {
    const modes = modeKey.split('\n');
    // The list opens scrolled to the chosen mode, so the rows round it are drawn first.
    const start = Math.max(0, modes.indexOf(chosen) - 12);
    return [...modes.slice(start), ...modes.slice(0, start)].map((value): SmallPhotoVariant =>
      ({ key: value, kind: 'blend', mode: value as BlendMode, layerIds: targetKey.split('\n') }));
  }, [chosen, modeKey, targetKey]);
  const frame = useMemo(() => document && blendPictureFrame(document, targets.length === 1 ? targets[0]! : null), [document, targets]);
  const shelf = useSmallPhotoPictures({
    enabled: pictured && workflow.open, document, layerId: activeLayer?.id, variants,
    readSource: actions?.smallPhotoSource, tile: document && frame ? blendPictureTile(document, frame) : { width: 1, height: 1 },
  });
  const rows = useMemo(() => {
    if (!pictured || !document || !frame) return groups;
    let index = 0;
    return groups.map((group) => ({ ...group, options: group.options.map((option) => option.disabled ? option : ({ ...option,
      picture: <BlendModePicture documentWidth={document.width} frame={frame} index={index++} mode={option.value} shelf={shelf} /> })) }));
  }, [document, frame, groups, pictured, shelf]);
  const mode = (value: string): BlendMode | null => groups.some((group) => group.options.some((option) => !option.disabled && option.value === value))
    ? value as BlendMode : null;
  const meta = layerPanelHeaderControlMeta('blend-mode', activeLayer);
  return <div className="min-w-0" data-layer-blend-mode-control="true"
    onKeyDownCapture={(event) => {
      if (!event.nativeEvent.isComposing && event.keyCode !== 229) return;
      event.stopPropagation();
      if (event.key === 'Enter' || event.key === ' ') event.preventDefault();
    }}>
    <Select className="w-full" contentClassName="!min-w-[272px]" disabled={!activeLayer || !editable} groups={rows}
      note={alone ? targets.some((layer) => layer.parentId) ? COPY.aloneInGroup : COPY.alone : undefined}
      label={targets.length > 1 ? COPY.label(targets.length) : meta.ariaLabel}
      tooltip={targets.length > 1 ? editable ? COPY.tooltip(targets.length) : COPY.unavailable : meta.tooltip}
      value={mixed ? MIXED_BLEND_MODE_VALUE : activeLayer?.blendMode ?? 'normal'}
      open={workflow.open} onOpenChange={(open) => {
        const state = useEditorStore.getState();
        if (open && (state.document !== document || state.selectedLayerIds !== selectedLayerIds)) return;
        workflow.onOpenChange(open);
      }} triggerRef={workflow.triggerRef}
      onChange={(value) => { const next = mode(value); if (next) workflow.apply(next); }}
      preview={actions && editable ? { description: COPY.preview,
        onChange: (value) => { if (value === null) workflow.preview(null); else { const next = mode(value); if (next) workflow.preview(next); } },
      } : undefined} />
    <span className="sr-only" aria-live="polite" aria-atomic="true">{workflow.message}</span>
  </div>;
}
