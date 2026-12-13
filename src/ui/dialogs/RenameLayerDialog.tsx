import { useRef } from 'react';

import { Dialog, DialogButtons } from '@/ui/primitives';
import type { Layer } from '@/model/Layer';

import { RENAME_LAYER_DIALOG_COPY } from './RenameLayerDialog.copy';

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
  const unchanged = sourceLayer !== null && trimmedName === sourceLayer.name;
  const canRename = trimmedName.length > 0 && trimmedName !== sourceLayer?.name;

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
        {/*
          * A blank name shows its reason in the body too, since a person must
          * read it to recover; a real change shows the name it replaces, which
          * the field no longer does once edited. Rename itself carries the
          * reason it is off (tooltip and description) in both cases.
          */}
        {sourceLayer && !trimmedName ? (
          <p className="text-[11px] text-secondary">{RENAME_LAYER_DIALOG_COPY.blank}</p>
        ) : sourceLayer && canRename ? (
          <p className="break-words text-[11px] text-secondary">{RENAME_LAYER_DIALOG_COPY.currentName(sourceLayer.name)}</p>
        ) : null}
        <DialogButtons
          actionLabel="Rename"
          disabled={!canRename}
          disabledReason={unchanged ? RENAME_LAYER_DIALOG_COPY.unchanged : !trimmedName ? RENAME_LAYER_DIALOG_COPY.blank : undefined}
          onCancel={() => onOpenChange(false)}
        />
      </form>
    </Dialog>
  );
}
