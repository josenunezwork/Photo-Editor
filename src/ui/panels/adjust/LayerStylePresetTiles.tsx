import { X } from 'lucide-react';

import { layerStylePresetButtonMeta, type LayerStylePreset } from '@/engine/layerStylePresets';
import { Tooltip } from '@/ui/primitives';
import { layerStyleSampleCss } from './layerStyleSample';

/** Every style preset as a letter wearing it. A saved preset also carries its delete button. */
export function LayerStylePresetTiles({ builtIn, custom, onApply, onDelete }: {
  builtIn: readonly LayerStylePreset[];
  custom: readonly LayerStylePreset[];
  onApply: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const tile = (preset: LayerStylePreset, saved: boolean) => {
    const meta = layerStylePresetButtonMeta(preset);
    return (
      <div className="group/preset relative min-w-0" data-fx-preset-id={saved ? preset.id : undefined} key={preset.id}>
        <Tooltip content={preset.label} side="bottom">
          <button
            aria-label={meta.ariaLabel}
            className="focus-ring mo-press block w-full min-w-0 rounded text-secondary hover:text-primary"
            onClick={() => onApply(preset.id)}
            type="button"
          >
            <span aria-hidden="true" className="grid h-9 place-items-center overflow-hidden rounded bg-button-fill text-primary transition-colors duration-150 ease-pro group-hover/preset:bg-button-fill-hover">
              <span className="px-1 text-[20px] font-bold leading-none" style={layerStyleSampleCss(preset.styles)}>Aa</span>
            </span>
            <span className="mt-0.5 block truncate text-[11px] leading-4 transition-colors duration-150 ease-pro">{preset.label}</span>
          </button>
        </Tooltip>
        {saved ? (
          <Tooltip content={'Delete ' + preset.label} side="bottom">
            <button
              aria-label={'Delete ' + preset.label}
              className="focus-ring absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-inner bg-elevated text-secondary opacity-0 transition-[color,opacity] duration-150 ease-pro hover:text-danger focus-visible:opacity-100 group-hover/preset:opacity-100 [@media(pointer:coarse)]:opacity-100"
              onClick={() => onDelete(preset.id)}
              type="button"
            >
              <X aria-hidden="true" className="h-3 w-3" />
            </button>
          </Tooltip>
        ) : null}
      </div>
    );
  };
  return (
    <div aria-label="Style presets" className="grid grid-cols-3 gap-1.5" role="group">
      {builtIn.map((preset) => tile(preset, false))}
      {custom.map((preset) => tile(preset, true))}
    </div>
  );
}
