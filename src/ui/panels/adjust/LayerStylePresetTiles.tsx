import { layerStylePresetButtonMeta, type LayerStylePreset } from '@/engine/layerStylePresets';
import { layerStyleSampleCss } from './layerStyleSample';
import { STYLE_PRESET_GRID_CLASS, StylePresetTile } from './StylePresetTile';
import { layerStylePresetPreviewFrame } from './stylePresetPreviewFrame';
import { useStylePresetPreview } from './useStylePresetPreview';

/** A middle grey, so a dark shadow and a white outline both show around the letters. */
const WELL = 'bg-[color-mix(in_srgb,var(--graph-neutral)_26%,var(--bg-panel))] hover:bg-[color-mix(in_srgb,var(--graph-neutral)_34%,var(--bg-panel))]';

/** Every style preset as a letter wearing it. Resting on one shows it on the photo; a saved preset also carries its delete button. */
export function LayerStylePresetTiles({ builtIn, custom, onApply, onDelete }: {
  builtIn: readonly LayerStylePreset[];
  custom: readonly LayerStylePreset[];
  onApply: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const preview = useStylePresetPreview(layerStylePresetPreviewFrame);
  const tile = (preset: LayerStylePreset, saved: boolean) => (
    <div className="group/preset relative min-w-0" data-fx-preset-id={saved ? preset.id : undefined} key={preset.id}>
      <StylePresetTile
        ariaLabel={layerStylePresetButtonMeta(preset).ariaLabel}
        label={preset.label}
        onApply={() => { preview.stop(); onApply(preset.id); }}
        onDelete={saved ? () => { preview.stop(); onDelete(preset.id); } : undefined}
        previewProps={preview.tileProps(preset)}
        sample={layerStyleSampleCss(preset.styles)}
        sampleClassName="font-bold"
        wellClassName={WELL}
      />
    </div>
  );
  return (
    <div aria-label="Style presets" className={STYLE_PRESET_GRID_CLASS} role="group">
      {builtIn.map((preset) => tile(preset, false))}
      {custom.map((preset) => tile(preset, true))}
    </div>
  );
}
