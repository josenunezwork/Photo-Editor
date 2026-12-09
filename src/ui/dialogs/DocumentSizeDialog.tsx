import { useRef } from 'react';

import { DialogButtons, Dialog, DraftNumberInput, Select } from '@/ui/primitives';
import { DOCUMENT_SIZE_PRESETS, presetMatchesSize, presetSizeLabel } from '@/lib/document/documentPresets';
import type { NewDocumentFill } from '@/model/EditorValueTypes';

import { SizeFields } from './SizeOnlyDialog';

interface DocumentSizeDialogProps {
  actionLabel: string;
  fill: NewDocumentFill;
  height: number;
  includeDpi?: boolean;
  onFillChange: (fill: NewDocumentFill) => void;
  onHeightChange: (height: number) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  onWidthChange: (width: number) => void;
  open: boolean;
  setDpi: (dpi: number) => void;
  title: string;
  width: number;
  dpi: number;
}

export function DocumentSizeDialog({
  actionLabel,
  dpi,
  fill,
  height,
  includeDpi = false,
  onFillChange,
  onHeightChange,
  onOpenChange,
  onSubmit,
  onWidthChange,
  open,
  setDpi,
  title,
  width,
}: DocumentSizeDialogProps) {
  const widthInputRef = useRef<HTMLInputElement>(null);

  return (
    <Dialog initialFocusRef={widthInputRef} open={open} onOpenChange={onOpenChange} title={title}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="grid grid-cols-3 gap-2">
          {DOCUMENT_SIZE_PRESETS.map((preset) => {
            const active = presetMatchesSize(preset, width, height);

            return (
              <button
                aria-pressed={active}
                className={[
                  'group focus-ring flex min-h-12 flex-col items-start justify-center rounded border px-2 py-1.5 text-left transition-colors duration-150 ease-pro',
                  active
                    ? 'border-accent-muted bg-accent-muted text-primary'
                    : 'border-border bg-input text-secondary hover:bg-hover hover:text-primary',
                ].join(' ')}
                key={preset.label}
                onClick={() => {
                  onWidthChange(preset.width);
                  onHeightChange(preset.height);
                }}
                type="button"
              >
                <span className="text-[12px] font-medium leading-4">{preset.label}</span>
                <span className="numeric text-[10px] leading-3 text-muted group-hover:text-primary">{presetSizeLabel(preset)}</span>
              </button>
            );
          })}
        </div>
        <SizeFields
          height={height}
          onHeightChange={onHeightChange}
          onWidthChange={onWidthChange}
          width={width}
          widthInputRef={widthInputRef}
        />
        {includeDpi ? (
          // Same label column as Fill below, so the two single-field rows line up.
          <div className="grid grid-cols-[72px_1fr] items-center gap-2" data-document-size-row="dpi">
            <span aria-hidden="true" className="text-[11px] text-muted">DPI</span>
            <DraftNumberInput
              aria-label="DPI"
              label=""
              min={1}
              max={1200}
              onCommit={setDpi}
              value={dpi}
            />
          </div>
        ) : null}
        <div className="grid grid-cols-[72px_1fr] items-center gap-2" data-document-size-row="fill">
          <span className="text-[11px] text-muted">Fill</span>
          <Select
            label="Document fill"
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
        <DialogButtons actionLabel={actionLabel} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
