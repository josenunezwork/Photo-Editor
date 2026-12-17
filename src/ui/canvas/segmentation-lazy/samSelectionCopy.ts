import type { SamSelectionScoreKind } from '@/lib/segmentation/samSelectionProtocol';

export const samSelectionCopy = {
  title: 'Select Object with SAM 3.1',
  description: 'Runs on this Mac through the image engine. Mark an object, review its mask, then apply an editable selection.',
  pairing: 'Image engine address', check: 'Check Connection', needsPairing: 'Enter the image engine address above to use SAM.',
  checking: 'Loading the local model…',
  source: 'SAM source and candidate preview', modes: 'SAM prompt mode', foreground: 'Add Foreground', background: 'Add Background', box: 'Draw Box',
  pointX: 'Point across (%)', pointY: 'Point down (%)', addPoint: 'Add Point', coordinates: 'Enter Coordinates',
  boxFields: ['Left %', 'Top %', 'Right %', 'Bottom %'] as const,
  setBox: 'Set Box', clear: 'Clear Prompts',
  promptHelp: 'Click inside the object or draw a box around it. Add background points to exclude areas. Coordinate fields offer the same controls with a keyboard.',
  boxHelp: 'Click two opposite corners of the object’s box.',
  boxNext: 'Click the opposite corner to finish the box.',
  invalidPoint: 'Enter a percentage from 0 to 100.', invalidBox: 'Enter a percentage from 0 to 100, with left before right and top above bottom.',
  promptLimit: 'Use at most 16 foreground and background points in total.',
  promptRequired: 'Mark foreground or draw a box before generating a preview.',
  generating: 'Finding object masks…', generate: 'Generate Preview',
  alternatives: 'SAM mask alternatives', review: 'Compare the masks, then choose Use Selection. Each mask’s score is the model’s own prediction of its quality, not measured accuracy.',
  unavailable: 'SAM 3.1 is unavailable. Start or restart the image engine and enter its current address.',
  failed: 'SAM could not finish this request. If you stopped inference, restart the image engine before reconnecting.',
  changed: 'The document changed. Check Connection again to capture and review a fresh source.',
  tooLarge: 'SAM supports documents up to 4,194,304 pixels, with each side at most 8,192 pixels.',
  cancel: 'Cancel', use: 'Use Selection', selectionLabel: 'Select SAM 3.1 Object',
  candidate: (index: number) => `Candidate ${index + 1}`,
  /** Worded per score kind: an interactive SAM score is the model's predicted overlap with the object. An unscored mask gets no title. */
  score: { 'predicted-iou': (value: number) => `Predicted mask quality: ${Math.round(value * 100)}%`, none: () => '' } satisfies Record<SamSelectionScoreKind, (value: number) => string>,
  /** Lines for the desktop app's built-in model, which has no image engine address. */
  desktop: {
    description: 'Runs on this Mac in the app. Mark an object, review its mask, then apply an editable selection.',
    unavailable: 'SAM 3.1 is unavailable in this app right now. Quit and reopen the app, then try again.',
  },
} as const;
