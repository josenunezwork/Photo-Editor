import { countText, countNoun } from '@/lib/shell/copyFormat';

/** Project Detail's one-line memory of the last export and what changed since. */
export const PROJECT_DELIVERY_LEDGER_COPY = {
  region: 'Last export',
  lastExport: 'Last export',
  changedSince: (count: number) => `${countNoun(count, 'photo')} changed or new since`,
  noneChanged: 'No photos changed since',
  exportChanged: (count: number) => `Export ${countText(count)} Changed…`,
  exportChangedLabel: (count: number) => `Export the ${countNoun(count, 'photo')} changed or added since the last export`,
  meaning: 'Counted from saved versions on this device.',
} as const;
