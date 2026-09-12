import { useRef } from 'react';

import { DialogButtons, Dialog } from '@/ui/primitives';
import { duplicateLayerSetupSummary } from '@/lib/layer/layerMeta';
import type { Layer } from '@/model/Layer';

export function DuplicateLayerDialog({
  name,
  onNameChange,
  onOpenChange,
  onSubmit,
  open,
  sourceLayer,
}: {
  name: string;
  onNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
  sourceLayer: Layer | null;
}) {
  const nameInputRef = useRef<HTMLInputElement>(null);
  const canDuplicate = sourceLayer !== null && name.trim().length > 0;
  const setupSummary = duplicateLayerSetupSummary(sourceLayer, name);

  return (
    <Dialog initialFocusRef={nameInputRef} open={open} onOpenChange={onOpenChange} title="Duplicate Layer">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canDuplicate) {
            onSubmit();
          }
        }}
      >
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <label className="text-[11px] text-muted" htmlFor="duplicate-layer-name">Name</label>
          <input
            className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
            id="duplicate-layer-name"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            ref={nameInputRef}
            value={name}
          />
        </div>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">Duplicate layer</div>
          <div className="numeric break-words text-primary">{setupSummary}</div>
        </div>
        <DialogButtons actionLabel="Duplicate" disabled={!canDuplicate} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
