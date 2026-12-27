/** What people say for each command, from `sentences/*.txt`: `# command id`, then one sentence to a line. */
import { readdirSync, readFileSync } from 'node:fs';

/** Two commands for one and the same action: one answer, under the plainer title. */
const TWINS: Readonly<Record<string, string>> = {
  'editor.edit.step-backward': 'editor.edit.undo', 'editor.edit.step-forward': 'editor.edit.redo', 'editor.tool.transform': 'editor.edit.free-transform', 'editor.edit.copy-merged': 'editor.file.copy-to-clipboard',
};
export const sameAction = (id: string): string => TWINS[id] ?? id.replace(/^editor\.window\.focus-(.+)-panel$/u, 'editor.window.go-to-$1-panel')
  .replace(/^editor\.edit\.copy-composite-at-(?=\d)/u, 'editor.file.copy-to-clipboard-at-');

export interface Said { readonly text: string; readonly id: string }

/** One in five of every command is held back: never trained on, only to measure and to set the thresholds. */
export function readSentences(): Readonly<{ taught: readonly Said[]; heldBack: readonly Said[] }> {
  const taught: Said[] = [], heldBack: Said[] = [];
  const folder = new URL('./sentences/', import.meta.url);
  for (const name of readdirSync(folder).filter(name => name.endsWith('.txt')).sort()) {
    let id = '', count = 0;
    for (const line of readFileSync(new URL(name, folder), 'utf8').split('\n')) {
      if (line.startsWith('# ')) { id = line.slice(2).trim(); count = 0; } else if (line) { (count % 5 === 3 ? heldBack : taught).push({ text: line, id: sameAction(id) }); count += 1; }
    }
  }
  return { taught, heldBack };
}
