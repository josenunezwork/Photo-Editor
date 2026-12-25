import { countNoun, shortenName } from '@/lib/shell/copyFormat';

export const LAYER_CARRY_COPY = {
  what: (names: readonly string[]) => (names.length === 1 ? `“${shortenName(names[0]!, 24)}”` : countNoun(names.length, 'layer')),
  here: (what: string) => `Copy ${what} here`,
  into: (what: string, title: string) => `Copy ${what} into “${shortenName(title, 24)}”`,
  same: 'Already in this photo',
  held: 'Wait until Ask has finished',
  changed: 'The photo changed, so nothing was copied. Drag the layer again.',
  changedAtPaste: 'The photo changed before the layers were pasted. Paste them again.',
  failed: 'The layer was not copied. Drag it again.',
} as const;
