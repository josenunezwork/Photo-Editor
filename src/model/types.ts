export type BlendMode =
  | 'normal'
  | 'dissolve'
  | 'color-erase'
  | 'erase'
  | 'merge'
  | 'split'
  | 'anti-erase'
  | 'pass-through'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'luma-darken'
  | 'luma-lighten'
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
  | 'divide'
  | 'linear-burn'
  | 'vivid-light'
  | 'linear-light'
  | 'pin-light'
  | 'hard-mix'
  | 'luminance'
  | 'lch-hue'
  | 'lch-chroma'
  | 'lch-color'
  | 'lch-lightness'
  | 'legacy-normal'
  | 'legacy-dissolve'
  | 'legacy-multiply'
  | 'legacy-screen'
  | 'legacy-overlay'
  | 'legacy-darken'
  | 'legacy-lighten'
  | 'legacy-color-dodge'
  | 'legacy-color-burn'
  | 'legacy-hard-light'
  | 'legacy-soft-light'
  | 'legacy-difference'
  | 'legacy-hue'
  | 'legacy-saturation'
  | 'legacy-color'
  | 'legacy-luminosity'
  | 'legacy-addition'
  | 'legacy-subtract'
  | 'legacy-grain-extract'
  | 'legacy-grain-merge'
  | 'legacy-divide';

export type LayerType = 'raster' | 'group' | 'adjustment';

export interface Size {
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}
