/** Words for the crop tool's custom aspect fields and the orientation toggle in the options bar. */
export const cropSessionOptionsCopy = {
  overlay: 'Overlay',
  overlayLabel: 'Crop overlay',
  overlays: [
    { value: 'thirds', label: 'Thirds' },
    { value: 'grid', label: 'Grid' },
    { value: 'diagonal', label: 'Diagonal' },
    { value: 'golden', label: 'Golden ratio' },
    { value: 'none', label: 'None' },
  ],
  outOfRange: 'Use a number from 0.01 to 10000',
  landscape: 'landscape',
  portrait: 'portrait',
  square: 'square',
  freeRatio: 'Choose a ratio to flip it',
  originalRatio: 'Now original ratio',
  originalRatioTurned: 'Now original ratio, turned',
  /** "Now 4 : 3 landscape" */
  now: (width: string, height: string, orientation: string) => `Now ${width} : ${height} ${orientation}`,
} as const;
