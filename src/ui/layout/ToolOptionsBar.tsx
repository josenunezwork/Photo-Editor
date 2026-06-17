import { useState } from 'react';

import { SlidersHorizontal } from 'lucide-react';

import { type ToolId, useEditorStore } from '@/state/editorStore';
import { NumberInput, Select, Separator, Slider, ToggleGroup } from '@/ui/primitives';

const toolNames: Record<ToolId, string> = {
  move: 'Move',
  marquee: 'Marquee Select',
  lasso: 'Lasso Select',
  wand: 'Magic Wand',
  crop: 'Crop',
  brush: 'Brush',
  pencil: 'Pencil',
  eraser: 'Eraser',
  bucket: 'Bucket Fill',
  gradient: 'Gradient',
  clone: 'Clone',
  text: 'Text',
  picker: 'Color Picker',
  zoom: 'Zoom',
  hand: 'Hand',
};

export function ToolOptionsBar() {
  const activeTool = useEditorStore((state) => state.activeTool);
  const [mode, setMode] = useState('normal');
  const [strength, setStrength] = useState(72);
  const [selectionMode, setSelectionMode] = useState('replace');

  return (
    <section className="flex h-optionsbar min-w-0 items-center gap-3 border-b border-strong bg-panel-raised px-3">
      <div className="flex min-w-[150px] items-center gap-2">
        <SlidersHorizontal aria-hidden="true" className="h-4 w-4 text-accent" />
        <span className="text-[12px] font-medium text-primary">{toolNames[activeTool]}</span>
        <span className="rounded border border-border bg-input px-1.5 py-0.5 text-[10px] uppercase tracking-[0.08em] text-muted">
          Options
        </span>
      </div>
      <Separator orientation="vertical" />
      <div className="flex w-[154px] items-center gap-2">
        <span className="text-[11px] text-muted">Mode</span>
        <div className="min-w-0 flex-1">
          <Select
            label="Tool blend mode"
            onChange={setMode}
            options={[
              { value: 'normal', label: 'Normal' },
              { value: 'multiply', label: 'Multiply' },
              { value: 'screen', label: 'Screen' },
            ]}
            value={mode}
          />
        </div>
      </div>
      <div className="flex w-[180px] items-center gap-2">
        <span className="w-12 text-[11px] text-muted">Opacity</span>
        <Slider label="Tool opacity" onChange={setStrength} value={strength} />
        <span className="numeric w-8 text-right text-[11px] text-secondary">{strength}%</span>
      </div>
      <ToggleGroup
        items={[
          { value: 'replace', label: 'New' },
          { value: 'add', label: 'Add' },
          { value: 'subtract', label: 'Sub' },
        ]}
        label="Selection mode"
        onValueChange={setSelectionMode}
        value={selectionMode}
      />
      <div className="ml-auto grid grid-cols-2 gap-2">
        <NumberInput label="Size" min={1} value={48} readOnly />
        <NumberInput label="Hard" min={0} max={100} value={80} readOnly />
      </div>
    </section>
  );
}

