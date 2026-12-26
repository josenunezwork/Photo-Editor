import { X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useCanvasDraftHistoryStore } from '@/lib/shell/canvasDraftHistory';
import { useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import type { ToolId } from '@/model/EditorValueTypes';
import { TOOL_LABELS } from '@/model/toolRegistry';
import { useEditorStore } from '@/state/editorStore';
import { BUTTON_CHIP_GHOST, BUTTON_ICON_SMALL } from '@/ui/primitives/buttonStyles';
import { moveToolHoldsSelectedPixels } from '@/ui/canvas/hooks/useSelectedPixelsMove';
import { useReadyShapeArm } from '@/ui/layout/readyShapeArm';
import { MOTION_MS, usePresence } from '@/ui/primitives/motion';
import { Tooltip } from '@/ui/primitives/Tooltip';

import { GestureDrawing } from './GestureDrawing';
import { toolLesson } from './toolHintLessons';
import { useToolHintMemory } from './toolHintMemory';
import { useToolHintPlace } from './toolHintPlace';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

const DRAG_PX = 6;
const DONE_MS = MOTION_MS.reveal;
const FAREWELL_MS = 4000;
const OVER_PHOTO_CLASS = 'pointer-events-none shadow-floating transition-opacity duration-[var(--mo-exit)] [:active>&:not(:active)]:opacity-0 [&_button]:pointer-events-auto';

function KeyCap({ children }: { readonly children: string }) {
  return <kbd className="inline-flex h-5 shrink-0 items-center rounded-mark bg-control-fill px-1.5 font-sans text-[11px] font-medium text-primary shadow-[inset_0_0_0_1px_var(--hairline)]">{children}</kbd>;
}

/** Calls `onMade` when the hand has made the picked tool's gesture on the photo. */
function useGestureMade(onMade: (tool: ToolId) => void): void {
  const made = useRef(onMade);
  useEffect(() => { made.current = onMade; });
  useEffect(() => {
    const workspace = document.getElementById('canvas-workspace');
    if (!workspace) return undefined;
    let press: { id: number; x: number; y: number; far: number; alt: boolean; tool: ToolId } | null = null;
    let space = false;
    const onKey = (event: KeyboardEvent) => { if (event.code === 'Space') space = event.type === 'keydown'; };
    const onDown = (event: PointerEvent) => {
      const onPhoto = event.target === workspace || (event.target instanceof Element && event.target.hasAttribute('data-canvas-tool-surface'));
      // Space-drag pans whatever tool is in hand, so it teaches nothing about that tool.
      press = onPhoto && event.button === 0 && !space
        ? { id: event.pointerId, x: event.clientX, y: event.clientY, far: 0, alt: event.altKey, tool: useEditorStore.getState().activeTool } : null;
    };
    // A loop ends where it began, so a drag is measured at its farthest.
    const reach = (event: PointerEvent) => { if (press && press.id === event.pointerId) press.far = Math.max(press.far, Math.hypot(event.clientX - press.x, event.clientY - press.y)); };
    const onEnd = (event: PointerEvent) => {
      reach(event);
      if (!press || press.id !== event.pointerId) return;
      const { far, alt, tool } = press;
      press = null;
      if (event.type === 'pointercancel') return;
      const { made: need } = toolLesson(tool, useEditorStore.getState().toolOptions);
      if (need === 'press' || (need === 'drag' && far >= DRAG_PX) || (need === 'alt-press' && alt)) made.current(tool);
    };
    workspace.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', reach, true);
    window.addEventListener('pointerup', onEnd, true);
    window.addEventListener('pointercancel', onEnd, true);
    const spaceBehindHub = 'remembers whether Space is held, so a pan is not taken for the tool’s gesture; changes nothing';
    const removeKeyDown = addCanvasKeyListener(window, 'keydown', onKey, { capture: true, runsBehindHub: spaceBehindHub });
    const removeKeyUp = addCanvasKeyListener(window, 'keyup', onKey, { capture: true, runsBehindHub: spaceBehindHub });
    return () => {
      workspace.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', reach, true);
      window.removeEventListener('pointerup', onEnd, true);
      window.removeEventListener('pointercancel', onEnd, true);
      removeKeyDown();
      removeKeyUp();
    };
  }, []);
}

/** Read when the selection, the layer or what is being edited changes, and not on every step of a drag. */
function useMovesSelection(asked: boolean): boolean {
  const selection = useEditorStore((state) => state.document?.selection ?? null);
  const layerId = useEditorStore((state) => state.document?.activeLayerId ?? null);
  const chosen = useEditorStore((state) => state.selectedLayerIds);
  const target = useEditorStore((state) => state.activeEditTarget);
  return useMemo(
    () => asked && selection !== null && moveToolHoldsSelectedPixels(useEditorStore.getState().document),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the layer, the chosen layers and the edit target are read from the store
    [asked, selection, layerId, chosen, target],
  );
}

/**
 * The picked tool's one gesture, drawn beside the photo until the hand has made it once. It stands in the empty
 * strip above the photo, clear of the selection bar, and steps aside while a notice, a mask view or a Look's name stands there.
 * A photo zoomed in reaches under it: then it takes the end of the strip away from the selection and the hand, lets
 * presses through, and is gone while the hand draws;
 * Crop's own bar is up there, so Crop's hint stands below, where the next-steps strip makes room during a crop;
 * in the narrow half of Two Up the view bar reaches that corner, so the hint stands above it, where its buttons can be seen.
 * It steps aside for the Less and More card of a fresh adjustment, which takes the same strip.
 */
export function ToolHint() {
  const tool = useEditorStore((state) => state.activeTool);
  const options = useEditorStore((state) => state.toolOptions);
  const rulers = useEditorStore((state) => state.showRulers);
  const quickMask = useEditorStore((state) => state.quickMaskActive);
  // With rulers, or during a crop, the selection bar stands where the hint would.
  const seatTaken = useEditorStore((state) => Boolean(state.document?.selection) && (state.showRulers || state.activeTool === 'crop'));
  const askOpen = useAgentWorkspaceStore((state) => __AGENT_RUNS__ && state.open);
  const draftOnPhoto = useCanvasDraftPresent();
  const typing = useCanvasDraftHistoryStore((state) => state.draft !== null);
  const { off, learned, learn, setOff } = useToolHintMemory();
  const [done, setDone] = useState<ToolId | null>(null);
  const [farewell, setFarewell] = useState(false);
  const [replay, setReplay] = useState(0);
  if (farewell && !off) setFarewell(false);
  const showFarewell = farewell && off;

  useGestureMade((made) => {
    const memory = useToolHintMemory.getState();
    if (memory.off || memory.learned.includes(made)) return;
    memory.learn(made);
    setDone(made);
  });
  useEffect(() => {
    if (!done) return undefined;
    const timer = window.setTimeout(() => { setDone(null); }, DONE_MS);
    return () => { window.clearTimeout(timer); };
  }, [done]);
  useEffect(() => {
    if (!farewell) return undefined;
    const timer = window.setTimeout(() => { setFarewell(false); }, FAREWELL_MS);
    return () => { window.clearTimeout(timer); };
  }, [farewell]);

  const free = !askOpen && !draftOnPhoto && !typing && !quickMask && !seatTaken;
  // What it said stays readable while it leaves, even when the next tool is already in hand.
  const [said, setSaid] = useState({ tool, farewell: showFarewell });
  const [card, setCard] = useState<HTMLElement | null>(null);
  const { end, overPhoto } = useToolHintPlace(card, said.tool);
  const teaching = free && !off && (!learned.includes(tool) || (done === tool && !overPhoto));
  const { mounted, leaving } = usePresence(teaching || showFarewell, MOTION_MS.exit);
  if (!leaving && mounted && (said.tool !== tool || said.farewell !== showFarewell)) setSaid({ tool, farewell: showFarewell });
  const movesSelection = useMovesSelection(mounted && said.tool === 'move');
  const readyShape = useReadyShapeArm((state) => state.armed !== null);
  if (!mounted) return null;

  const lesson = toolLesson(said.tool, options, movesSelection, readyShape);
  const finished = done === said.tool || (leaving && learned.includes(said.tool));
  return (
    <div
      aria-label={said.farewell ? 'Hints' : `${TOOL_LABELS[said.tool]} hint`}
      className={`absolute z-[19] flex h-10 max-w-[calc(100%-24px)] items-center gap-2.5 whitespace-nowrap rounded-floating border border-border floating-material p-1 pr-1.5 text-[12px] ${end === 'right' ? 'right-3' : rulers ? 'left-10' : 'left-3'} ${said.tool === 'crop' ? 'bottom-3 [body:has([data-two-up-pane])_&]:bottom-16 [body:has([data-instant-effect-pill])_&]:invisible' : rulers ? 'top-9' : 'top-2'} ${leaving ? 'pointer-events-none opacity-0 transition-opacity duration-[var(--mo-exit)] ease-in' : 'mo-reveal'} ${overPhoto ? OVER_PHOTO_CLASS : 'shadow-raised [:active>&:not(:active)]:pointer-events-none'} [body:has([data-notification-tone],[data-editor-notice-seat]_.editor-notice,[data-selection-refinement])_&]:invisible`}
      data-tool-hint={said.farewell ? 'off' : said.tool}
      key={end}
      ref={setCard}
      onPointerEnter={() => { setReplay((count) => count + 1); }}
      role="note"
    >
      {said.farewell ? <>
        <span className="pl-2 text-secondary">Hints are off</span>
        <button className={BUTTON_CHIP_GHOST} onClick={() => { setOff(false); setFarewell(false); }} type="button">Turn on</button>
      </> : <>
        <span className="relative">
          <GestureDrawing picture={lesson.picture} replay={replay} />
          {finished ? <span className="absolute inset-0 grid place-items-center rounded-inner bg-panel-raised text-primary"><svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 16 16"><path className="mo-tick" d="M3 8.5L6.5 12L13 4.5" pathLength="1" /></svg></span> : null}
        </span>
        <span className="flex items-center gap-1.5 font-medium text-primary">
          {lesson.hold ? <KeyCap>{lesson.hold}</KeyCap> : null}{lesson.does}
        </span>
        {lesson.also ? <span className="flex items-center gap-1.5 text-secondary">{lesson.also[0].split(' ').map((key) => <KeyCap key={key}>{key}</KeyCap>)}{lesson.also[1]}</span> : null}
        <span className="flex items-center border-l border-hairline pl-1.5">
          <Tooltip content="Stop showing hints for every tool" side="bottom">
            <button className={BUTTON_CHIP_GHOST} onClick={() => { setOff(true); setFarewell(true); }} type="button">Hints off</button>
          </Tooltip>
          <Tooltip content="Got it" side="bottom">
            <button aria-label="Close this hint" className={BUTTON_ICON_SMALL} onClick={() => { learn(said.tool); }} type="button"><X aria-hidden="true" className="size-3.5" /></button>
          </Tooltip>
        </span>
      </>}
    </div>
  );
}
