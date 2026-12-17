import { useRef } from 'react';
import { Layers } from 'lucide-react';

import { dimensionText } from '@/lib/shell/copyFormat';
import { DialogButtons, Dialog } from '@/ui/primitives';
import type { LayerFill } from '@/model/EditorValueTypes';

import { LAYER_FILL_DIALOG_WIDTH_CLASS, LayerFillChoice } from './LayerFillChoice';

const TEXT_FIELD_CLASS =
  'focus-ring h-8 w-full min-w-0 rounded border-0 bg-control-fill px-2.5 text-[13px] text-primary '
  + 'transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover '
  + '[@media(pointer:coarse)]:min-h-11';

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
  const subtitle = documentWidth && documentHeight ? dimensionText(documentWidth, documentHeight) : undefined;

  return (
    <Dialog
      icon={Layers}
      initialFocusRef={nameInputRef}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={LAYER_FILL_DIALOG_WIDTH_CLASS}
      title="New Layer"
      tone="tool"
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <label className="text-[12px] text-secondary" htmlFor="new-layer-name">Name</label>
          <input
            className={TEXT_FIELD_CLASS}
            id="new-layer-name"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            ref={nameInputRef}
            value={name}
          />
        </div>
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <span className="text-[12px] text-secondary">Fill</span>
          <LayerFillChoice label="Layer fill" onValueChange={onFillChange} value={fill} />
        </div>
        <DialogButtons actionLabel="Create Layer" onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
