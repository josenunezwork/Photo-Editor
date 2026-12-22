import { useRef } from 'react';
import { Pencil } from '@/ui/icons/toolIcons';

import { layerTypeLabel } from '@/lib/layer/layerMeta';
import { Dialog, DialogButtons } from '@/ui/primitives';
import { TextField } from '@/ui/primitives/TextField';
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
  const subtitle = sourceLayer ? `${sourceLayer.name} · ${layerTypeLabel(sourceLayer)}` : undefined;

  return (
    <Dialog
      icon={Pencil}
      initialFocusRef={nameInputRef}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={subtitle}
      title="Rename Layer"
      tone="tool"
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canRename) {
            onSubmit();
          }
        }}
      >
        {/*
          * A blank name shows its reason in the body too, since a person must
          * read it to recover; a real change shows the name it replaces, which
          * the field no longer does once edited. Rename itself carries the
          * reason it is off (tooltip and description) in both cases.
          */}
        <TextField
          id="rename-layer-name"
          inputRef={nameInputRef}
          label="Name"
          note={!sourceLayer ? null : !trimmedName ? RENAME_LAYER_DIALOG_COPY.blank
            : canRename ? RENAME_LAYER_DIALOG_COPY.currentName(sourceLayer.name) : null}
          onChange={(event) => onNameChange(event.currentTarget.value)}
          value={name}
        />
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
