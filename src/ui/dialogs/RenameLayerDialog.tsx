import { useRef } from 'react';

import { DialogButtons, Dialog } from '@/ui/primitives';
import { renameLayerSetupSummary } from '@/lib/layer/layerMeta';
import type { Layer } from '@/model/Layer';

export function RenameLayerDialog({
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
  sourceLayer: Pick<Layer, 'name' | 'smartObject' | 'text' | 'type' | 'vector'> | null;
}) {
  const nameInputRef = useRef<HTMLInputElement>(null);
  const trimmedName = name.trim();
  const canRename = trimmedName.length > 0 && trimmedName !== sourceLayer?.name;
  const setupSummary = renameLayerSetupSummary(sourceLayer, name);

  return (
    <Dialog initialFocusRef={nameInputRef} open={open} onOpenChange={onOpenChange} title="Rename Layer">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canRename) {
            onSubmit();
          }
        }}
      >
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <label className="text-[11px] text-muted" htmlFor="rename-layer-name">Name</label>
          <input
            className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
            id="rename-layer-name"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            ref={nameInputRef}
            value={name}
          />
        </div>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">Rename layer</div>
          <div className="numeric break-words text-primary">{setupSummary}</div>
        </div>
        <DialogButtons actionLabel="Rename" disabled={!canRename} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
