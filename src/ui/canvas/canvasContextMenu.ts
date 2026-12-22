import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';

/** Where on the photo a right-click landed, in document pixels. */
export interface CanvasContextPoint {
  readonly documentId: string;
  readonly x: number;
  readonly y: number;
}

export const CANVAS_ASK_COMMAND_ID = 'editor.window.agent-run';

/** The photo's right-click rows: menu-bar commands by id, in the words that fit here. `null` is a rule. */
const CANVAS_CONTEXT_ROWS: readonly (readonly [id: string, label: string, when?: 'usable'] | null)[] = [
  ['editor.select.subject', 'Select Subject'],
  ['editor.select.all', 'Select All'],
  ['editor.select.none', 'Deselect'],
  ['editor.select.reselect', 'Reselect', 'usable'],
  ['editor.select.invert', 'Invert Selection', 'usable'],
  null,
  // What to do with a selection is offered only while there is one, so the menu stays short without it.
  ['editor.select.transform-selection', 'Transform Selection', 'usable'],
  ['editor.select.feather', 'Feather…', 'usable'],
  ['editor.select.refine-edge', 'Refine Edge…', 'usable'],
  ['editor.select.save-selection', 'Save Selection…', 'usable'],
  null,
  ['editor.edit.copy-composite', 'Copy'],
  ['editor.edit.paste-place-image', 'Paste'],
  null,
  [CANVAS_ASK_COMMAND_ID, 'Ask About This Area…'],
];

export const CANVAS_CONTEXT_COPY = { menu: 'Photo', layers: 'Select Layer' } as const;

export interface CanvasContextRow {
  readonly command: EditorCommandSource;
  readonly label: string;
}

/** The rows whose command is registered now, in ruled groups. A build without Ask has no Ask row. */
export function canvasContextGroups(commands: readonly EditorCommandSource[]): CanvasContextRow[][] {
  const groups: CanvasContextRow[][] = [[]];
  for (const row of CANVAS_CONTEXT_ROWS) {
    if (!row) { groups.push([]); continue; }
    const command = commands.find((candidate) => candidate.id === row[0]);
    if (command && (row[2] !== 'usable' || command.enabled)) groups[groups.length - 1]!.push({ command, label: row[1] });
  }
  return groups.filter((group) => group.length > 0);
}

/** Ask loads on first use, so its area marker can arrive a moment after Ask opens. */
const ASK_READY_LIMIT_MS = 6000;

/**
 * Offers `announce` once per frame until Ask takes the area, then stops. It also stops at the person's next press or
 * key, or when Ask has not become ready in time: Ask is then open without a mark. It sends nothing.
 */
export function announceAreaWhenAskIsReady(announce: () => 'taken' | 'waiting' | 'gone'): () => void {
  const limit = performance.now() + ASK_READY_LIMIT_MS;
  let frame = 0;
  const stop = () => {
    window.cancelAnimationFrame(frame);
    window.removeEventListener('pointerdown', stop, true);
    window.removeEventListener('keydown', stop, true);
  };
  const step = () => {
    if (announce() !== 'waiting' || performance.now() > limit) { stop(); return; }
    frame = window.requestAnimationFrame(step);
  };
  window.addEventListener('pointerdown', stop, true);
  window.addEventListener('keydown', stop, true);
  frame = window.requestAnimationFrame(step);
  return stop;
}

/** Tells Ask about a right-click on the photo. True when Ask took it. */
export function announceAskArea(detail: CanvasContextPoint & Readonly<{ layerIds: readonly string[]; pickLayer: () => void }>): boolean {
  return !window.dispatchEvent(new CustomEvent('gimpshop:ask-area-context', { cancelable: true, detail }));
}
