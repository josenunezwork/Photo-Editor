import type { SamSelectionScoreKind } from '@/lib/segmentation/samSelectionProtocol';

export const samSelectionCopy = {
  title: 'Select Object with SAM 3.1',
  description: 'Runs on this Mac through your paired local worker. Mark an object, review its mask, then apply an editable selection.',
  pairing: 'Local worker pairing address', check: 'Check Local SAM', needsPairing: 'Pair a local worker to use SAM: enter its pairing address above.',
  checking: 'Loading the local model…',
  source: 'SAM source and candidate preview', modes: 'SAM prompt mode', foreground: 'Add Foreground', background: 'Add Background', box: 'Draw Box',
  pointX: 'Point X (0–1)', pointY: 'Point Y (0–1)', addPoint: 'Add Point', coordinates: 'Enter Coordinates',
  boxFields: ['Box left', 'Box top', 'Box right', 'Box bottom'] as const,
  setBox: 'Set Box', clear: 'Clear Prompts',
  promptHelp: 'Click inside the object or draw a box around it. Add background points to exclude areas. Coordinate fields offer the same controls with a keyboard.',
  boxHelp: 'Click two opposite corners of the object’s box.',
  boxNext: 'Click the opposite corner to finish the box.',
  invalidPoint: 'Enter coordinates from 0 to 1.', invalidBox: 'Enter ordered box corners from 0 to 1.',
  promptLimit: 'Use at most 16 foreground and background points in total.',
  promptRequired: 'Mark foreground or draw a box before generating a preview.',
  generating: 'Finding object masks…', generate: 'Generate Preview',
  alternatives: 'SAM mask alternatives', review: 'Compare the masks, then choose Use Selection. Each mask’s score is the model’s own prediction of its quality, not measured accuracy.',
  unavailable: 'SAM 3.1 is unavailable. Start or restart the local worker and enter its current pairing address.',
  failed: 'SAM could not finish this request. If you stopped inference, restart the local worker before reconnecting.',
  changed: 'The document changed. Check Local SAM again to capture and review a fresh source.',
  tooLarge: 'SAM supports documents up to 4,194,304 pixels, with each side at most 8,192 pixels.',
  cancel: 'Cancel', use: 'Use Selection', selectionLabel: 'Select SAM 3.1 Object',
  candidate: (index: number) => `Candidate ${index + 1}`,
  /** Worded per score kind: an interactive SAM score is the model's predicted overlap with the object. */
  score: { 'predicted-iou': (value: number) => `Predicted mask quality: ${Math.round(value * 100)}%` } satisfies Record<SamSelectionScoreKind, (value: number) => string>,
} as const;
