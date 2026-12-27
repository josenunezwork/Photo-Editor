import { paintForegroundColor, paintBackgroundColor } from '@/state/slices/workspaceSlice';
import type { LucideIcon } from 'lucide-react';
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { clsx } from 'clsx';

import {
  ChevronDown,
  ChevronUp,
  Crop,
  Hand,
  Lasso,
  MoreHorizontal,
  MousePointer2,
  Move,
  Ruler,
  SquareDashed,
  Type,
  Waves,
  ZoomIn,
} from 'lucide-react';
import { Bandage, Brush, DefaultColors, DodgeBurn, Droplet, Eraser, GradientSwatch, HistoryBrush, Magnet, PaintBucket, PenTool, Pencil, Pipette, QuickSelect, Shapes, Smudge, Sponge, Stamp, SwapColors, TransformBox, WandSparkles } from '@/ui/icons/toolIcons';

import { useEditorStore } from '@/state/editorStore';
import { sameDocumentWhileDrafting, useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { useHistoryBrushRefusal } from '@/state/historyBrushStore';
import type { ToolId } from '@/model/EditorValueTypes';
import { activeLayerOf } from '@/model/Layer';
import { ESSENTIAL_TOOL_IDS, MORE_TOOL_IDS, toolDefinition, toolHasFamily, toolRailSlots, type ToolRailFamily } from '@/model/toolRegistry';
import { SHORTCUTS, ariaKeyShortcut } from '@/lib/shell/keymap';
import { maskHintState, toolTooltipMeta } from '@/lib/shell/statusHintText';
import { useAskAreaHint } from './askAreaHint';
import { glideViewportChange } from '@/lib/shell/viewportGlide';
import { useTriedColor } from '@/lib/shell/triedColor';
import { TOOLBAR_MORE_STOP_KEY, type ToolbarStop, toolbarRovingKeyboardAction } from '@/lib/shell/toolbarNav';
import {
  type ToolbarColorTarget,
} from '@/lib/shell/toolbarColors';
import {
  toolbarColorAriaLabel,
  toolbarColorTooltip,
  toolbarResetColorsAriaLabel,
  toolbarResetColorsTooltip,
  toolbarSwapColorsAriaLabel,
  toolbarSwapColorsTooltip,
} from '@/lib/shell/toolbarColorLabels';
import { ColorSwatch, Dropdown, type DropdownItem, IconButton, Tooltip } from '@/ui/primitives';
import { ACTIVE_MARK_CLASS_NAME } from '@/ui/primitives/IconButton';
import { MOTION_EASE, MOTION_MS, motionStill } from '@/ui/primitives/motion';
import { GLIDE_TARGET_ATTRIBUTE, useGlidingMark } from '@/ui/primitives/useGlidingMark';

import { layerSetTarget } from '@/lib/layer/layerSetTransform';
import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { toolPressRefusal } from '@/ui/canvas/hooks/toolPressBlock';
import { BUTTON_ICON_SMALL } from '@/ui/primitives/buttonStyles';
import { TOOLBAR_COPY } from './toolbarCopy';
import { ToolSlotFlyout, type ToolSlotFlyoutSeat } from './ToolSlotFlyout';

interface ToolbarEntry {
  id: ToolId;
  icon: LucideIcon;
}

/**
 * The one per-tool record that stays out of `@/model/toolRegistry`: icons are React components, and
 * the model layer must not import lucide — every layer imports the registry, so an icon map there
 * would drag lucide into cold chunks. Exhaustive by type; the registry owns every other tool fact.
 */
export const toolIcons: Record<ToolId, LucideIcon> = {
  move: Move,
  transform: TransformBox,
  marquee: SquareDashed,
  lasso: Lasso,
  magneticLasso: Magnet,
  directSelect: MousePointer2,
  wand: WandSparkles,
  quickSelect: QuickSelect,
  crop: Crop,
  brush: Brush,
  pencil: Pencil,
  eraser: Eraser,
  bucket: PaintBucket,
  gradient: GradientSwatch,
  clone: Stamp,
  heal: Bandage,
  historyBrush: HistoryBrush,
  dodgeBurn: DodgeBurn,
  sponge: Sponge,
  blurSharpen: Droplet,
  smudge: Smudge,
  liquify: Waves,
  text: Type,
  pen: PenTool,
  shape: Shapes,
  picker: Pipette,
  measure: Ruler,
  zoom: ZoomIn,
  hand: Hand,
};

const toolbarEntry = (id: ToolId): ToolbarEntry => ({ id, icon: toolIcons[id] });

type ToolbarOverflow = Readonly<{ atEnd: boolean; atStart: boolean; present: boolean }>;
const NO_TOOLBAR_OVERFLOW: ToolbarOverflow = { atEnd: true, atStart: true, present: false };
const TOOLBAR_OVERFLOW_HINT_ID = 'editor-tool-overflow-hint';
const TOOLBAR_KEYBOARD_HINT_ID = 'editor-tool-keyboard-hint';
/** How long a press on a shared slot is held before its other tools open. */
const SLOT_HOLD_MS = 250;

function scrollBehavior(): ScrollBehavior {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

function revealToolbarStop(
  viewport: HTMLDivElement | null,
  button: HTMLButtonElement | undefined,
  behavior: ScrollBehavior,
) {
  if (!viewport || !button || !viewport.contains(button)) {
    return;
  }

  const viewportBounds = viewport.getBoundingClientRect();
  const buttonBounds = button.getBoundingClientRect();
  const visibleTop = viewportBounds.top + viewport.clientTop;
  let visibleBottom = visibleTop + viewport.clientHeight;
  const moreBlock = viewport.querySelector<HTMLElement>('[data-toolbar-more]');

  // Direct stops must clear the entire pinned block, including its divider
  // and padding. More itself uses the full viewport because it is the cover.
  if (moreBlock && !moreBlock.contains(button)) {
    visibleBottom = Math.max(visibleTop, Math.min(visibleBottom, moreBlock.getBoundingClientRect().top));
  }

  const delta = buttonBounds.top < visibleTop
    ? buttonBounds.top - visibleTop
    : Math.max(0, buttonBounds.bottom - visibleBottom);

  // An immediate focus reveal also cancels an earlier smooth rail scroll,
  // even when the button already fits, so that scroll cannot carry it away.
  if (delta !== 0 || behavior === 'auto') {
    viewport.scrollTo({ behavior, top: viewport.scrollTop + delta });
  }
}

/** The height the tool column has when no chevron is shown: the rail less its padding and colour foot. */
function toolRoom(rail: HTMLElement, foot: HTMLElement): number {
  const view = rail.ownerDocument.defaultView;
  const railStyle = view?.getComputedStyle(rail);
  const footStyle = view?.getComputedStyle(foot);
  const px = (value: string | undefined) => Number.parseFloat(value ?? '') || 0;

  return rail.clientHeight - px(railStyle?.paddingTop) - px(railStyle?.paddingBottom)
    - foot.offsetHeight - px(footStyle?.marginTop) - px(footStyle?.marginBottom);
}

function focusedToolbarStopKey(
  viewport: HTMLDivElement | null,
  buttons: ReadonlyMap<string, HTMLButtonElement>,
): string | null {
  if (!viewport) {
    return null;
  }

  const focused = viewport.ownerDocument.activeElement;

  for (const [key, button] of buttons) {
    if (button === focused && viewport.contains(button)) {
      return key;
    }
  }

  return null;
}

function toolbarFocusTargetVisible(element: HTMLElement): boolean {
  return element.isConnected
    && !element.closest('[inert], [hidden], [aria-hidden="true"]')
    && element.getClientRects().length > 0
    && element.ownerDocument.defaultView?.getComputedStyle(element).visibility === 'visible';
}

// Order and the Essentials/More split come from the registry, so a new tool appears here by
// declaring `toolbarGroup` there rather than by editing three parallel lists.
const moreTools: ToolbarEntry[] = MORE_TOOL_IDS.map(toolbarEntry);

/** One seat of the rail: the tools that take turns in it. `key` is the first of them and never changes. */
interface ToolSlot {
  key: ToolId;
  tools: readonly ToolId[];
}

const proSlots: readonly ToolSlot[] = toolRailSlots().map((ids) => ({ key: ids[0], tools: ids }));
const essentialsSlots: readonly ToolSlot[] = ESSENTIAL_TOOL_IDS.map((id) => ({ key: id, tools: [id] }));

/** The tool each shared slot last held. Outside React, so it outlives the rail while Projects or the clean view is open. */
const lastInSlot = new Map<ToolId, ToolId>();

/** Whether the tool at `index` opens a new family, so the More list heads it. */
const opensFamily = (list: readonly ToolbarEntry[], index: number) => index > 0
  && toolDefinition(list[index].id).railFamily !== toolDefinition(list[index - 1].id).railFamily;

/** The Pro rail parts its slots into what a person is doing: placing and selecting, painting, drawing, looking. */
const PRO_GROUP: Record<ToolRailFamily, number> = { arrange: 0, select: 0, crop: 0, paint: 1, fill: 1, retouch: 1, draw: 2, view: 3 };
const opensProGroup = (index: number) => index > 0
  && PRO_GROUP[toolDefinition(proSlots[index].key).railFamily] !== PRO_GROUP[toolDefinition(proSlots[index - 1].key).railFamily];

/**
 * The two colour chips change places: each starts where the other stood, at its size, and travels home.
 * The colours have already changed, so only the transform moves. The background chip stays on top for the first
 * half, which keeps the first frame identical to the one before the press.
 */
function tradeChips(foreground: HTMLElement | null, background: HTMLElement | null) {
  if (!foreground || !background || motionStill() || typeof foreground.animate !== 'function') return;
  const travel = (chip: HTMLElement, from: HTMLElement, under: boolean) => {
    for (const running of chip.getAnimations()) if (running.id === 'trade') running.cancel();
    const start = `translate(${from.offsetLeft - chip.offsetLeft}px, ${from.offsetTop - chip.offsetTop}px) scale(${from.offsetWidth / chip.offsetWidth})`;
    chip.animate(
      [{ transform: start, transformOrigin: '0 0', zIndex: under ? 1 : 0 }, { transform: 'none', transformOrigin: '0 0', zIndex: 0 }],
      { id: 'trade', duration: MOTION_MS.move, easing: MOTION_EASE.out },
    );
  };
  travel(foreground, background, false);
  travel(background, foreground, true);
}

export function Toolbar() {
  const activeTool = useEditorStore((state) => state.activeTool);
  const experienceMode = useEditorStore((state) => state.experienceMode);
  // Never shows effect values: holds the pre-drag document through a Properties slider drag.
  const document = useDocumentExceptEffectPreview();
  const activeEditTarget = useEditorStore((state) => state.activeEditTarget);
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  const fitToWindow = useEditorStore((state) => state.fitToWindow);
  const actualSize = useEditorStore((state) => state.actualSize);
  // The painters' shortcut: double-click Hand to fit the photo, Zoom for 100 %.
  const handleViewToolDoubleClick = useCallback((tool: ToolId) => {
    if (tool === 'hand') glideViewportChange(useEditorStore.getState, fitToWindow);
    else if (tool === 'zoom') glideViewportChange(useEditorStore.getState, actualSize);
  }, [actualSize, fitToWindow]);
  const foregroundColor = useEditorStore(paintForegroundColor);
  const backgroundColor = useEditorStore(paintBackgroundColor);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);
  // Each tick previews the colour without touching Recent; ColorSwatch adds the settled colour when it closes.
  const previewForeground = useCallback((color: string) => setForegroundColor(color, false), [setForegroundColor]);
  const previewBackground = useCallback((color: string) => setBackgroundColor(color, false), [setBackgroundColor]);
  const swapColors = useEditorStore((state) => state.swapColors);
  const resetColors = useEditorStore((state) => state.resetColors);
  const foregroundChipRef = useRef<HTMLSpanElement>(null);
  const backgroundChipRef = useRef<HTMLSpanElement>(null);
  const triedForeground = useTriedColor('foreground'), triedBackground = useTriedColor('background');
  const chipColors = useRef([foregroundColor, backgroundColor]);
  // Reset, a mask target and a picked colour can all exchange the same two values, and those stay instant: only a
  // press of Swap or its key marks the change as a trade.
  const swapPressed = useRef(false);
  useEffect(() => {
    const noteSwapKey = (event: KeyboardEvent) => { swapPressed.current = event.key.toUpperCase() === SHORTCUTS.swapColors; };
    window.addEventListener('keydown', noteSwapKey, true);
    return () => { window.removeEventListener('keydown', noteSwapKey, true); };
  }, []);
  useLayoutEffect(() => {
    const [foreground, background] = chipColors.current;
    if (foreground === foregroundColor && background === backgroundColor) return;
    const pressed = swapPressed.current;
    swapPressed.current = false;
    chipColors.current = [foregroundColor, backgroundColor];
    if (pressed && foreground === backgroundColor && background === foregroundColor) tradeChips(foregroundChipRef.current, backgroundChipRef.current);
  }, [backgroundColor, foregroundColor]);
  const quickMaskActive = useEditorStore((state) => state.quickMaskActive);
  const activeLayer = activeLayerOf(document);
  const editingMask = Boolean(activeLayer && activeEditTarget?.layerId === activeLayer.id && activeEditTarget.kind === 'mask' && activeLayer.hasMask);
  const selectedLayerIds = useEditorStore((state) => state.selectedLayerIds);
  const transformMode = useEditorStore((state) => state.toolOptions.transformMode);
  const cloneSourceArmed = useEditorStore((state) => state.toolOptions.cloneSourceArmed);
  const hintContext = {
    transformMode,
    transformsSet: layerSetTarget(document, activeLayer?.id, selectedLayerIds) !== null,
    activeLayer: document && activeLayer ? { locked: layerHasLockedAncestry(document, activeLayer), transparencyLocked: activeLayer.transparencyLocked, type: activeLayer.type, vector: Boolean(activeLayer.vector) } : null,
    editingMask,
    maskState: maskHintState(activeLayer),
    hasDocument: document !== null,
    hasSelection: Boolean(document?.selection?.bounds),
    quickMaskActive,
    pressRefusal: toolPressRefusal({
      document, activeEditTarget, quickMaskActive, cloneSourceArmed: cloneSourceArmed === true, selectedLayerIds, historyRefusal: useHistoryBrushRefusal(),
    }),
  };
  // An armed Ask Point or Brush takes the canvas's clicks from the active tool, so
  // that tool's tooltip says what Ask will do; the others still describe the tool
  // a person would switch to.
  const askAreaHint = useAskAreaHint();
  const askHintContext = { ...hintContext, ...askAreaHint };
  const askAreaArmed = askAreaHint.askAreaToolMode !== 'idle';
  const metaFor = (toolId: ToolId) => toolTooltipMeta(toolId, toolId === activeTool ? askHintContext : hintContext);
  const pro = experienceMode === 'pro';
  const slots = pro ? proSlots : essentialsSlots;
  const activeSlotKey = slots.find((slot) => slot.tools.includes(activeTool))?.key ?? null;
  if (pro && activeSlotKey) lastInSlot.set(activeSlotKey, activeTool);
  const activeMoreTool = experienceMode === 'essentials'
    ? moreTools.find((tool) => tool.id === activeTool) ?? null
    : null;
  const activeMoreToolMeta = activeMoreTool ? metaFor(activeMoreTool.id) : null;
  const moreToolsLabel = activeMoreToolMeta
    ? 'More tools, ' + activeMoreToolMeta.label + ' selected'
    : 'More tools';
  const moreToolsTooltip = (
    <span className="block max-w-[230px]">
      <span className="block font-medium">More tools</span>
      <span className="mt-1 block leading-4 text-secondary">
        {document === null
          ? TOOLBAR_COPY.noDocument
          : activeMoreToolMeta
            ? TOOLBAR_COPY.moreToolsSelected(activeMoreToolMeta.label)
            : TOOLBAR_COPY.moreToolsSummary(moreTools.length)}
      </span>
    </span>
  );

  // Roving-tabindex model for the vertical tool palette (APG toolbar pattern).
  // Each slot is a stop; in Essentials the "More tools" menu trigger is
  // the final, focus-only stop.
  const stops: ToolbarStop[] = slots.map((slot) => ({ key: slot.key, toolId: slot.key }));

  if (experienceMode === 'essentials') {
    stops.push({ key: TOOLBAR_MORE_STOP_KEY, toolId: null });
  }

  const activeStopKey = document !== null && activeSlotKey
    ? activeSlotKey
    : activeMoreTool
      ? TOOLBAR_MORE_STOP_KEY
      : stops[0]?.key ?? '';

  // Exploration owns focus, while the native tool owns pressed state and Tool
  // Options. External selection keeps the actual rail claimant visible; only
  // departure releases its Tab seat to the active tool. Removed mode stops
  // cannot retain a seat because focusedToolbarStopKey reads the live map.
  const [focusedStopKey, setFocusedStopKey] = useState<string | null>(null);

  useEffect(() => {
    setFocusedStopKey(focusedToolbarStopKey(toolViewportRef.current, stopRefs.current));
  }, [activeStopKey, activeTool, experienceMode]);

  const railRef = useRef<HTMLElement | null>(null);
  const footRef = useRef<HTMLDivElement | null>(null);
  const [overflow, setOverflow] = useState<ToolbarOverflow>(NO_TOOLBAR_OVERFLOW);
  const toolViewportRef = useRef<HTMLDivElement | null>(null);
  const activeMarkRef = useRef<HTMLSpanElement | null>(null);
  useGlidingMark(
    toolViewportRef,
    activeMarkRef,
    document ? activeSlotKey : null,
    experienceMode,
  );

  const stopRefs = useRef(new Map<string, HTMLButtonElement>());
  const previousRevealTargetRef = useRef<{ mode: typeof experienceMode; stopKey: string } | null>(null);

  useEffect(() => {
    const viewport = toolViewportRef.current;
    const focusedKey = focusedToolbarStopKey(viewport, stopRefs.current);
    const trigger = stopRefs.current.get(TOOLBAR_MORE_STOP_KEY);

    // An open portaled menu retains Radix's focus journey. Selection reveal
    // resumes when its trigger regains focus or the rail is departed.
    if (trigger?.getAttribute('data-state') === 'open') {
      return;
    }

    const revealKey = focusedKey ?? activeStopKey;
    const previousTarget = previousRevealTargetRef.current;
    previousRevealTargetRef.current = { mode: experienceMode, stopKey: revealKey };

    if (previousTarget === null || (previousTarget.mode === experienceMode && previousTarget.stopKey === revealKey)) {
      return;
    }

    revealToolbarStop(viewport, stopRefs.current.get(revealKey), focusedKey === null ? scrollBehavior() : 'auto');
  }, [activeStopKey, activeTool, experienceMode, focusedStopKey]);

  useEffect(() => {
    const viewport = toolViewportRef.current;

    if (!viewport) {
      return;
    }

    const refreshOverflow = () => {
      const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      // The chevrons take room from the column they cue, so whether they are
      // needed is judged against the room the column has without them;
      // otherwise a column that fits only without them keeps them forever.
      const room = railRef.current && footRef.current ? toolRoom(railRef.current, footRef.current) : 0;
      const next = {
        atEnd: viewport.scrollTop >= maxScrollTop - 1,
        atStart: viewport.scrollTop <= 1,
        present: room > 0 ? viewport.scrollHeight > room + 1 : maxScrollTop > 1,
      };

      setOverflow((current) => (
        current.atEnd === next.atEnd && current.atStart === next.atStart && current.present === next.present
          ? current
          : next
      ));
    };

    refreshOverflow();
    viewport.addEventListener('scroll', refreshOverflow, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refreshOverflow);
    observer?.observe(viewport);

    return () => {
      viewport.removeEventListener('scroll', refreshOverflow);
      observer?.disconnect();
    };
  }, [slots]);

  const moveTools = (direction: 'next' | 'previous') => {
    const viewport = toolViewportRef.current;

    if (!viewport) {
      return;
    }

    viewport.scrollBy({
      behavior: scrollBehavior(),
      top: (direction === 'next' ? 1 : -1) * Math.max(120, Math.floor(viewport.clientHeight * 0.75)),
    });
  };

  const tabbableStopKey = stops.some((stop) => stop.key === focusedStopKey)
    ? focusedStopKey
    : activeStopKey;

  // One ref callback per stop for the rail's life, so a memoised tool button
  // keeps equal props across renders and skips a tool switch it is not part of.
  const stopRefCallbacks = useRef(new Map<string, (node: HTMLButtonElement | null) => void>());
  const registerStop = useCallback((key: string) => {
    let callback = stopRefCallbacks.current.get(key);
    if (!callback) {
      callback = (node: HTMLButtonElement | null) => {
        if (node) {
          stopRefs.current.set(key, node);
        } else {
          stopRefs.current.delete(key);
        }
      };
      stopRefCallbacks.current.set(key, callback);
    }
    return callback;
  }, []);

  const handleToolbarBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;

    if (next instanceof Node && event.currentTarget.contains(next)) {
      return;
    }

    // Radix's portaled menu remains part of this trigger's focus journey. A
    // later blur from that menu to another surface still retires exploration.
    const trigger = stopRefs.current.get(TOOLBAR_MORE_STOP_KEY);
    const menuId = trigger?.getAttribute('aria-controls');
    const menu = menuId ? event.currentTarget.ownerDocument.getElementById(menuId) : null;

    if (trigger?.getAttribute('data-state') === 'open' && next instanceof Node && menu?.contains(next)) {
      return;
    }

    setFocusedStopKey(null);
  };

  const handleStopFocus = useCallback((key: string, button: HTMLButtonElement) => {
    setFocusedStopKey(key);
    revealToolbarStop(toolViewportRef.current, button, 'auto');
  }, []);

  const [flyout, setFlyout] = useState<ToolSlotFlyoutSeat | null>(null);
  const openSlot = useCallback((key: ToolId, byKey = false) => {
    const button = stopRefs.current.get(key);
    if (button) setFlyout({ key, byKey, height: button.offsetHeight, left: button.offsetLeft, top: button.offsetTop, width: button.offsetWidth, open: true });
  }, []);
  const closeSlot = useCallback(() => { setFlyout((seat) => seat && { ...seat, open: false }); }, []);
  const refocusSlot = useCallback((key: ToolId) => { stopRefs.current.get(key)?.focus({ preventScroll: true }); }, []);
  const flyoutTools = flyout ? slots.find((slot) => slot.key === flyout.key)?.tools ?? [] : [];

  const handleToolbarKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      return;
    }

    // Portaled menu events bubble through React, but only exact registered
    // buttons belong to the rail's keyboard model.
    const stop = stops.find((candidate) => stopRefs.current.get(candidate.key) === event.target);

    if (!stop || !(event.target instanceof HTMLButtonElement)) {
      return;
    }

    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      if (stop.toolId !== null) {
        // Modified canvas keys belong to the direct button too. Activation
        // retains the native default; tool letters and command chords bubble.
        if (event.key === 'Enter' || event.key === ' ') {
          event.stopPropagation();
        } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Delete', 'Backspace', 'Escape'].includes(event.key)) {
          event.preventDefault();
          event.stopPropagation();
        }
      }

      return;
    }

    const slot = slots.find((candidate) => candidate.key === stop.key);

    if (event.key === 'ArrowRight' && document && slot && slot.tools.length > 1) {
      event.preventDefault();
      event.stopPropagation();
      openSlot(slot.key, true);
      return;
    }

    const action = toolbarRovingKeyboardAction(event.key, stop.key, stops);

    if (action) {
      event.preventDefault();
      event.stopPropagation();
      stopRefs.current.get(action.key)?.focus({ preventScroll: true });
      return;
    }

    const deletes = event.key === 'Delete' || event.key === 'Backspace';

    if (stop.toolId === null && !deletes
      && (event.key !== 'Escape' || event.target.getAttribute('data-state') === 'open')) {
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      // Keep the button's native click default, while withholding its keydown
      // from canvas draft handlers and the temporary-pan latch.
      event.stopPropagation();
      return;
    }

    if (!['ArrowLeft', 'ArrowRight', 'Delete', 'Backspace', 'Escape'].includes(event.key)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    if (event.key !== 'Escape' && !deletes) {
      return;
    }

    const ownerDocument = event.currentTarget.ownerDocument;
    const canvas = ownerDocument.getElementById('canvas-workspace');
    const current = useEditorStore.getState();

    if (!document || !sameDocumentWhileDrafting(document, current.document) || current.hubOpen || current.zenMode
      || ownerDocument.visibilityState !== 'visible' || ownerDocument.activeElement !== event.target
      || !toolbarFocusTargetVisible(event.currentTarget)
      || !(canvas instanceof HTMLElement) || !toolbarFocusTargetVisible(canvas)) {
      return;
    }

    // Delete means nothing on a tool button, so the photo gets the key as if it had focus; the rail keeps its place.
    if (deletes) canvas.dispatchEvent(new KeyboardEvent('keydown', event.nativeEvent));
    else canvas.focus({ preventScroll: true });
  };

  return (
    <aside
      aria-label="Editor tools"
      className={clsx('flex min-h-0 w-toolbar flex-col items-center border-r border-strong bg-panel py-2 transition-colors duration-150 ease-pro', pro && '[@media(max-height:760px)]:py-1')}
      data-document-state={document ? 'ready' : 'empty'}
      id="editor-tool-rail"
      ref={railRef}
      tabIndex={-1}
    >
      <p className="sr-only" id={TOOLBAR_KEYBOARD_HINT_ID}>{pro ? TOOLBAR_COPY.keyboardInstructionsSlots : TOOLBAR_COPY.keyboardInstructions}</p>
      {overflow.present ? <p className="sr-only" id={TOOLBAR_OVERFLOW_HINT_ID}>{TOOLBAR_COPY.overflowHint}</p> : null}
      {overflow.present ? (
        <Tooltip content={TOOLBAR_COPY.previous} side="right">
          <button
            aria-label={TOOLBAR_COPY.previous}
            className={clsx('btn btn-ghost focus-ring mo-press mb-1 grid h-6 w-9 shrink-0 place-items-center rounded text-muted font-medium transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary', pro && '[@media(max-height:760px)]:mb-0')}
            aria-disabled={overflow.atStart ? true : undefined}
            onClick={() => { if (!overflow.atStart) moveTools('previous'); }}
            type="button"
          >
            <ChevronUp aria-hidden="true" className="h-3 w-3" />
          </button>
        </Tooltip>
      ) : null}
      <div
        aria-describedby={overflow.present ? TOOLBAR_KEYBOARD_HINT_ID + ' ' + TOOLBAR_OVERFLOW_HINT_ID : TOOLBAR_KEYBOARD_HINT_ID}
        aria-label="Editor tools"
        aria-orientation="vertical"
        className={clsx(
          'relative flex flex-1 flex-col items-center overflow-y-auto px-1',
          pro ? 'gap-px [@media(max-height:760px)]:gap-0' : 'gap-0.5',
          // The cut edge fades, so a tool sliced by it reads as "more below" beside the chevron.
          // Pro only: Essentials pins its More trigger to that edge.
          experienceMode === 'pro' && overflow.present && !overflow.atEnd && '[mask-image:linear-gradient(to_bottom,#000_calc(100%-20px),transparent)] [@media(max-height:760px)]:[mask-image:linear-gradient(to_bottom,#000_calc(100%-12px),transparent)]',
        )}
        onBlur={handleToolbarBlur}
        onKeyDown={handleToolbarKeyDown}
        ref={toolViewportRef}
        role="toolbar"
      >
        {/* The active tool's fill; `useGlidingMark` moves it between the buttons below. */}
        <span
          aria-hidden="true"
          className={clsx(
            'pointer-events-none absolute left-0 top-0 rounded border opacity-0 transition-transform duration-[var(--motion-glide)] ease-pro',
            // While Ask's Point or Brush has the canvas, the tool still holds the
            // rail's place but not the accent: that belongs to Ask's mode alone.
            askAreaArmed ? 'border-strong bg-transparent' : ACTIVE_MARK_CLASS_NAME,
          )}
          data-ask-area-armed={askAreaArmed ? '' : undefined}
          data-tool-rail-mark=""
          ref={activeMarkRef}
        />
        {slots.map((slot, index) => {
          // The last tool of a Pro slot can have a seat of its own in Essentials.
          const shown = [activeTool, lastInSlot.get(slot.key)].find((tool) => tool !== undefined && slot.tools.includes(tool)) ?? slot.key;
          const meta = metaFor(shown);

          return (
            <Fragment key={slot.key}>
              {pro && opensProGroup(index) ? (
                <span aria-hidden="true" className="my-[3px] h-px w-7 shrink-0 bg-border [@media(max-height:760px)]:my-0.5" />
              ) : null}
              <ToolRailButton
                active={document !== null && activeSlotKey === slot.key}
                ariaLabel={meta.ariaLabel}
                expanded={flyout?.open === true && flyout.key === slot.key}
                hasDocument={document !== null}
                hint={meta.hint}
                id={shown}
                label={meta.label}
                onFocusStop={handleStopFocus}
                onDoubleClick={shown === 'hand' || shown === 'zoom' ? handleViewToolDoubleClick : undefined}
                onOpenSlot={openSlot}
                onSelect={setActiveTool}
                registerStop={registerStop}
                shortcut={meta.shortcut}
                slot={slot}
                squeezes={pro}
                tabbable={tabbableStopKey === slot.key}
              />
              {!pro && toolHasFamily(shown, 'essentials-group-end') ? (
                <span aria-hidden="true" className="hidden h-px w-7 shrink-0 bg-border [@media(min-height:761px)]:block" />
              ) : null}
            </Fragment>
          );
        })}
        {flyout && flyoutTools.length > 1 ? (
          <ToolSlotFlyout
            activeTool={activeTool}
            key={flyout.key}
            label={TOOLBAR_COPY.slotMenu(toolDefinition(flyout.key).label)}
            onClose={closeSlot}
            onRefocus={refocusSlot}
            onSelect={setActiveTool}
            seat={flyout}
            shownTool={lastInSlot.get(flyout.key) ?? flyout.key}
            tools={flyoutTools.map((id) => {
              const meta = toolTooltipMeta(id, hintContext);
              return { icon: toolIcons[id], id, label: meta.label, shortcut: meta.shortcut };
            })}
          />
        ) : null}
        {/*
          More stays pinned when a shorter window or larger pointer targets need
          scrolling. Its opaque block keeps underlying tools out of the hit area,
          and toolbarNav retains the registry order for keyboard navigation.
        */}
        {experienceMode === 'essentials' ? (
          <div
            data-toolbar-more=""
            className="sticky bottom-0 z-10 flex shrink-0 flex-col items-center gap-1 bg-panel pb-0.5 pt-1"
          >
            <span aria-hidden="true" className="my-0.5 h-px w-7 shrink-0 bg-border" />
            <Dropdown
              items={moreTools.flatMap((tool, index): DropdownItem[] => {
                const meta = toolTooltipMeta(tool.id, hintContext);
                const heading = index === 0 || opensFamily(moreTools, index)
                  ? [{ label: '-', groupLabel: TOOLBAR_COPY.moreFamilies[toolDefinition(tool.id).railFamily] }]
                  : [];

                return [...heading, {
                  checked: activeTool === tool.id,
                  disabled: document === null,
                  disabledReason: document === null ? TOOLBAR_COPY.noDocument : undefined,
                  icon: <tool.icon className="h-4 w-4" />,
                  label: meta.label,
                  shortcut: meta.shortcut,
                  onSelect: () => setActiveTool(tool.id),
                }];
              })}
              side="right"
              trigger={(
                <IconButton
                  active={document !== null && activeMoreTool !== null}
                  className={clsx('relative', askAreaArmed && activeMoreTool !== null && '!border-strong !bg-transparent !shadow-none')}
                  label={moreToolsLabel}
                  onFocus={(event) => handleStopFocus(TOOLBAR_MORE_STOP_KEY, event.currentTarget)}
                  ref={registerStop(TOOLBAR_MORE_STOP_KEY)}
                  tabIndex={tabbableStopKey === TOOLBAR_MORE_STOP_KEY ? 0 : -1}
                >
                  {activeMoreTool ? (
                    <>
                      <activeMoreTool.icon aria-hidden="true" className="h-4 w-4" />
                      <MoreHorizontal aria-hidden="true" className="absolute bottom-0.5 right-0.5 h-2 w-2 text-muted" />
                    </>
                  ) : (
                    <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
                  )}
                </IconButton>
              )}
              triggerDisabled={document === null}
              triggerDisabledLabel={'More tools. ' + TOOLBAR_COPY.noDocument}
              triggerTooltip={moreToolsTooltip}
              triggerTooltipSide="right"
            />
          </div>
        ) : null}
      </div>
      {overflow.present ? (
        <Tooltip content={TOOLBAR_COPY.next} side="right">
          <button
            aria-label={TOOLBAR_COPY.next}
            className={clsx('btn btn-ghost focus-ring mo-press mt-1 grid h-6 w-9 shrink-0 place-items-center rounded text-muted font-medium transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary', pro && '[@media(max-height:760px)]:mt-0')}
            aria-disabled={overflow.atEnd ? true : undefined}
            onClick={() => { if (!overflow.atEnd) moveTools('next'); }}
            type="button"
          >
            <ChevronDown aria-hidden="true" className="h-3 w-3" />
          </button>
        </Tooltip>
      ) : null}
      <div className={clsx('mb-1 mt-2 flex flex-col items-center gap-1 transition-opacity duration-150 ease-pro', pro && '[@media(max-height:760px)]:mb-0', !document && 'opacity-dim')} ref={footRef}>
        <div className="relative h-10 w-10">
          <ToolbarColorSwatch
            className="focus-ring-within absolute bottom-0 right-0 h-6 w-6 overflow-hidden rounded-[var(--radius-mark)] border border-[var(--control-edge)] transition-[border-color,box-shadow] duration-150 ease-pro hover:border-accent-hover"
            chipRef={backgroundChipRef}
            color={triedBackground ?? backgroundColor}
            onChange={previewBackground}
            target="background"
          />
          <ToolbarColorSwatch
            className="focus-ring-within absolute left-0 top-0 h-7 w-7 overflow-hidden rounded-[var(--radius-mark)] border border-primary shadow-[0_0_0_2px_var(--bg-panel)] transition-[border-color,box-shadow] duration-150 ease-pro hover:border-accent-hover"
            chipRef={foregroundChipRef}
            color={triedForeground ?? foregroundColor}
            onChange={previewForeground}
            target="foreground"
          />
        </div>
        {/*
          44px is the product's coarse floor (the crop strip's Apply/Cancel set
          it); the options bar's 40 is a row-height ceiling, not a target. Two
          44px squares cannot sit side by side in a 52px rail, so on a coarse
          pointer the pair stacks instead of wrapping -- this container is a
          max-content flex item, and a wrapped row would grow to 92px and
          overhang the rail.
        */}
        {/*
          UX9 G4 class 5: both buttons shipped 20x20 on a fine pointer, under the 24px floor and
          `unspaced` on the Pro surface. 24 + 24 + the old 4px gap is 52px, which is the rail's
          whole width (`--toolbar-w`) and would overhang its 1px right border, so the fine gap
          drops to 2px. The coarse column keeps its 4px gap between two 44px squares.
        */}
        <div className="flex items-center gap-0.5 [@media(pointer:coarse)]:flex-col [@media(pointer:coarse)]:gap-1">
          <Tooltip content={toolbarSwapColorsTooltip(SHORTCUTS.swapColors)} letterKeys side="right">
            <button
              aria-keyshortcuts={ariaKeyShortcut(SHORTCUTS.swapColors)}
              aria-label={toolbarSwapColorsAriaLabel(SHORTCUTS.swapColors)}
              className={BUTTON_ICON_SMALL}
              onClick={() => { swapPressed.current = true; swapColors(); }}
              type="button"
            >
              <SwapColors aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
          <Tooltip content={toolbarResetColorsTooltip(SHORTCUTS.defaultColors)} letterKeys side="right">
            <button
              aria-keyshortcuts={ariaKeyShortcut(SHORTCUTS.defaultColors)}
              aria-label={toolbarResetColorsAriaLabel(SHORTCUTS.defaultColors)}
              className={BUTTON_ICON_SMALL}
              onClick={() => resetColors()}
              type="button"
            >
              <DefaultColors aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
        </div>
      </div>
    </aside>
  );
}

/**
 * One slot. Memoised on plain props so a tool switch re-renders only the
 * two buttons whose pressed state changes, not every tool's tooltip tree.
 *
 * A shared slot opens its other tools on a held press, a press dragged out to the right, a right-click, or a press
 * on its corner mark. The list then takes the release, so one press-drag-release picks a tool.
 */
const ToolRailButton = memo(function ToolRailButton({
  active,
  ariaLabel,
  expanded,
  hasDocument,
  hint,
  id,
  label,
  onDoubleClick,
  onFocusStop,
  onOpenSlot,
  onSelect,
  registerStop,
  shortcut,
  slot,
  squeezes,
  tabbable,
}: {
  active: boolean;
  ariaLabel: string;
  expanded: boolean;
  hasDocument: boolean;
  hint: string;
  /** The tool the slot shows now. */
  id: ToolId;
  label: string;
  onDoubleClick?: (tool: ToolId) => void;
  onFocusStop: (key: string, button: HTMLButtonElement) => void;
  onOpenSlot: (key: ToolId) => void;
  onSelect: (tool: ToolId) => void;
  registerStop: (key: string) => (node: HTMLButtonElement | null) => void;
  shortcut: string;
  slot: ToolSlot;
  /** The button gives up height, to 24 px, before the rail has to scroll. */
  squeezes: boolean;
  tabbable: boolean;
}) {
  const Icon = toolIcons[id];
  const others = slot.tools.filter((tool) => tool !== id);
  const shared = others.length > 0;
  const opens = shared && hasDocument;
  const holdTimer = useRef<ReturnType<typeof setTimeout>>();
  // The click that ends a press which opened the list must not also choose the tool.
  const pressOpened = useRef(false);
  const endHold = () => { clearTimeout(holdTimer.current); holdTimer.current = undefined; };
  const open = () => { endHold(); pressOpened.current = true; onOpenSlot(slot.key); };
  useEffect(() => () => { clearTimeout(holdTimer.current); }, []);

  return (
    <Tooltip
      content={label}
      detail={hint}
      more={shared ? TOOLBAR_COPY.slotHold(others.map((tool) => toolDefinition(tool).label)) : undefined}
      shortcut={shortcut}
    >
      <IconButton
        active={active}
        activeMarkOutside
        aria-disabled={!hasDocument}
        aria-expanded={shared ? expanded : undefined}
        aria-haspopup={shared ? 'menu' : undefined}
        aria-keyshortcuts={ariaKeyShortcut(shortcut)}
        className={clsx(
          'group relative',
          // In a window 760 px tall or less, 32 px buttons keep every Essentials tool on the rail without chevrons.
          squeezes ? 'min-h-6 !shrink [@media(pointer:coarse)]:min-h-11' : '[@media(max-height:760px)]:h-8',
          expanded && !active && 'bg-button-fill !text-primary',
          !hasDocument && 'opacity-dim hover:bg-transparent hover:text-secondary active:scale-100',
        )}
        {...{ [GLIDE_TARGET_ATTRIBUTE]: slot.key }}
        label={hasDocument ? ariaLabel : ariaLabel + '. ' + TOOLBAR_COPY.noDocument}
        onClick={hasDocument ? (event) => {
          const opened = pressOpened.current && event.detail > 0;
          pressOpened.current = false;
          if (!opened) onSelect(id);
        } : undefined}
        onContextMenu={opens ? (event) => { event.preventDefault(); open(); } : undefined}
        onDoubleClick={hasDocument && onDoubleClick ? () => onDoubleClick(id) : undefined}
        onFocus={(event) => onFocusStop(slot.key, event.currentTarget)}
        onPointerCancel={endHold}
        onPointerDown={opens ? (event) => {
          pressOpened.current = false;
          if (event.button !== 0 || event.ctrlKey) return;
          if (event.target instanceof Element && event.target.closest('[data-slot-corner]')) {
            // Without this the browser focuses the button after the list has opened, and the list closes again.
            event.preventDefault();
            open();
            return;
          }
          holdTimer.current = setTimeout(open, SLOT_HOLD_MS);
        } : undefined}
        onPointerLeave={(event) => {
          if (holdTimer.current === undefined) return;
          if (event.clientX >= event.currentTarget.getBoundingClientRect().right) open();
          else endHold();
        }}
        onPointerUp={endHold}
        ref={registerStop(slot.key)}
        tabIndex={tabbable ? 0 : -1}
      >
        <Icon aria-hidden="true" className="h-4 w-4" />
        {shared ? (
          <span aria-hidden="true" className="absolute bottom-0 right-0 grid h-3 w-3 place-items-center text-muted transition-colors duration-150 ease-pro hover:text-primary" data-slot-corner="">
            <svg className="h-[5px] w-[5px]" viewBox="0 0 5 5"><path d="M5 0V5H0Z" fill="currentColor" /></svg>
          </span>
        ) : null}
      </IconButton>
    </Tooltip>
  );
});

const ToolbarColorSwatch = memo(function ToolbarColorSwatch({
  chipRef,
  className,
  color,
  onChange,
  target,
}: {
  chipRef: RefObject<HTMLSpanElement>;
  className: string;
  color: string;
  onChange: (color: string) => void;
  target: ToolbarColorTarget;
}) {
  return (
    <span className={className} ref={chipRef}>
      <ColorSwatch
        fill
        hideLabel
        label={toolbarColorAriaLabel(target, color)}
        onChange={onChange}
        tooltip={{ content: toolbarColorTooltip(target, color), side: 'right' }}
        value={color}
      />
    </span>
  );
});
