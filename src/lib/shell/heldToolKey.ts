import type { ToolId } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';

import { hasLiveCanvasDraft } from './canvasDraftUndo';

/** A key let go sooner than this was a tap, even when a quick hand had already pressed on the photo. */
export const TOOL_KEY_HOLD_MS = 250;

interface HeldToolKey {
  readonly code: string;
  readonly tool: ToolId;
  readonly before: ToolId;
  readonly at: number;
  used: boolean;
  released: boolean;
}

let held: HeldToolKey | null = null;
let pressing = false;

/** Picks the tool a bare key names, and remembers the one before it for as long as the key stays down. */
export function pickToolByKey(event: KeyboardEvent, tool: ToolId): void {
  const { activeTool, setActiveTool } = useEditorStore.getState();
  held = { code: event.code, tool, before: activeTool, at: performance.now(), used: false, released: false };
  setActiveTool(tool);
}

/** The tool before comes back, unless another was picked since or the held one left something unfinished on the photo. */
function comeBack(): void {
  const key = held;
  held = null;
  if (!key || key.before === key.tool || hasLiveCanvasDraft()) return;
  const { activeTool, setActiveTool } = useEditorStore.getState();
  if (activeTool === key.tool) setActiveTool(key.before);
}

/**
 * Hold a tool's key, use the tool on the photo, let go: the tool before comes back, as in Photoshop. A tap, or a key
 * held without touching the photo, changes the tool for good. Returns the function that stops listening.
 */
export function listenForHeldToolKey(): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    // A held M would step through the marquee shapes, and a held T would type itself into the text it had just begun.
    if (event.repeat && event.code === held?.code) event.preventDefault();
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (!held || event.code !== held.code) return;
    if (!held.used || performance.now() - held.at < TOOL_KEY_HOLD_MS) held = null;
    // The stroke under way finishes with its own tool.
    else if (pressing) held.released = true;
    else comeBack();
  };
  const onPointerDown = (event: PointerEvent) => {
    if (!(event.target instanceof Element) || !event.target.closest('#canvas-workspace')) return;
    pressing = true;
    if (held) held.used = true;
  };
  const onPointerEnd = () => {
    pressing = false;
    // After the canvas has taken the release.
    if (held?.released) window.setTimeout(() => { if (held?.released) comeBack(); }, 0);
  };
  const forget = () => { held = null; pressing = false; };

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('pointerup', onPointerEnd, true);
  window.addEventListener('pointercancel', onPointerEnd, true);
  window.addEventListener('blur', forget);
  return () => {
    forget();
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('pointerup', onPointerEnd, true);
    window.removeEventListener('pointercancel', onPointerEnd, true);
    window.removeEventListener('blur', forget);
  };
}
