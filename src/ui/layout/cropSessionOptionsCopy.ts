/** Words for the crop tool's custom aspect fields and the orientation toggle in the options bar. */
export const cropSessionOptionsCopy = {
  ratioLabel: 'Crop aspect ratio',
  free: 'Free',
  freeName: 'Free: any shape',
  original: 'Original',
  originalName: 'Original: the shape of this photo',
  squareLabel: 'Square',
  squareName: 'Square (1:1)',
  /** "18:13, for a 13 × 18 cm print" */
  printName: (ratio: string) => `${ratio}, for a 13 × 18 cm print`,
  customHint: 'Type your own ratio',
  turnLabel: 'Switch portrait and landscape',
  /** "Switch portrait and landscape. Now 4 : 3 landscape" */
  turn: (now: string) => `Switch portrait and landscape. ${now}`,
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
  freeRatio: 'Choose a ratio to turn it',
  originalRatio: 'Now original ratio',
  originalRatioTurned: 'Now original ratio, turned',
  /** "Now 4 : 3 landscape" */
  now: (width: string, height: string, orientation: string) => `Now ${width} : ${height} ${orientation}`,
} as const;
