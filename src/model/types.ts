export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity'
  | 'addition'
  | 'subtract'
  | 'grain-extract'
  | 'grain-merge'
  | 'divide';

export type LayerType = 'raster' | 'group' | 'adjustment';

export interface Size {
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}
