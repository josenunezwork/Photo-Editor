import { useState } from 'react';

import { Copy, Eye, FolderPlus, ImagePlus, Lock, Plus, SquareDashed, Trash2 } from 'lucide-react';

import { IconButton, Select, Slider, Tooltip } from '@/ui/primitives';

const blendOptions = [
  { value: 'normal', label: 'Normal' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'screen', label: 'Screen' },
  { value: 'overlay', label: 'Overlay' },
  { value: 'soft-light', label: 'Soft Light' },
];

const layers = [
  { name: 'Highlights adjustment', kind: 'Adjustment', color: '#7dd3fc', selected: true, locked: false },
  { name: 'Retouch layer', kind: 'Pixels', color: '#f0abfc', selected: false, locked: false },
  { name: 'Background', kind: 'Pixels', color: '#94a3b8', selected: false, locked: true },
];

export function LayersPanel() {
  const [blendMode, setBlendMode] = useState('normal');
  const [opacity, setOpacity] = useState(86);

  return (
    <div className="space-y-3 p-3">
      <div className="grid grid-cols-[1fr_92px] gap-2">
        <Select label="Layer blend mode" onChange={setBlendMode} options={blendOptions} value={blendMode} />
        <div className="flex items-center gap-2 rounded border border-border bg-input px-2">
          <Slider label="Layer opacity" onChange={setOpacity} value={opacity} />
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
              <IconButton label={action.label} size="sm">
                <Icon aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            </Tooltip>
          );
        })}
      </div>

      <div className="overflow-hidden rounded border border-border bg-input">
        {layers.map((layer) => (
          <div
            className={layer.selected ? 'grid grid-cols-[24px_36px_1fr_22px] items-center gap-2 border-b border-border bg-active px-2 py-2 last:border-b-0' : 'grid grid-cols-[24px_36px_1fr_22px] items-center gap-2 border-b border-border px-2 py-2 transition-colors duration-150 ease-pro last:border-b-0 hover:bg-hover'}
            key={layer.name}
          >
            <Eye aria-hidden="true" className="h-4 w-4 text-secondary" />
            <div className="grid h-8 w-8 place-items-center rounded border border-border checkerboard">
              <div className="h-5 w-5 rounded-sm border border-strong" style={{ backgroundColor: layer.color }} />
            </div>
            <div className="min-w-0">
              <div className="truncate text-[12px] font-medium text-primary">{layer.name}</div>
              <div className="mt-0.5 flex items-center gap-1 text-[10px] text-muted">
                <ImagePlus aria-hidden="true" className="h-3 w-3" />
                <span>{layer.kind}</span>
              </div>
            </div>
            {layer.locked ? <Lock aria-hidden="true" className="h-3.5 w-3.5 text-muted" /> : <span />}
          </div>
        ))}
      </div>
    </div>
  );
}

