import type { ReactNode } from 'react';

import { ToggleGroup } from '@/ui/primitives';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

/** The shape and format rows of every window that writes a film, so the same thing has one name and one order in all of them. */
const COPY = {
  shape: 'Shape',
  shapes: { photo: 'As photo', wide: 'Wide', square: 'Square', tall: 'Tall', upright: 'Tall' },
  format: 'Format',
  formats: { mp4: 'MP4', gif: 'GIF', png: 'PNG', jpeg: 'JPEG' },
  onlyGif: 'Only GIF is available in this browser.',
} as const;

type ShapeId = keyof typeof COPY.shapes;
type FormatId = keyof typeof COPY.formats;

export function MotionShapeRow<S extends ShapeId>({ disabled, onChange, shapes, value }: {
  readonly disabled: boolean;
  readonly onChange: (shape: S) => void;
  readonly shapes: readonly S[];
  readonly value: S;
}) {
  return (
    <div className="space-y-1.5">
      <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.shape}</div>
      <ToggleGroup
        coarse="floor"
        items={shapes.map((shape) => ({ disabled, label: COPY.shapes[shape], value: shape }))}
        label={COPY.shape}
        onValueChange={(next) => {
          const shape = shapes.find((offered) => offered === next);
          if (!disabled && shape) onChange(shape);
        }}
        value={value}
      />
    </div>
  );
}

export function MotionFormatRow<F extends FormatId>({ children, disabled, formats, mp4Supported, onChange, refused, value }: {
  /** Notes below the row. */
  readonly children?: ReactNode;
  readonly disabled: boolean;
  readonly formats: readonly F[];
  readonly mp4Supported: boolean;
  readonly onChange: (format: F) => void;
  /** Formats that cannot be chosen now, and why. */
  readonly refused?: Partial<Record<F, string>>;
  readonly value: F;
}) {
  return (
    <div className="space-y-1.5">
      <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.format}</div>
      {mp4Supported ? (
        <ToggleGroup
          coarse="floor"
          items={formats.map((format) => ({
            disabled: disabled || refused?.[format] !== undefined, disabledReason: refused?.[format], label: COPY.formats[format], value: format,
          }))}
          label={COPY.format}
          onValueChange={(next) => {
            const format = formats.find((offered) => offered === next);
            if (!disabled && format) onChange(format);
          }}
          value={value}
        />
      ) : (
        <p className="text-[12px] leading-4 text-secondary">{COPY.onlyGif}</p>
      )}
      {children}
    </div>
  );
}
