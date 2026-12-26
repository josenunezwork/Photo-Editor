import type { CSSProperties } from 'react';

import { ToggleGroup } from '@/ui/primitives';
import { useEditorStore } from '@/state/editorStore';
import type { NewDocumentFill } from '@/model/EditorValueTypes';

/**
 * The four segments with their swatches measure about 357 px at 12 px type. A 420 px surface leaves
 * 306 px beside the 72 px label column and squeezes them, so both dialogs that host the choice are
 * 480 px wide (366 px for the group); in rem, because their paddings grow with the browser's text size.
 */
export const LAYER_FILL_DIALOG_WIDTH_CLASS = 'w-[min(30rem,calc(100vw-24px))]';

/** A small grey-and-white check, so "Transparent" reads as transparency even at 12 px. */
export const TRANSPARENT_SWATCH: CSSProperties = {
  background: 'repeating-conic-gradient(#b8b8b8 0 25%, #ffffff 0 50%) 0 0 / 6px 6px',
};

export function FillSwatch({ style }: { style: CSSProperties }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-3 shrink-0 rounded-[2px] shadow-[inset_0_0_0_1px_var(--control-edge)]"
      style={style}
    />
  );
}

function swatchTooltip(name: string, color: string): string {
  return name + ' color ' + color.toUpperCase();
}

/**
 * The four-way fill choice shared by New Layer and New Canvas. Foreground and Background show
 * the live toolbox colours as swatches, with the hex in their tooltip, so nobody has to remember them.
 */
export function LayerFillChoice({
  label,
  onValueChange,
  value,
}: {
  label: string;
  onValueChange: (fill: NewDocumentFill) => void;
  value: NewDocumentFill;
}) {
  const foregroundColor = useEditorStore((state) => state.foregroundColor);
  const backgroundColor = useEditorStore((state) => state.backgroundColor);

  return (
    <ToggleGroup
      coarse="floor"
      items={[
        { icon: <FillSwatch style={TRANSPARENT_SWATCH} />, label: 'Transparent', value: 'transparent' },
        { icon: <FillSwatch style={{ background: '#ffffff' }} />, label: 'White', value: 'white' },
        {
          icon: <FillSwatch style={{ background: foregroundColor }} />,
          label: 'Foreground',
          tooltip: swatchTooltip('Foreground', foregroundColor),
          value: 'foreground',
        },
        {
          icon: <FillSwatch style={{ background: backgroundColor }} />,
          label: 'Background',
          tooltip: swatchTooltip('Background', backgroundColor),
          value: 'background',
        },
      ]}
      label={label}
      onValueChange={(next) => {
        if (next === 'white' || next === 'foreground' || next === 'background') {
          onValueChange(next);
        } else {
          onValueChange('transparent');
        }
      }}
      value={value}
    />
  );
}
