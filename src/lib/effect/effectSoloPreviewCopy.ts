export const EFFECT_SOLO_UNAVAILABLE_LUT_COPY = {
  ariaLabel: 'Solo preview unavailable because this LUT file is missing or damaged — import the LUT again to add a new adjustment',
  tooltip: 'This LUT file is missing or damaged · import the LUT again to add it as a new adjustment',
} as const;

export const EFFECT_SOLO_UNAVAILABLE_AREA_COPY = {
  ariaLabel: 'Solo preview unavailable because the area of this adjustment could not be read',
  tooltip: 'The area of this adjustment could not be read · choose a new area in its menu',
} as const;
