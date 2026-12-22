/**
 * The on-canvas brush resize drag: Alt+right-drag, or Ctrl+Alt+left-drag (the Mac habit).
 * Sideways motion sets the size and vertical motion the hardness, around the press point.
 * Pure steps plus the context-menu fence; `useCanvasInteraction.ts` owns the session.
 */
import { healEffectiveDiameter, healEffectiveHardness, HEAL_HARDNESS_MAX, HEAL_HARDNESS_MIN_AUTOMATIC } from '@/lib/shell/healReadout';
import { brushKeyPatch, clampBrushSize } from '@/lib/shell/keymap';
import { LIQUIFY_SIZE_MAX, LIQUIFY_SIZE_MIN } from '@/lib/shell/toolStatus';
import type { ToolOptionsState } from '@/model/EditorValueTypes';
import { toolHasFamily, type ToolId } from '@/model/toolRegistry';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

/** Vertical drift, in screen pixels, that a level size drag may have before hardness moves. */
const HARDNESS_SLOP_PX = 8;
const HARDNESS_PER_PX = 0.5;
/** Windows raises the menu after the release; long enough for that, short enough not to eat the next one. */
const MENU_AFTER_RELEASE_MS = 100;

type BrushResizePatch = Partial<Pick<ToolOptionsState, 'brushSize' | 'brushHardness' | 'healHardness' | 'liquifySize'>>;

export interface BrushResizeSession {
  readonly pointerId: number;
  readonly origin: LocalPoint;
  readonly tool: ToolId;
  /** The option values before the press; Escape and a cancelled pointer write them back. */
  readonly start: BrushResizePatch;
  readonly automaticHeal: boolean;
}

export function isBrushResizePress(
  event: Readonly<{ altKey: boolean; button: number; ctrlKey: boolean; metaKey: boolean; pointerType: string }>,
  tool: ToolId,
): boolean {
  return event.altKey && !event.metaKey && event.pointerType !== 'touch' && toolHasFamily(tool, 'brush-cursor')
    && (event.button === 2 || (event.button === 0 && event.ctrlKey));
}

export function beginBrushResize(pointerId: number, origin: LocalPoint, tool: ToolId, options: ToolOptionsState): BrushResizeSession {
  // The Shift+[ rule already knows which tools show a Hardness slider.
  const hasHardness = brushKeyPatch(tool, options, { direction: 1, kind: 'hardness' }) !== null;
  return {
    pointerId,
    origin,
    tool,
    start: {
      ...(tool === 'liquify' ? { liquifySize: options.liquifySize } : { brushSize: options.brushSize }),
      ...(!hasHardness ? {} : tool === 'heal' ? { healHardness: options.healHardness } : { brushHardness: options.brushHardness }),
    },
    automaticHeal: options.healAutomatic === true,
  };
}

/** The options for the pointer at `point`, and the `Size · Hardness` text beside the ring. */
export function stepBrushResize(session: BrushResizeSession, point: LocalPoint, zoom: number): { patch: BrushResizePatch; text: string } {
  const { automaticHeal, origin, start, tool } = session;
  const sizeDelta = Math.round((point.x - origin.x) / Math.max(0.001, zoom));
  const rise = origin.y - point.y;
  const hardnessDelta = Math.round(Math.sign(rise) * Math.max(0, Math.abs(rise) - HARDNESS_SLOP_PX) * HARDNESS_PER_PX);
  const patch: BrushResizePatch = {};
  let shown: number;

  // No motion on an axis keeps the stored value, which Heal may only show clamped.
  if (start.liquifySize !== undefined) {
    shown = sizeDelta === 0 ? start.liquifySize : Math.min(LIQUIFY_SIZE_MAX, Math.max(LIQUIFY_SIZE_MIN, Math.round(start.liquifySize + sizeDelta)));
    patch.liquifySize = shown;
  } else {
    const stored = start.brushSize ?? 1;
    const from = tool === 'heal' ? healEffectiveDiameter(stored, automaticHeal) : stored;
    shown = sizeDelta === 0 ? from : clampBrushSize(from + sizeDelta, tool, automaticHeal);
    patch.brushSize = sizeDelta === 0 ? stored : shown;
  }

  let hardness = null as number | null;
  if (start.healHardness !== undefined) {
    const from = healEffectiveHardness(start.healHardness, automaticHeal);
    hardness = Math.min(HEAL_HARDNESS_MAX, Math.max(automaticHeal ? HEAL_HARDNESS_MIN_AUTOMATIC : 0, from + hardnessDelta));
    patch.healHardness = hardnessDelta === 0 ? start.healHardness : hardness;
  } else if (start.brushHardness !== undefined) {
    hardness = Math.min(100, Math.max(0, start.brushHardness + hardnessDelta));
    patch.brushHardness = hardness;
  }

  const size = `${Math.round(shown)} px`;
  return { patch, text: hardness === null ? size : `${size} · ${Math.round(hardness)}%` };
}

/**
 * Swallows the context menu this press raises: at the press on a Mac and Linux, after the
 * release on Windows, and wherever the pointer is by then. It retires itself.
 */
export function fenceContextMenu(): void {
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const retire = () => {
    window.removeEventListener('contextmenu', swallow, true);
    window.removeEventListener('pointerdown', retire, true);
    window.removeEventListener('pointerup', retireSoon, true);
    window.removeEventListener('pointercancel', retireSoon, true);
  };
  const retireSoon = () => { window.setTimeout(retire, MENU_AFTER_RELEASE_MS); };
  window.addEventListener('contextmenu', swallow, true);
  window.addEventListener('pointerdown', retire, true);
  window.addEventListener('pointerup', retireSoon, true);
  window.addEventListener('pointercancel', retireSoon, true);
}
