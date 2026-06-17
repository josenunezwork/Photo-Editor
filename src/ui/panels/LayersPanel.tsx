import { Copy, Eye, EyeOff, FolderPlus, ImagePlus, Lock, Plus, SquareDashed, Trash2 } from 'lucide-react';

import type { BlendMode } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { IconButton, Select, Slider, Tooltip } from '@/ui/primitives';

const blendOptions: Array<{ value: BlendMode; label: string }> = [
  { value: 'normal', label: 'Normal' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'screen', label: 'Screen' },
  { value: 'overlay', label: 'Overlay' },
  { value: 'darken', label: 'Darken' },
  { value: 'lighten', label: 'Lighten' },
  { value: 'color-dodge', label: 'Color Dodge' },
  { value: 'color-burn', label: 'Color Burn' },
  { value: 'hard-light', label: 'Hard Light' },
  { value: 'soft-light', label: 'Soft Light' },
  { value: 'difference', label: 'Difference' },
  { value: 'exclusion', label: 'Exclusion' },
  { value: 'hue', label: 'Hue' },
  { value: 'saturation', label: 'Saturation' },
  { value: 'color', label: 'Color' },
  { value: 'luminosity', label: 'Luminosity' },
  { value: 'addition', label: 'Addition' },
  { value: 'subtract', label: 'Subtract' },
  { value: 'grain-extract', label: 'Grain Extract' },
  { value: 'grain-merge', label: 'Grain Merge' },
  { value: 'divide', label: 'Divide' },
];

export function LayersPanel() {
  const document = useEditorStore((state) => state.document);
  const activeLayerId = useEditorStore((state) => state.activeLayerId);
  const setActiveLayer = useEditorStore((state) => state.setActiveLayer);
  const activeLayer = document?.layers.find((layer) => layer.id === activeLayerId) ?? null;
  const opacity = Math.round((activeLayer?.opacity ?? 1) * 100);
  const layers = document ? [...document.layers].reverse() : [];

  return (
    <div className="space-y-3 p-3">
      <div className="grid grid-cols-[1fr_92px] gap-2">
        <Select
          label="Layer blend mode"
          options={blendOptions}
          value={activeLayer?.blendMode ?? 'normal'}
        />
        <div className="flex items-center gap-2 rounded border border-border bg-input px-2">
          <Slider label="Layer opacity" value={opacity} />
          <span className="numeric w-8 text-right text-[11px] text-secondary">{opacity}%</span>
        </div>
      </div>

      <div className="flex items-center gap-1 rounded border border-border bg-input p-1">
        {[
          { label: 'Add layer', icon: Plus },
          { label: 'Add group', icon: FolderPlus },
          { label: 'Add mask', icon: SquareDashed },
          { label: 'Duplicate layer', icon: Copy },
          { label: 'Delete layer', icon: Trash2 },
        ].map((action) => {
          const Icon = action.icon;

          return (
            <Tooltip content={action.label} key={action.label} side="bottom">
              <IconButton disabled label={action.label} size="sm">
                <Icon aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            </Tooltip>
          );
        })}
      </div>

      <div className="overflow-hidden rounded border border-border bg-input">
        {layers.length === 0 ? (
          <div className="px-3 py-5 text-center text-[12px] text-muted">No layers</div>
        ) : (
          layers.map((layer) => {
            const selected = layer.id === activeLayerId;
            const VisibilityIcon = layer.visible ? Eye : EyeOff;

            return (
              <button
                className={
                  selected
                    ? 'grid w-full grid-cols-[24px_36px_1fr_22px] items-center gap-2 border-b border-border bg-active px-2 py-2 text-left last:border-b-0'
                    : 'grid w-full grid-cols-[24px_36px_1fr_22px] items-center gap-2 border-b border-border px-2 py-2 text-left transition-colors duration-150 ease-pro last:border-b-0 hover:bg-hover'
                }
                key={layer.id}
                onClick={() => setActiveLayer(layer.id)}
                type="button"
              >
                <VisibilityIcon aria-hidden="true" className="h-4 w-4 text-secondary" />
                <div className="grid h-8 w-8 place-items-center rounded border border-border checkerboard">
                  <div className="h-5 w-5 rounded-sm border border-strong bg-accent-muted" />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[12px] font-medium text-primary">{layer.name}</div>
                  <div className="mt-0.5 flex items-center gap-1 text-[10px] text-muted">
                    <ImagePlus aria-hidden="true" className="h-3 w-3" />
                    <span>{layer.type === 'raster' ? `${layer.size.w} x ${layer.size.h}` : layer.type}</span>
                  </div>
                </div>
                {layer.locked ? <Lock aria-hidden="true" className="h-3.5 w-3.5 text-muted" /> : <span />}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
