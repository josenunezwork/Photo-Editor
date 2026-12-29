import { readdirSync, readFileSync } from 'node:fs';

const TWINS: Readonly<Record<string, string>> = {
  'editor.edit.step-backward': 'editor.edit.undo', 'editor.edit.step-forward': 'editor.edit.redo', 'editor.tool.transform': 'editor.edit.free-transform', 'editor.edit.copy-merged': 'editor.file.copy-to-clipboard',
  'editor.image.make-it-brighter': 'editor.image.brightness-contrast', 'editor.image.make-it-darker': 'editor.image.brightness-contrast', 'editor.image.more-contrast': 'editor.image.brightness-contrast',
  'editor.image.make-it-warmer': 'editor.image.color-temperature', 'editor.image.make-it-cooler': 'editor.image.color-temperature', 'editor.image.more-color': 'editor.image.vibrance', 'editor.image.less-color': 'editor.image.vibrance',
  'editor.image.make-it-sharper': 'editor.filter.sharpen', 'editor.image.make-it-softer': 'editor.image.clarity',
};
export const sameAction = (id: string): string => TWINS[id] ?? id.replace(/^editor\.edit\.copy-composite-at-(?=\d)/u, 'editor.file.copy-to-clipboard-at-');

export interface Said { readonly text: string; readonly id: string; readonly or?: string }

export function readSentences(fold?: number): Readonly<{ taught: readonly Said[]; heldBack: readonly Said[] }> {
  const taught: Said[] = [], heldBack: Said[] = [];
  const folder = new URL('./sentences/', import.meta.url);
  for (const name of readdirSync(folder).filter(name => name.endsWith('.txt')).sort()) {
    let id = '', or: string | undefined, count = 0;
    for (const line of readFileSync(new URL(name, folder), 'utf8').split('\n')) {
      if (line.startsWith('# ')) { [id, or] = line.slice(2).trim().split(' or ') as [string, string?]; count = 0; } else if (line) { (count % 5 === fold && !or ? heldBack : taught).push({ text: line, id: sameAction(id), ...(or ? { or: sameAction(or) } : {}) }); count += 1; }
    }
  }
  return { taught, heldBack };
}
