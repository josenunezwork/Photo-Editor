import type { Layer } from '@/model/Layer';

export type GeometryControlField = 'angle' | 'x' | 'y';

export interface GeometryControlMeta {
  ariaLabel: string;
  tooltip: string;
}

const GEOMETRY_CONTROL_LABELS: Record<GeometryControlField, string> = {
  angle: 'rotation angle',
  x: 'X position',
  y: 'Y position',
};

/** Apart from `toolStatus`, which loads on first use: the canvas needs these names at start-up. */
export function geometryControlMeta(field: GeometryControlField, layer: Pick<Layer, 'locked' | 'name' | 'type'> | null): GeometryControlMeta {
  const target = GEOMETRY_CONTROL_LABELS[field];

  if (!layer) {
    return {
      ariaLabel: 'Select a raster layer to edit ' + target,
      tooltip: 'Select an unlocked raster layer to edit ' + target + '.',
    };
  }

  if (layer.type !== 'raster') {
    return {
      ariaLabel: 'Select a raster layer to edit ' + target,
      tooltip: layer.name + ' cannot use numeric geometry controls; select an unlocked raster layer to edit ' + target + '.',
    };
  }

  if (layer.locked) {
    return {
      ariaLabel: 'Unlock ' + layer.name + ' to edit ' + target,
      tooltip: 'Unlock ' + layer.name + ' to edit ' + target + '.',
    };
  }

  return {
    ariaLabel: 'Set ' + target + ' for ' + layer.name,
    tooltip: 'Set ' + target + ' for ' + layer.name + '.',
  };
}
