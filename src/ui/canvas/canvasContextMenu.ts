import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { countNoun } from '@/lib/shell/copyFormat';
import { transformGeometryCopy } from '@/lib/shell/transformGeometryCopy';
import type { TransformMode } from '@/model/EditorValueTypes';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

/** What a right-click on the photo is about. Its rows act on exactly this. */
export type CanvasThing =
  | Readonly<{ kind: 'guide'; guideId: string }>
  | Readonly<{ kind: 'selection' | 'layers' | 'canvas' }>
  | Readonly<{ kind: 'photo' | 'layer' | 'text' | 'shape' | 'group' | 'adjustment'; layerId: string }>;

/** Where on the photo a right-click landed, in document pixels, and what was there. */
export interface CanvasContextPoint {
  readonly documentId: string;
  readonly x: number;
  readonly y: number;
  readonly thing?: CanvasThing;
}

export const CANVAS_ASK_COMMAND_ID = 'editor.window.agent-run';

export type CanvasContextIcon =
  | 'actual' | 'arrange' | 'ask' | 'behind' | 'canvas' | 'center' | 'copy' | 'crop' | 'delete' | 'deselect' | 'duplicate' | 'fill' | 'fit' | 'group'
  | 'hide' | 'invert' | 'layers' | 'lock' | 'mask' | 'modify' | 'new' | 'outline' | 'paste' | 'position' | 'refine' | 'replace'
  | 'flip-h' | 'flip-v' | 'reselect' | 'rotate-left' | 'rotate-right' | 'rulers' | 'select-all' | 'snap' | 'subject' | 'text' | 'transform' | TransformMode;

type RowCondition = 'usable' | 'selected' | 'unselected';
/** A registered command. With no label the row prints the command's own title, which turns with its state (Hide, Show). */
interface CommandRow { readonly id: string; readonly icon?: CanvasContextIcon; readonly label?: string; readonly when?: RowCondition; readonly danger?: true }
interface SubmenuRow { readonly submenu: string; readonly icon: CanvasContextIcon; readonly rows: readonly (CommandRow | null)[]; readonly when?: RowCondition }
/** Not in the command registry: the canvas's own actions on one text layer or one guide, the ways to pull a frame, and the layers underneath. */
interface CanvasActionRow { readonly action: 'edit-text' | 'edit-guide' | 'delete-guide' | 'pick-layer' | TransformMode; readonly icon: CanvasContextIcon; readonly label: string; readonly danger?: true }
type Row = CommandRow | SubmenuRow | CanvasActionRow | null;

const TRANSFORM: Row = { id: 'editor.edit.free-transform', icon: 'transform', label: 'Free Transform' };
const HIDE: Row = { id: 'editor.layer.toggle-layer', icon: 'hide' };
const ARRANGE: Row = {
  submenu: 'Arrange', icon: 'arrange', rows: [
    { id: 'editor.layer.move-layer-to-top', label: 'Move to Top' },
    { id: 'editor.layer.move-layer-up', label: 'Move Up' },
    { id: 'editor.layer.move-layer-down', label: 'Move Down' },
    { id: 'editor.layer.move-layer-to-bottom', label: 'Move to Bottom' },
  ],
};
const BEHIND: Row = { id: 'editor.layer.put-behind', icon: 'behind', label: 'Put Behind…', when: 'usable' };
const DUPLICATE: Row = { id: 'editor.layer.duplicate-layer', icon: 'duplicate', label: 'Duplicate' };
const DELETE: Row = { id: 'editor.layer.delete-layer', icon: 'delete', label: 'Delete Layer', danger: true };
const CENTER: Row = { id: 'editor.layer.center-layer-in-canvas', icon: 'center', label: 'Center in Canvas' };
const SUBJECT: Row = { id: 'editor.select.subject', icon: 'subject', label: 'Select Subject', when: 'unselected' };
const SELECT_ALL: Row = { id: 'editor.select.all', icon: 'select-all', label: 'Select All' };
const RESELECT: Row = { id: 'editor.select.reselect', icon: 'reselect', label: 'Reselect', when: 'usable' };
const DESELECT: Row = { id: 'editor.select.none', icon: 'deselect', label: 'Deselect', when: 'selected' };
const COPY: Row = { id: 'editor.edit.copy-composite', icon: 'copy', label: 'Copy' };
const PASTE: Row = { id: 'editor.edit.paste-place-image', icon: 'paste', label: 'Paste' };
const ASK: Row = { id: CANVAS_ASK_COMMAND_ID, icon: 'ask', label: 'Ask About This Area…' };
const PICK: Row = { action: 'pick-layer', icon: 'layers', label: 'Select Layer' };
const REPLACE_BACKGROUND: Row = { id: 'editor.select.replace-background', icon: 'replace', label: 'Replace Background…' };
/** With the Free Transform frame up, a right-click is about the frame: the other ways to pull it, then its turns. */
const PULLS = (['scale', 'distort', 'perspective'] as const).map((mode) => ({ action: mode, icon: mode, label: transformGeometryCopy[mode] }));
const TURNS: readonly Row[] = [
  { id: 'editor.layer.rotate-layer-90-cw', icon: 'rotate-right', label: 'Rotate 90° Clockwise', when: 'usable' },
  { id: 'editor.layer.rotate-layer-90-ccw', icon: 'rotate-left', label: 'Rotate 90° Counterclockwise', when: 'usable' },
  { id: 'editor.layer.flip-layer-horizontal', icon: 'flip-h', label: 'Flip Horizontal', when: 'usable' },
  { id: 'editor.layer.flip-layer-vertical', icon: 'flip-v', label: 'Flip Vertical', when: 'usable' },
];
/** Left out while the frame is up: Free Transform itself, and what finds or marks something in the photo. */
const NOT_IN_FRAME: ReadonlySet<Row> = new Set([TRANSFORM, SUBJECT, SELECT_ALL, RESELECT, REPLACE_BACKGROUND, ASK]);
const LAYER_END: readonly Row[] = [null, ASK, PICK, null, DELETE];

/** Families of rows by what was under the pointer. `null` is a rule. Six to ten show at a time. */
const CANVAS_CONTEXT_ROWS: Record<CanvasThing['kind'], readonly Row[]> = {
  photo: [
    SUBJECT, DESELECT, SELECT_ALL, RESELECT, REPLACE_BACKGROUND, null,
    TRANSFORM, DUPLICATE, { id: 'editor.layer.add-white-layer-mask', icon: 'mask', label: 'Add Mask', when: 'usable' }, null,
    COPY, PASTE, null,
    ASK, PICK,
  ],
  layer: [TRANSFORM, DUPLICATE, ARRANGE, BEHIND, HIDE, null, SUBJECT, DESELECT, COPY, PASTE, ...LAYER_END],
  text: [
    { action: 'edit-text', icon: 'text', label: 'Edit Text' }, TRANSFORM, DUPLICATE, ARRANGE, BEHIND, HIDE, null,
    CENTER, { id: 'editor.layer.copy-text-content', icon: 'copy', label: 'Copy Text' }, DESELECT, ...LAYER_END,
  ],
  shape: [
    TRANSFORM, DUPLICATE, ARRANGE, BEHIND, HIDE, null,
    CENTER, { id: 'editor.layer.vector-path-to-selection', icon: 'outline', label: 'Select Its Outline', when: 'unselected' }, DESELECT, ...LAYER_END,
  ],
  group: [TRANSFORM, DUPLICATE, ARRANGE, BEHIND, HIDE, { id: 'editor.layer.ungroup-layer', icon: 'group', label: 'Ungroup' }, null, DESELECT, COPY, PASTE, ...LAYER_END],
  adjustment: [DUPLICATE, ARRANGE, HIDE, null, DESELECT, COPY, PASTE, ...LAYER_END],
  layers: [
    TRANSFORM, { id: 'editor.layer.duplicate-selected-layers', icon: 'duplicate', label: 'Duplicate' },
    { id: 'editor.layer.group-selected-layers', icon: 'group', label: 'Group' }, { id: 'editor.layer.toggle-selected-layers', icon: 'hide' }, null,
    DESELECT, COPY, PASTE, null, ASK, PICK, null,
    { id: 'editor.layer.delete-selected-layers', icon: 'delete', label: 'Delete Layers', danger: true },
  ],
  selection: [
    { id: 'editor.select.none', icon: 'deselect', label: 'Deselect' }, { id: 'editor.select.invert', icon: 'invert', label: 'Invert' },
    { id: 'editor.select.refine-edge', icon: 'refine', label: 'Refine Edge…' },
    {
      submenu: 'Modify', icon: 'modify', rows: [
        { id: 'editor.select.transform-selection', label: 'Transform Selection' }, null,
        { id: 'editor.select.feather', label: 'Feather…' }, { id: 'editor.select.grow', label: 'Grow…' }, { id: 'editor.select.shrink', label: 'Shrink…' },
        { id: 'editor.select.smooth', label: 'Smooth…' }, { id: 'editor.select.border', label: 'Border…' }, null,
        { id: 'editor.select.save-selection', label: 'Save Selection…' },
      ],
    }, null,
    COPY, { id: 'editor.layer.layer-via-copy', icon: 'duplicate', label: 'Copy to New Layer' },
    { id: 'editor.layer.layer-via-cut', icon: 'crop', label: 'Cut to New Layer', when: 'usable' },
    { id: 'editor.layer.add-mask-from-selection', icon: 'mask', label: 'Mask the Layer to This', when: 'usable' },
    { id: 'editor.edit.fill', icon: 'fill', label: 'Fill…' }, { id: 'editor.edit.content-aware-fill', icon: 'fill', label: 'Content-Aware Fill' }, { id: 'editor.image.crop-to-selection', icon: 'crop', label: 'Crop to Selection' }, null,
    ASK,
  ],
  guide: [
    { action: 'edit-guide', icon: 'position', label: 'Set Position…' }, { action: 'delete-guide', icon: 'delete', label: 'Delete Guide' }, null,
    { id: 'editor.view.new-guide', icon: 'new', label: 'New Guide…' }, { id: 'editor.view.toggle-guides', icon: 'hide' },
    { id: 'editor.view.toggle-snap-to-guides', icon: 'snap' }, null,
    { id: 'editor.view.clear-guides', icon: 'delete', label: 'Clear All Guides', danger: true },
  ],
  canvas: [
    PASTE, { id: 'editor.layer.new-layer', icon: 'new', label: 'New Layer…' }, null,
    SELECT_ALL, DESELECT, RESELECT, null,
    { id: 'editor.view.fit-on-screen', icon: 'fit', label: 'Fit on Screen' }, { id: 'editor.view.actual-size', icon: 'actual', label: 'Actual Size' },
    { id: 'editor.view.toggle-rulers', icon: 'rulers' }, null,
    { id: 'editor.image.canvas-size', icon: 'canvas', label: 'Canvas Size…' },
  ],
};

export const CANVAS_CONTEXT_COPY = {
  layers: 'Select Layer',
  kind: { photo: 'Layer', layer: 'Layer', text: 'Text', shape: 'Shape', group: 'Group', adjustment: 'Adjustment' },
  selection: 'Selection',
  canvas: 'Canvas',
  layerCount: (count: number) => countNoun(count, 'layer'),
  size: (width: number, height: number) => `${Math.round(width)} × ${Math.round(height)} px`,
  guide: (orientation: 'horizontal' | 'vertical') => (orientation === 'vertical' ? 'Vertical guide' : 'Horizontal guide'),
  position: (position: number) => `${Math.round(position)} px`,
} as const;

export interface CanvasContextCommand {
  readonly kind: 'command';
  readonly command: EditorCommandSource;
  readonly label: string;
  readonly icon?: CanvasContextIcon;
  readonly danger?: boolean;
}
export type CanvasContextRow =
  | CanvasContextCommand
  | Readonly<{ kind: 'submenu'; label: string; icon: CanvasContextIcon; groups: readonly (readonly CanvasContextCommand[])[] }>
  | Readonly<{ kind: 'action'; action: CanvasActionRow['action']; label: string; icon: CanvasContextIcon; danger?: boolean }>;

function ruled<Source, Out>(rows: readonly (Source | null)[], read: (row: Source) => Out | null): Out[][] {
  const groups: Out[][] = [[]];
  for (const row of rows) {
    if (!row) { groups.push([]); continue; }
    const out = read(row);
    if (out) groups[groups.length - 1]!.push(out);
  }
  return groups.filter((group) => group.length > 0);
}

/** The rows for one thing whose command is registered now, in ruled groups. A build without Ask has no Ask row. */
export function canvasContextGroups(
  commands: readonly EditorCommandSource[], thing: CanvasThing,
  /** `frame`: how a corner of the Free Transform frame pulls now, or null while no frame is up. */
  facts: Readonly<{ hasSelection: boolean; frame: TransformMode | null; inside: boolean; locked: boolean }>,
): CanvasContextRow[][] {
  const byId = new Map(commands.map((command) => [command.id, command]));
  const command = (row: CommandRow): CanvasContextCommand | null => {
    const found = byId.get(row.id);
    if (!found || (row.when === 'usable' && !found.enabled) || (row.when === 'selected' && !facts.hasSelection)
      || (row.when === 'unselected' && facts.hasSelection) || (row.id === CANVAS_ASK_COMMAND_ID && !facts.inside)) return null;
    return { kind: 'command', command: found, label: row.label ?? found.title, icon: row.icon, danger: row.danger };
  };
  let rows = CANVAS_CONTEXT_ROWS[thing.kind];
  if (facts.frame && ('layerId' in thing || thing.kind === 'layers')) {
    // Only one layer's own pixels, words or shape can be bent; a group or several layers share a frame that scales and turns.
    const bends = !facts.locked && ['photo', 'layer', 'text', 'shape'].includes(thing.kind);
    rows = [...PULLS.filter(({ action }) => bends && action !== facts.frame), null, ...TURNS, null, ...rows.filter((row) => !NOT_IN_FRAME.has(row))];
  }
  // The lock is why most of the other rows are refused, so the way out of it comes first.
  const unlock: readonly Row[] = facts.locked ? [{ id: 'editor.layer.toggle-layer-lock', icon: 'lock' }, null] : [];
  return ruled<Exclude<Row, null>, CanvasContextRow>([...unlock, ...rows], (row) => {
    if ('id' in row) return command(row);
    if ('action' in row) return { kind: 'action', ...row };
    const groups = ruled(row.rows, command);
    return groups.length > 0 ? { kind: 'submenu', label: row.submenu, icon: row.icon, groups } : null;
  });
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
  let removeKey = () => {};
  const stop = () => {
    window.cancelAnimationFrame(frame);
    window.removeEventListener('pointerdown', stop, true);
    removeKey();
  };
  const step = () => {
    if (announce() !== 'waiting' || performance.now() > limit) { stop(); return; }
    frame = window.requestAnimationFrame(step);
  };
  window.addEventListener('pointerdown', stop, true);
  removeKey = addCanvasKeyListener(window, 'keydown', stop, { capture: true, runsBehindHub: 'stops waiting to mark an area for Ask; changes nothing' });
  frame = window.requestAnimationFrame(step);
  return stop;
}

/** Tells Ask about a right-click on the photo. True when Ask took it. */
export function announceAskArea(detail: CanvasContextPoint & Readonly<{ layerIds: readonly string[]; pickLayer: () => void }>): boolean {
  return !window.dispatchEvent(new CustomEvent('gimpshop:ask-area-context', { cancelable: true, detail }));
}
