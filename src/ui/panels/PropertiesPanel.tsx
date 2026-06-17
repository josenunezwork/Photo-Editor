import { SlidersHorizontal, Sparkles } from 'lucide-react';

import { NumberInput, Slider } from '@/ui/primitives';

export function PropertiesPanel() {
  return (
    <div className="space-y-3 p-3">
      <div className="rounded border border-dashed border-border bg-input px-3 py-4 text-center">
        <SlidersHorizontal aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-muted" />
        <div className="text-[12px] font-medium text-secondary">Select a layer or adjustment</div>
        <div className="mt-1 text-[11px] text-muted">Properties will appear here.</div>
      </div>

      <div className="rounded border border-border bg-input">
        <div className="flex items-center gap-2 border-b border-border bg-panel-raised px-3 py-2">
          <Sparkles aria-hidden="true" className="h-4 w-4 text-accent" />
          <span className="text-[12px] font-medium text-primary">Sample Curves Node</span>
        </div>
        <div className="space-y-3 p-3">
          <div>
            <div className="mb-1 flex justify-between text-[11px] text-muted">
              <span>Input</span>
              <span className="numeric">48</span>
            </div>
            <Slider label="Curves input" value={48} />
          </div>
          <div>
            <div className="mb-1 flex justify-between text-[11px] text-muted">
              <span>Output</span>
              <span className="numeric">61</span>
            </div>
            <Slider label="Curves output" value={61} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <NumberInput label="Black" value={12} readOnly />
            <NumberInput label="White" value={242} readOnly />
          </div>
        </div>
      </div>
    </div>
  );
}

