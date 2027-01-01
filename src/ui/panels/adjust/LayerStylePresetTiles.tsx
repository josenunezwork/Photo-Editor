import { layerStylePresetButtonMeta, type LayerStylePreset } from '@/engine/layerStylePresets';
import { layerStyleSampleCss } from './layerStyleSample';
import { STYLE_PRESET_GRID_CLASS, StylePresetTile } from './StylePresetTile';
import { layerStylePresetPreviewFrame } from './stylePresetPreviewFrame';
import { useStylePresetPreview } from './useStylePresetPreview';

/** A true middle grey in both dark and light themes, so dark shadows and bright outlines/glows both read clearly. */
const WELL = 'bg-[color-mix(in_srgb,var(--brush-ground-dark)_44%,var(--reference-ground))] group-hover/preset:bg-[color-mix(in_srgb,var(--brush-ground-dark)_36%,var(--reference-ground))]';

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
