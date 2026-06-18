import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { clsx } from 'clsx';
import { Eye, EyeOff, GripVertical, Layers, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';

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
import type { HistogramData } from '@/model/Histogram';
import type { Layer, LayerStyleType } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { IconButton, NumberInput, Select, Slider, Tooltip } from '@/ui/primitives';

const TONE_CHANNELS: LevelsChannel[] = ['value', 'red', 'green', 'blue'];
const BALANCE_RANGES = ['Shadows', 'Midtones', 'Highlights'];

export function PropertiesPanel() {
  const document = useEditorStore((state) => state.document);
  const activeLayerId = useEditorStore((state) => state.activeLayerId);
  const selectedEffectId = useEditorStore((state) => state.selectedEffectId);
  const bridge = useEditorStore((state) => state.resourceBridge);
  const selectEffect = useEditorStore((state) => state.selectEffect);
  const addEffectToActiveLayer = useEditorStore((state) => state.addEffectToActiveLayer);
  const applyPreset = useEditorStore((state) => state.applyPreset);
  const customPresets = useEditorStore((state) => state.customPresets);
  const saveCurrentLayerAsPreset = useEditorStore((state) => state.saveCurrentLayerAsPreset);
  const deleteCustomPreset = useEditorStore((state) => state.deleteCustomPreset);
  const addAdjustmentLayer = useEditorStore((state) => state.addAdjustmentLayer);
  const toggleEffect = useEditorStore((state) => state.toggleEffect);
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
  const [opSearch, setOpSearch] = useState('');
  const filteredCategories = useMemo(() => {
    const query = opSearch.trim().toLowerCase();

    if (!query) {
      return categories;
    }

    return categories
      .map((group) => ({ ...group, ops: group.ops.filter((op) => op.label.toLowerCase().includes(query)) }))
      .filter((group) => group.ops.length > 0);
  }, [categories, opSearch]);

  useEffect(() => {
    if (!selectedEffectId && activeLayer?.effects[0]) {
      selectEffect(activeLayer.effects[0].id);
    }
  }, [activeLayer, selectEffect, selectedEffectId]);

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

  if (!activeLayer) {
    return (
      <div className="space-y-3 p-3">
        <div className="rounded border border-dashed border-border bg-input px-3 py-5 text-center">
          <SlidersHorizontal aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
          <div className="text-[12px] font-medium text-secondary">Select a layer or adjustment</div>
          <div className="mt-1 text-[11px] text-muted">Properties will appear here.</div>
        </div>
      </div>
    );
  }

  const canAddToLayer = activeLayer.type === 'raster' || activeLayer.type === 'adjustment';

  return (
    <div className="flex min-h-[520px] flex-col gap-3 p-3">
      <div className="rounded border border-border bg-input">
        <div className="flex items-center justify-between border-b border-border bg-panel-raised px-3 py-2">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-primary">{activeLayer.name}</div>
            <div className="text-[10px] uppercase tracking-normal text-muted">{activeLayer.type} effects</div>
          </div>
          <Popover.Root>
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
                className="z-50 w-[260px] rounded border border-border bg-panel-raised p-2 text-[12px] text-primary shadow-xl shadow-black/30"
                sideOffset={6}
              >
                <input
                  className="focus-ring mb-2 h-7 w-full rounded border border-border bg-input px-2 text-[12px] text-primary placeholder:text-muted"
                  onChange={(event) => setOpSearch(event.currentTarget.value)}
                  placeholder="Search filters & adjustments…"
                  value={opSearch}
                />
                <div className="max-h-[420px] space-y-3 overflow-y-auto pr-1">
                  {filteredCategories.length === 0 ? (
                    <div className="px-1 py-3 text-center text-[11px] text-muted">No matches</div>
                  ) : null}
                  {filteredCategories.map((category) => (
                    <div key={category.category}>
                      <div className="mb-1 px-1 text-[10px] uppercase tracking-normal text-muted">{category.category}</div>
                      <div className="space-y-1">
                        {category.ops.map((op) => (
                          <div className="grid grid-cols-[1fr_30px] gap-1" key={op.type}>
                            <Popover.Close asChild>
                              <button
                                className="focus-ring h-7 rounded px-2 text-left text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                                disabled={!canAddToLayer}
                                onClick={() => addEffectToActiveLayer(op.type)}
                                type="button"
                              >
                                {op.label}
                              </button>
                            </Popover.Close>
                            <Tooltip content="Add adjustment layer" side="left">
                              <Popover.Close asChild>
                                <button
                                  className="focus-ring grid h-7 w-7 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                                  onClick={() => addAdjustmentLayer(op.type)}
                                  type="button"
                                >
                                  <Layers aria-hidden="true" className="h-3.5 w-3.5" />
                                </button>
                              </Popover.Close>
                            </Tooltip>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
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
                  onClick={() => deleteCustomPreset(preset.id)}
                  type="button"
                >
                  ×
                </button>
              </span>
            ))}
            <button
              className="focus-ring h-6 rounded border border-dashed border-border px-2 text-[11px] text-muted transition-colors duration-150 ease-pro hover:border-accent hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
              disabled={activeLayer.effects.length === 0}
              onClick={saveCurrentLayerAsPreset}
              title="Save this layer's effect stack as a reusable preset"
              type="button"
            >
              + Save look
            </button>
          </div>
        </div>
        {activeLayer.effects.length === 0 ? (
          <div className="px-3 py-5 text-center text-[12px] text-muted">No adjustment nodes</div>
        ) : (
          <div className="max-h-[210px] overflow-y-auto">
            {activeLayer.effects.map((node) => (
              <EffectRow
                active={selectedNode?.id === node.id}
                dragging={draggingNodeId === node.id}
                key={node.id}
                node={node}
                onDelete={() => deleteEffect(activeLayer.id, node.id)}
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
      ) : (
        <div className="rounded border border-dashed border-border bg-input px-3 py-5 text-center text-[12px] text-muted">
          Select or add an adjustment node
        </div>
      )}

      {activeLayer.text ? <TextEditorSection layer={activeLayer} /> : null}
      {activeLayer.type === 'raster' ? <LayerStylesSection layer={activeLayer} /> : null}
    </div>
  );
}

const TEXT_FONTS = [
  { value: 'Inter, system-ui, sans-serif', label: 'Sans (Inter)' },
  { value: 'Georgia, "Times New Roman", serif', label: 'Serif' },
  { value: '"JetBrains Mono", ui-monospace, monospace', label: 'Mono' },
  { value: 'Impact, "Arial Black", sans-serif', label: 'Display' },
];

const TEXT_ALIGN_OPTIONS = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'right', label: 'Right' },
];

function TextEditorSection({ layer }: { layer: Layer }) {
  const setTextContent = useEditorStore((state) => state.setTextContent);
  const text = layer.text;

  if (!text) {
    return null;
  }

  const update = (partial: Partial<NonNullable<Layer['text']>>) => setTextContent(layer.id, partial);

  return (
    <div className="space-y-2 border-t border-border pt-2">
      <span className="text-[10px] uppercase tracking-normal text-muted">Text</span>
      <textarea
        className="focus-ring h-16 w-full resize-none rounded border border-border bg-input px-2 py-1.5 text-[12px] text-primary"
        onChange={(event) => update({ content: event.currentTarget.value })}
        spellCheck={false}
        value={text.content}
      />
      <div className="grid grid-cols-[64px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Font</span>
        <Select label="Font" onChange={(value) => update({ fontFamily: value })} options={TEXT_FONTS} value={text.fontFamily} />
      </div>
      <div className="grid grid-cols-[64px_1fr_44px] items-center gap-2">
        <span className="text-[11px] text-muted">Size</span>
        <input className="h-1.5 w-full cursor-pointer accent-[var(--accent)]" max={400} min={6} onChange={(event) => update({ fontSize: Number(event.currentTarget.value) })} step={1} type="range" value={text.fontSize} />
        <span className="text-right text-[11px] tabular-nums text-secondary">{Math.round(text.fontSize)}</span>
      </div>
      <div className="grid grid-cols-[64px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Align</span>
        <Select label="Align" onChange={(value) => update({ align: value as NonNullable<Layer['text']>['align'] })} options={TEXT_ALIGN_OPTIONS} value={text.align} />
      </div>
      <div className="grid grid-cols-[64px_1fr] items-center gap-2">
        <span className="text-[11px] text-muted">Color</span>
        <label className="flex h-7 cursor-pointer items-center gap-2 rounded border border-border bg-input px-2">
          <input className="h-4 w-6 cursor-pointer rounded border border-border bg-transparent p-0" onChange={(event) => update({ color: event.currentTarget.value })} type="color" value={text.color} />
          <span className="font-mono text-[11px] uppercase text-secondary">{text.color}</span>
        </label>
      </div>
      <div className="flex gap-1">
        <button
          className={clsx('focus-ring h-7 flex-1 rounded border text-[12px] font-bold transition-colors duration-150 ease-pro', text.bold ? 'border-accent bg-accent-muted text-primary' : 'border-border bg-input text-secondary hover:text-primary')}
          onClick={() => update({ bold: !text.bold })}
          type="button"
        >
          B
        </button>
        <button
          className={clsx('focus-ring h-7 flex-1 rounded border text-[12px] italic transition-colors duration-150 ease-pro', text.italic ? 'border-accent bg-accent-muted text-primary' : 'border-border bg-input text-secondary hover:text-primary')}
          onClick={() => update({ italic: !text.italic })}
          type="button"
        >
          I
        </button>
      </div>
    </div>
  );
}

const STYLE_LABELS: Record<LayerStyleType, string> = {
  'drop-shadow': 'Drop Shadow',
  'inner-shadow': 'Inner Shadow',
  'outer-glow': 'Outer Glow',
  'inner-glow': 'Inner Glow',
  'bevel-emboss': 'Bevel & Emboss',
  stroke: 'Stroke',
  'color-overlay': 'Color Overlay',
  'gradient-overlay': 'Gradient Overlay',
};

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
  const setLayerStyleParam = useEditorStore((state) => state.setLayerStyleParam);
  const deleteLayerStyle = useEditorStore((state) => state.deleteLayerStyle);
  const styles = layer.styles ?? [];
  const types: LayerStyleType[] = ['drop-shadow', 'inner-shadow', 'outer-glow', 'inner-glow', 'bevel-emboss', 'stroke', 'color-overlay', 'gradient-overlay'];

  return (
    <div className="space-y-2 border-t border-border pt-2">
      <div className="flex items-center justify-between">
        <span className="text-[10px] uppercase tracking-normal text-muted">Layer Effects</span>
        <Popover.Root>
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
            <Popover.Content align="end" className="z-50 w-[180px] rounded border border-border bg-panel-raised p-1 text-[12px] text-primary shadow-xl shadow-black/30" sideOffset={6}>
              {types.map((type) => (
                <Popover.Close asChild key={type}>
                  <button
                    className="focus-ring block h-7 w-full rounded px-2 text-left text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                    onClick={() => addLayerStyle(type)}
                    type="button"
                  >
                    {STYLE_LABELS[type]}
                  </button>
                </Popover.Close>
              ))}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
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
      </div>

      {styles.length === 0 ? (
        <div className="rounded border border-dashed border-border bg-input px-3 py-3 text-center text-[11px] text-muted">No layer effects</div>
      ) : (
        styles.map((style) => (
          <div className="rounded border border-border bg-canvas p-2" key={style.id}>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[12px] font-medium text-primary">{STYLE_LABELS[style.type]}</span>
              <div className="flex items-center gap-1">
                <button aria-label="Toggle effect" className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:text-primary" onClick={() => toggleLayerStyle(style.id)} type="button">
                  {style.enabled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                </button>
                <button aria-label="Delete effect" className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:text-danger" onClick={() => deleteLayerStyle(style.id)} type="button">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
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
        ))
      )}
    </div>
  );
}

interface EffectRowProps {
  active: boolean;
  dragging: boolean;
  node: AdjustmentNode;
  onDelete: () => void;
  onDragEnd: () => void;
  onDragOver: (event: React.DragEvent<HTMLElement>) => void;
  onDragStart: (event: React.DragEvent<HTMLElement>) => void;
  onDrop: (event: React.DragEvent<HTMLElement>) => void;
  onSelect: () => void;
  onToggle: () => void;
}

function EffectRow({ active, dragging, node, onDelete, onDragEnd, onDragOver, onDragStart, onDrop, onSelect, onToggle }: EffectRowProps) {
  const definition = getOpDefinition(node.type);
  const VisibilityIcon = node.enabled ? Eye : EyeOff;

  return (
    <div
      className={clsx(
        'grid min-h-[38px] grid-cols-[22px_1fr_28px_28px] items-center gap-1 border-b border-border px-2 py-1.5 last:border-b-0',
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
        <span className="block truncate text-[10px] text-muted">{definition.category}</span>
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
  const opacityPercent = Math.round((node.opacity ?? 1) * 100);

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
