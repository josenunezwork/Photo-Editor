import { countNoun } from './copyFormat';

/** Said by the notice that offers Undo. `total` counts the layers inside deleted groups too. */
export function layersDeletedText(name: string, picked: number, total: number): string {
  if (picked > 1) return 'Deleted ' + countNoun(total, 'layer') + '.';
  return 'Deleted “' + name + '”' + (total > 1 ? ' and ' + countNoun(total - 1, 'layer') + ' in it' : '') + '.';
}
