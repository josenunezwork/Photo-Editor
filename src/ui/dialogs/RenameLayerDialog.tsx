import { useRef } from 'react';
import { Pencil } from 'lucide-react';

import { layerTypeLabel } from '@/lib/layer/layerMeta';
import { Dialog, DialogButtons } from '@/ui/primitives';
import type { Layer } from '@/model/Layer';

import { RENAME_LAYER_DIALOG_COPY } from './RenameLayerDialog.copy';

const TEXT_FIELD_CLASS =
  'focus-ring h-8 w-full min-w-0 rounded border-0 bg-control-fill px-2.5 text-[13px] text-primary '
  + 'transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover '
  + '[@media(pointer:coarse)]:min-h-11';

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
        <div className="space-y-1.5">
          <div className="grid grid-cols-[72px_1fr] items-center gap-2">
            <label className="text-[12px] text-secondary" htmlFor="rename-layer-name">Name</label>
            <input
              className={TEXT_FIELD_CLASS}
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
            <p className="pl-[80px] text-[11px] leading-4 text-muted">{RENAME_LAYER_DIALOG_COPY.blank}</p>
          ) : sourceLayer && canRename ? (
            <p className="break-words pl-[80px] text-[11px] leading-4 text-muted">{RENAME_LAYER_DIALOG_COPY.currentName(sourceLayer.name)}</p>
          ) : null}
        </div>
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
