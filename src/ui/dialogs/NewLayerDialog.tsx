import { useRef } from 'react';

import { DialogButtons, Dialog, Select } from '@/ui/primitives';
import { newLayerSetupSummary } from '@/lib/layer/layerMeta';
import type { LayerFill } from '@/model/EditorValueTypes';

export function NewLayerDialog({
  documentHeight,
  documentWidth,
  fill,
  name,
  onFillChange,
  onNameChange,
  onOpenChange,
  onSubmit,
  open,
}: {
  documentHeight: number | null;
  documentWidth: number | null;
  fill: LayerFill;
  name: string;
  onFillChange: (fill: LayerFill) => void;
  onNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
}) {
  const nameInputRef = useRef<HTMLInputElement>(null);
  const setupSummary = newLayerSetupSummary(name, fill, documentWidth, documentHeight);

  return (
    <Dialog initialFocusRef={nameInputRef} open={open} onOpenChange={onOpenChange} title="New Layer">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <label className="text-[11px] text-muted" htmlFor="new-layer-name">Name</label>
          <input
            className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
            id="new-layer-name"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            ref={nameInputRef}
            value={name}
          />
        </div>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">Fill</span>
          <Select
            label="Layer fill"
            onChange={(value) => {
              if (value === 'white' || value === 'foreground' || value === 'background') {
                onFillChange(value);
              } else {
                onFillChange('transparent');
              }
            }}
            options={[
              { value: 'transparent', label: 'Transparent' },
              { value: 'white', label: 'White' },
              { value: 'foreground', label: 'Foreground' },
              { value: 'background', label: 'Background' },
            ]}
            value={fill}
          />
        </div>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">New layer</div>
          <div className="numeric text-primary">{setupSummary}</div>
        </div>
        <DialogButtons actionLabel="Create Layer" onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
