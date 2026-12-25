import type { CSSProperties } from 'react';

import { textStylePresetButtonMeta, type TextStylePreset } from '@/lib/text/textStylePresets';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { STYLE_PRESET_GRID_CLASS, StylePresetTile } from './StylePresetTile';
import { textStylePresetPreviewFrame } from './stylePresetPreviewFrame';
import { useStylePresetPreview } from './useStylePresetPreview';

/** The preset's face without its size or color: a tile is one height, and a style made for a dark photo must stay readable on a light panel. */
function sampleStyle({ patch }: TextStylePreset): CSSProperties {
  return {
    fontFamily: patch.fontFamily,
    fontStyle: patch.italic ? 'italic' : undefined,
    fontWeight: patch.fontWeight ?? (patch.bold ? 700 : 400),
    letterSpacing: (patch.letterSpacing / Math.max(1, patch.fontSize)).toFixed(3) + 'em',
  };
}

/** Every type style as letters set in it. Resting on one shows it on the photo; a saved style also carries its delete button. */
export function TextStylePresetTiles({ builtIn, custom, locked, onApply, onDelete }: {
  builtIn: readonly TextStylePreset[];
  custom: readonly TextStylePreset[];
  locked: boolean;
  onApply: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const preview = useStylePresetPreview(textStylePresetPreviewFrame);
  const tile = (preset: TextStylePreset, saved: boolean) => (
    <div className="group/preset relative min-w-0" data-type-preset-id={saved ? preset.id : undefined} key={preset.id}>
      <StylePresetTile
        ariaLabel={textStylePresetButtonMeta(preset).ariaLabel}
        label={preset.label}
        lockedReason={locked ? textPlacementCopy.unlockToStyle : undefined}
        onApply={() => { preview.stop(); onApply(preset.id); }}
        onDelete={saved ? () => { preview.stop(); onDelete(preset.id); } : undefined}
        previewProps={preview.tileProps(preset)}
        sample={sampleStyle(preset)}
        wellClassName="bg-button-fill hover:bg-button-fill-hover"
      />
    </div>
  );
  return (
    <div aria-label="Type styles" className={STYLE_PRESET_GRID_CLASS} role="group">
      {builtIn.map((preset) => tile(preset, false))}
      {custom.map((preset) => tile(preset, true))}
    </div>
  );
}
