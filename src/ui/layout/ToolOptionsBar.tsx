import { SlidersHorizontal } from 'lucide-react';

import type { BlendMode } from '@/model/types';
import type { SelectionCombineMode } from '@/model/Selection';
import type { SelectCriterion } from '@/tools/select/fuzzy';
import type { GradientBlendSpace, GradientColorMode, GradientShape } from '@/tools/paint/gradient';
import { type LassoMode, type MarqueeShape, type ToolId, useEditorStore } from '@/state/editorStore';
import { NumberInput, Select, Separator, Slider, ToggleGroup } from '@/ui/primitives';

const toolNames: Record<ToolId, string> = {
  move: 'Move',
  transform: 'Free Transform',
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

const criteria = [
  { value: 'composite', label: 'Composite' },
  { value: 'red', label: 'R' },
  { value: 'green', label: 'G' },
  { value: 'blue', label: 'B' },
  { value: 'hue', label: 'H' },
  { value: 'saturation', label: 'S' },
  { value: 'value', label: 'V' },
];

export function ToolOptionsBar() {
  const activeTool = useEditorStore((state) => state.activeTool);
  const options = useEditorStore((state) => state.toolOptions);
  const updateToolOptions = useEditorStore((state) => state.updateToolOptions);
  const isSelectionTool = activeTool === 'marquee' || activeTool === 'lasso' || activeTool === 'wand';
  const isPaintTool = activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser';

  return (
    <section className="flex h-optionsbar min-w-0 items-center gap-3 overflow-x-auto border-b border-strong bg-panel-raised px-3">
      <div className="flex min-w-[150px] items-center gap-2">
        <SlidersHorizontal aria-hidden="true" className="h-4 w-4 text-accent" />
        <span className="text-[12px] font-medium text-primary">{toolNames[activeTool]}</span>
        <span className="rounded border border-border bg-input px-1.5 py-0.5 text-[10px] uppercase tracking-normal text-muted">
          Options
        </span>
      </div>
      <Separator orientation="vertical" />

      {isSelectionTool ? (
        <>
          <ToggleGroup
            items={[
              { value: 'replace', label: 'New' },
              { value: 'add', label: 'Add' },
              { value: 'subtract', label: 'Sub' },
              { value: 'intersect', label: 'Int' },
            ]}
            label="Selection mode"
            onValueChange={(value) => updateToolOptions({ selectionMode: value as SelectionCombineMode })}
            value={options.selectionMode}
          />
          {activeTool === 'marquee' ? (
            <ToggleGroup
              items={[
                { value: 'rectangle', label: 'Rect' },
                { value: 'ellipse', label: 'Ellipse' },
              ]}
              label="Marquee shape"
              onValueChange={(value) => updateToolOptions({ marqueeShape: value as MarqueeShape })}
              value={options.marqueeShape}
            />
          ) : null}
          {activeTool === 'lasso' ? (
            <ToggleGroup
              items={[
                { value: 'freehand', label: 'Free' },
                { value: 'polygon', label: 'Poly' },
              ]}
              label="Lasso mode"
              onValueChange={(value) => updateToolOptions({ lassoMode: value as LassoMode })}
              value={options.lassoMode}
            />
          ) : null}
          {activeTool === 'wand' ? (
            <>
              <CompactNumber
                label="Thr"
                max={255}
                min={0}
                onValue={(wandThreshold) => updateToolOptions({ wandThreshold })}
                value={options.wandThreshold}
              />
              <div className="w-[124px]">
                <Select
                  label="Select by"
                  onChange={(value) => updateToolOptions({ wandCriterion: value as SelectCriterion })}
                  options={criteria}
                  value={options.wandCriterion}
                />
              </div>
              <ToggleGroup
                items={[
                  { value: 'on', label: 'Contig' },
                  { value: 'off', label: 'All' },
                ]}
                label="Contiguous"
                onValueChange={(value) => updateToolOptions({ wandContiguous: value === 'on' })}
                value={options.wandContiguous ? 'on' : 'off'}
              />
              <ToggleGroup
                items={[
                  { value: 'on', label: 'Merged' },
                  { value: 'off', label: 'Layer' },
                ]}
                label="Sample merged"
                onValueChange={(value) => updateToolOptions({ wandSampleMerged: value === 'on' })}
                value={options.wandSampleMerged ? 'on' : 'off'}
              />
              <CompactNumber
                label="Fea"
                max={256}
                min={0}
                onValue={(wandFeather) => updateToolOptions({ wandFeather })}
                value={options.wandFeather}
              />
            </>
          ) : null}
        </>
      ) : null}

      {isPaintTool ? (
        <>
          <div className="flex w-[154px] items-center gap-2">
            <span className="text-[11px] text-muted">Mode</span>
            <div className="min-w-0 flex-1">
              <Select
                label="Tool blend mode"
                onChange={(value) => updateToolOptions({ paintBlendMode: value as BlendMode })}
                options={[
                  { value: 'normal', label: 'Normal' },
                  { value: 'multiply', label: 'Multiply' },
                  { value: 'screen', label: 'Screen' },
                ]}
                value={options.paintBlendMode}
              />
            </div>
          </div>
          <SliderField label="Size" value={options.brushSize} min={1} max={256} onChange={(brushSize) => updateToolOptions({ brushSize })} />
          <SliderField label="Hard" value={options.brushHardness} onChange={(brushHardness) => updateToolOptions({ brushHardness })} />
          <SliderField label="Opac" value={options.brushOpacity} onChange={(brushOpacity) => updateToolOptions({ brushOpacity })} />
          <SliderField label="Flow" value={options.brushFlow} onChange={(brushFlow) => updateToolOptions({ brushFlow })} />
          <CompactNumber
            label="Spc"
            max={200}
            min={1}
            onValue={(brushSpacing) => updateToolOptions({ brushSpacing })}
            value={options.brushSpacing}
          />
        </>
      ) : null}

      {activeTool === 'bucket' ? (
        <>
          <CompactNumber
            label="Thr"
            max={255}
            min={0}
            onValue={(bucketThreshold) => updateToolOptions({ bucketThreshold })}
            value={options.bucketThreshold}
          />
          <div className="w-[124px]">
            <Select
              label="Fill by"
              onChange={(value) => updateToolOptions({ bucketCriterion: value as SelectCriterion })}
              options={criteria}
              value={options.bucketCriterion}
            />
          </div>
          <ToggleGroup
            items={[
              { value: 'on', label: 'Contig' },
              { value: 'off', label: 'Similar' },
            ]}
            label="Contiguous fill"
            onValueChange={(value) => updateToolOptions({ bucketContiguous: value === 'on' })}
            value={options.bucketContiguous ? 'on' : 'off'}
          />
          <ToggleGroup
            items={[
              { value: 'on', label: 'Merged' },
              { value: 'off', label: 'Layer' },
            ]}
            label="Sample merged"
            onValueChange={(value) => updateToolOptions({ bucketSampleMerged: value === 'on' })}
            value={options.bucketSampleMerged ? 'on' : 'off'}
          />
        </>
      ) : null}

      {activeTool === 'gradient' ? (
        <>
          <div className="w-[132px]">
            <Select
              label="Gradient shape"
              onChange={(value) => updateToolOptions({ gradientShape: value as GradientShape })}
              options={[
                { value: 'linear', label: 'Linear' },
                { value: 'radial', label: 'Radial' },
                { value: 'conical', label: 'Conical' },
                { value: 'reflected', label: 'Reflected' },
              ]}
              value={options.gradientShape}
            />
          </div>
          <div className="w-[142px]">
            <Select
              label="Gradient color"
              onChange={(value) => updateToolOptions({ gradientColorMode: value as GradientColorMode })}
              options={[
                { value: 'fg-bg', label: 'FG to BG' },
                { value: 'fg-transparent', label: 'FG to transparent' },
              ]}
              value={options.gradientColorMode}
            />
          </div>
          <ToggleGroup
            items={[
              { value: 'perceptual', label: 'sRGB' },
              { value: 'linear', label: 'Linear' },
            ]}
            label="Gradient blend space"
            onValueChange={(value) => updateToolOptions({ gradientBlendSpace: value as GradientBlendSpace })}
            value={options.gradientBlendSpace}
          />
          <ToggleGroup
            items={[
              { value: 'off', label: 'Normal' },
              { value: 'on', label: 'Reverse' },
            ]}
            label="Reverse gradient"
            onValueChange={(value) => updateToolOptions({ gradientReverse: value === 'on' })}
            value={options.gradientReverse ? 'on' : 'off'}
          />
          <ToggleGroup
            items={[
              { value: 'on', label: 'Dither' },
              { value: 'off', label: 'Clean' },
            ]}
            label="Dither"
            onValueChange={(value) => updateToolOptions({ gradientDither: value === 'on' })}
            value={options.gradientDither ? 'on' : 'off'}
          />
        </>
      ) : null}

      {!isSelectionTool && !isPaintTool && activeTool !== 'bucket' && activeTool !== 'gradient' ? (
        <div className="text-[11px] text-muted">Ready</div>
      ) : null}
    </section>
  );
}

function SliderField({
  label,
  value,
  min = 0,
  max = 100,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex w-[168px] items-center gap-2">
      <span className="w-8 text-[11px] text-muted">{label}</span>
      <Slider label={label} max={max} min={min} onChange={onChange} value={value} />
      <span className="numeric w-8 text-right text-[11px] text-secondary">{Math.round(value)}</span>
    </div>
  );
}

function CompactNumber({
  label,
  value,
  min,
  max,
  onValue,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onValue: (value: number) => void;
}) {
  return (
    <div className="w-[86px]">
      <NumberInput
        label={label}
        max={max}
        min={min}
        onChange={(event) => onValue(Math.min(max, Math.max(min, Number(event.currentTarget.value))))}
        value={Math.round(value)}
      />
    </div>
  );
}
