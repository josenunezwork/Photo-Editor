import { useRef } from 'react';

import { DialogButtons, Dialog, ToggleGroup } from '@/ui/primitives';
import type { LayerFill } from '@/model/EditorValueTypes';

export function NewLayerDialog({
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
          <ToggleGroup
            coarse="floor"
            items={[
              { label: 'Transparent', value: 'transparent' },
              { label: 'White', value: 'white' },
              { label: 'Foreground', value: 'foreground' },
              { label: 'Background', value: 'background' },
            ]}
            label="Layer fill"
            onValueChange={(value) => {
              if (value === 'white' || value === 'foreground' || value === 'background') {
                onFillChange(value);
              } else {
                onFillChange('transparent');
              }
            }}
            value={fill}
          />
        </div>
        <DialogButtons actionLabel="Create Layer" onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
