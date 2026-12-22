import { countNoun } from '@/lib/shell/copyFormat';

/** Words for the layer-style cards, their angle dial, and copying styles between layers. */
export const LAYER_STYLE_EDITOR_COPY = Object.freeze({
  dialHelp: 'Drag to turn. Hold Shift for 15° steps.',
  settings: (style: string) => style + ' settings',
  copy: (count: number) => 'Copy ' + countNoun(count, 'layer style'),
  copied: (count: number) => countNoun(count, 'layer style') + ' copied.',
  paste: (count: number) => 'Paste ' + countNoun(count, 'layer style'),
  /** Paste swaps the whole stack, so it says so while there is something to lose. */
  pasteHelp: (count: number, replaces: boolean) => 'Paste ' + countNoun(count, 'layer style') + (replaces ? ', replacing the styles here' : ''),
});
