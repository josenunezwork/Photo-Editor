import { paintForegroundColor, paintBackgroundColor } from '@/state/slices/workspaceSlice';
import type { LucideIcon } from 'lucide-react';
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';

import {
  ArrowLeftRight,
  Bandage,
  Blend,
  Brush,
  ChevronDown,
  ChevronUp,
  Crop,
  Droplets,
  Eraser,
  Fingerprint,
  Focus,
  Frame,
  Hand,
  Lasso,
  Magnet,
  MoreHorizontal,
  MousePointer2,
  Move,
  PaintBucket,
  Pencil,
  PenTool,
  Pipette,
  RotateCcw,
  Shapes,
  SquareDashed,
  Stamp,
  SunMedium,
  Type,
  WandSparkles,
  Waves,
  ZoomIn,
} from 'lucide-react';

import { DEFAULT_BACKGROUND_COLOR, DEFAULT_FOREGROUND_COLOR, useEditorStore } from '@/state/editorStore';
import { sameDocumentExceptEffectPreview, useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import type { ToolId } from '@/model/EditorValueTypes';
import { activeLayerOf } from '@/model/Layer';
import { ESSENTIAL_TOOL_IDS, MORE_TOOL_IDS, TOOL_IDS, toolHasFamily } from '@/model/toolRegistry';
import { SHORTCUTS, ariaKeyShortcut } from '@/lib/shell/keymap';
import { toolTooltipMeta } from '@/lib/shell/toolHints';
import { useAskAreaHint } from './askAreaHint';
import { TOOLBAR_MORE_STOP_KEY, type ToolbarStop, toolbarColumnCount, toolbarRovingKeyboardAction } from '@/lib/shell/toolbarNav';
import {
  toolbarColorAriaLabel,
  toolbarColorTooltip,
  toolbarResetColorsAriaLabel,
  toolbarResetColorsTooltip,
  toolbarSwapColorsAriaLabel,
  toolbarSwapColorsTooltip,
  type ToolbarColorTarget,
} from '@/lib/shell/toolbarColors';
import { ColorSwatch, Dropdown, IconButton, Tooltip } from '@/ui/primitives';
import { ACTIVE_MARK_CLASS_NAME } from '@/ui/primitives/IconButton';
import { GLIDE_TARGET_ATTRIBUTE, useGlidingMark } from '@/ui/primitives/useGlidingMark';

import { toolPressRefusal } from '@/ui/canvas/hooks/toolPressBlock';
import { TOOLBAR_COPY } from './toolbarCopy';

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
  transform: Frame,
  marquee: SquareDashed,
  lasso: Lasso,
  magneticLasso: Magnet,
  directSelect: MousePointer2,
  wand: WandSparkles,
  crop: Crop,
  brush: Brush,
  pencil: Pencil,
  eraser: Eraser,
  bucket: PaintBucket,
  gradient: Blend,
  clone: Stamp,
  heal: Bandage,
  dodgeBurn: SunMedium,
  sponge: Droplets,
  blurSharpen: Focus,
  smudge: Fingerprint,
  liquify: Waves,
  text: Type,
  pen: PenTool,
  shape: Shapes,
  picker: Pipette,
  zoom: ZoomIn,
  hand: Hand,
};

const toolbarEntry = (id: ToolId): ToolbarEntry => ({ id, icon: toolIcons[id] });

type ToolbarOverflow = Readonly<{ atEnd: boolean; atStart: boolean; present: boolean }>;
const NO_TOOLBAR_OVERFLOW: ToolbarOverflow = { atEnd: true, atStart: true, present: false };
const TOOLBAR_OVERFLOW_HINT_ID = 'editor-tool-overflow-hint';
const TOOLBAR_KEYBOARD_HINT_ID = 'editor-tool-keyboard-hint';
// Two 36px tools, their 4px gap, the 4px side padding each way and the 1px border, plus air.
const TOOLBAR_TWO_COLUMN_WIDTH = '88px';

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
const tools: ToolbarEntry[] = TOOL_IDS.map(toolbarEntry);
const essentialsTools: ToolbarEntry[] = ESSENTIAL_TOOL_IDS.map(toolbarEntry);
const moreTools: ToolbarEntry[] = MORE_TOOL_IDS.map(toolbarEntry);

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
    if (tool === 'hand') fitToWindow();
    else if (tool === 'zoom') actualSize();
  }, [actualSize, fitToWindow]);
  const foregroundColor = useEditorStore(paintForegroundColor);
  const backgroundColor = useEditorStore(paintBackgroundColor);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);
  const publishRecentColor = useEditorStore((state) => state.publishRecentColor);
  // Each input tick previews the colour without touching Recent; the one native
  // change event (picker closed) publishes the final colour once.
  const previewForeground = useCallback((color: string) => setForegroundColor(color, false), [setForegroundColor]);
  const previewBackground = useCallback((color: string) => setBackgroundColor(color, false), [setBackgroundColor]);
  const swapColors = useEditorStore((state) => state.swapColors);
  const resetColors = useEditorStore((state) => state.resetColors);
  const quickMaskActive = useEditorStore((state) => state.quickMaskActive);
  const activeLayer = activeLayerOf(document);
  const editingMask = Boolean(activeLayer && activeEditTarget?.layerId === activeLayer.id && activeEditTarget.kind === 'mask' && activeLayer.hasMask);
  const transformMode = useEditorStore((state) => state.toolOptions.transformMode);
  const cloneSourceArmed = useEditorStore((state) => state.toolOptions.cloneSourceArmed);
  const hintContext = {
    transformMode,
    activeLayer: activeLayer ? { locked: activeLayer.locked, type: activeLayer.type, vector: Boolean(activeLayer.vector) } : null,
    editingMask,
    hasDocument: document !== null,
    hasSelection: Boolean(document?.selection?.bounds),
    quickMaskActive,
    pressRefusal: toolPressRefusal({ document, activeEditTarget, quickMaskActive, cloneSourceArmed: cloneSourceArmed === true }),
  };
  // An armed Ask Point or Brush takes the canvas's clicks from the active tool, so
  // that tool's tooltip says what Ask will do; the others still describe the tool
  // a person would switch to.
  const askAreaHint = useAskAreaHint();
  const askHintContext = { ...hintContext, ...askAreaHint };
  const askAreaArmed = askAreaHint.askAreaToolMode !== 'idle';
  const metaFor = (toolId: ToolId) => toolTooltipMeta(toolId, toolId === activeTool ? askHintContext : hintContext);
  const directTools = experienceMode === 'pro' ? tools : essentialsTools;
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
  // Each direct tool is a stop; in Essentials the "More tools" menu trigger is
  // the final, focus-only stop.
  const stops: ToolbarStop[] = directTools.map((tool) => ({ key: tool.id, toolId: tool.id }));

  if (experienceMode === 'essentials') {
    stops.push({ key: TOOLBAR_MORE_STOP_KEY, toolId: null });
  }

  const directToolActive = document !== null && directTools.some((tool) => tool.id === activeTool);
  const activeStopKey = directToolActive
    ? activeTool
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

  // In Pro the rail lists all 26 tools — 1,036px as one column in a box the
  // window bounds to 516px at 1280x720 — so when one column does not fit, the
  // rail becomes two (column-major, so DOM, roving and visual order still run
  // top to bottom) and publishes its wider `--toolbar-w` on the root, which
  // every reader of the rail's width already follows. A phone-width window
  // cannot spare the canvas width, so it keeps one column. Where the rail
  // still does not fit, the chevrons below are the cue. Unlike the tab strip the
  // viewport has no single content wrapper to observe, so a changed tool list
  // is picked up through the effect's dependency instead of a second node.
  const [columns, setColumns] = useState<1 | 2>(1);
  const railRef = useRef<HTMLElement | null>(null);
  const footRef = useRef<HTMLDivElement | null>(null);
  const [overflow, setOverflow] = useState<ToolbarOverflow>(NO_TOOLBAR_OVERFLOW);
  const toolViewportRef = useRef<HTMLDivElement | null>(null);
  const activeMarkRef = useRef<HTMLSpanElement | null>(null);
  useGlidingMark(
    toolViewportRef,
    activeMarkRef,
    document && directTools.some((tool) => tool.id === activeTool) ? activeTool : null,
    columns + ':' + experienceMode + ':' + directTools.map((tool) => tool.id).join(','),
  );

  useLayoutEffect(() => {
    const rail = railRef.current;
    const foot = footRef.current;

    if (!rail || !foot || experienceMode !== 'pro') {
      setColumns(1);
      return;
    }

    const refreshColumns = () => {
      const buttonHeight = stopRefs.current.get(directTools[0]?.id ?? '')?.offsetHeight ?? 0;

      setColumns(toolbarColumnCount(directTools.length, buttonHeight, toolRoom(rail, foot), window.innerWidth));
    };

    refreshColumns();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refreshColumns);
    observer?.observe(rail);
    observer?.observe(foot);
    // The phone-width rule reads the window, which can cross the breakpoint without resizing the rail.
    window.addEventListener('resize', refreshColumns);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', refreshColumns);
    };
  }, [directTools, experienceMode]);

  useLayoutEffect(() => {
    const root = railRef.current?.ownerDocument.documentElement;

    if (columns !== 2 || !root) {
      return;
    }

    root.style.setProperty('--toolbar-w', TOOLBAR_TWO_COLUMN_WIDTH);
    return () => {
      root.style.removeProperty('--toolbar-w');
    };
  }, [columns]);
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
  }, [columns, directTools]);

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

    const action = toolbarRovingKeyboardAction(event.key, stop.key, stops);

    if (action) {
      event.preventDefault();
      event.stopPropagation();
      stopRefs.current.get(action.key)?.focus({ preventScroll: true });
      return;
    }

    if (columns === 2 && stop.toolId !== null && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      // The two-column rail is column-major, so the tool beside this one is a
      // whole column of rows away. An edge (or a short second column) stays put.
      event.preventDefault();
      event.stopPropagation();
      const rows = Math.ceil(directTools.length / 2);
      const target = stops[stops.indexOf(stop) + (event.key === 'ArrowRight' ? rows : -rows)];

      if (target) {
        stopRefs.current.get(target.key)?.focus({ preventScroll: true });
      }

      return;
    }

    if (stop.toolId === null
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

    if (event.key !== 'Escape') {
      return;
    }

    const ownerDocument = event.currentTarget.ownerDocument;
    const canvas = ownerDocument.getElementById('canvas-workspace');
    const current = useEditorStore.getState();

    if (!document || !sameDocumentExceptEffectPreview(document, current.document) || current.hubOpen || current.zenMode
      || ownerDocument.visibilityState !== 'visible' || ownerDocument.activeElement !== event.target
      || !toolbarFocusTargetVisible(event.currentTarget)
      || !(canvas instanceof HTMLElement) || !toolbarFocusTargetVisible(canvas)) {
      return;
    }

    canvas.focus({ preventScroll: true });
  };

  return (
    <aside
      aria-label="Editor tools"
      className={clsx(
        'flex min-h-0 w-toolbar flex-col items-center border-r border-strong bg-panel py-2 transition-colors duration-150 ease-pro',
        !document && 'bg-app',
      )}
      data-document-state={document ? 'ready' : 'empty'}
      data-tool-columns={columns}
      id="editor-tool-rail"
      ref={railRef}
      tabIndex={-1}
    >
      <p className="sr-only" id={TOOLBAR_KEYBOARD_HINT_ID}>{columns === 2 ? TOOLBAR_COPY.keyboardInstructionsGrid : TOOLBAR_COPY.keyboardInstructions}</p>
      {overflow.present ? <p className="sr-only" id={TOOLBAR_OVERFLOW_HINT_ID}>{TOOLBAR_COPY.overflowHint}</p> : null}
      {overflow.present ? (
        <Tooltip content={TOOLBAR_COPY.previous} side="right">
          <button
            aria-label={TOOLBAR_COPY.previous}
            className="focus-ring mb-1 grid h-6 w-9 shrink-0 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-disabled:cursor-default aria-disabled:text-[var(--button-disabled-text)] aria-disabled:hover:bg-transparent aria-disabled:hover:text-[var(--button-disabled-text)]"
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
          'relative flex-1 overflow-y-auto px-1',
          columns === 2 ? 'grid grid-flow-col content-start justify-center gap-x-1 gap-y-0.5' : 'flex flex-col items-center',
          columns === 1 && (experienceMode === 'essentials' ? 'gap-0.5' : 'gap-1'),
          // The cut edge fades, so a tool sliced by it reads as "more below" beside the chevron.
          // Pro only: Essentials pins its More trigger to that edge.
          experienceMode === 'pro' && overflow.present && !overflow.atEnd && '[mask-image:linear-gradient(to_bottom,#000_calc(100%-20px),transparent)]',
        )}
        onBlur={handleToolbarBlur}
        onKeyDown={handleToolbarKeyDown}
        ref={toolViewportRef}
        role="toolbar"
        style={columns === 2 ? { gridTemplateRows: 'repeat(' + Math.ceil(directTools.length / 2).toString() + ', max-content)' } : undefined}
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
        {directTools.map((tool) => {
          const meta = metaFor(tool.id);

          return (
            <Fragment key={tool.id}>
              <ToolRailButton
                active={document !== null && activeTool === tool.id}
                ariaLabel={meta.ariaLabel}
                compact={experienceMode === 'essentials'}
                hasDocument={document !== null}
                hint={meta.hint}
                icon={tool.icon}
                id={tool.id}
                label={meta.label}
                onFocusStop={handleStopFocus}
                onDoubleClick={tool.id === 'hand' || tool.id === 'zoom' ? handleViewToolDoubleClick : undefined}
                onSelect={setActiveTool}
                registerStop={registerStop}
                shortcut={meta.shortcut}
                tabbable={tabbableStopKey === tool.id}
              />
              {experienceMode === 'essentials' && toolHasFamily(tool.id, 'essentials-group-end') ? (
                <span aria-hidden="true" className="hidden h-px w-7 shrink-0 bg-border [@media(min-height:761px)]:block" />
              ) : null}
            </Fragment>
          );
        })}
        {/*
          More stays pinned when a shorter window or larger pointer targets need
          scrolling. Its opaque block keeps underlying tools out of the hit area,
          and toolbarNav retains the registry order for keyboard navigation.
        */}
        {experienceMode === 'essentials' ? (
          <div
            data-toolbar-more=""
            className={clsx(
              'sticky bottom-0 z-10 flex shrink-0 flex-col items-center gap-1 pb-0.5 pt-1',
              document ? 'bg-panel' : 'bg-app',
            )}
          >
            <span aria-hidden="true" className="my-0.5 h-px w-7 shrink-0 bg-border" />
            <Dropdown
              items={moreTools.map((tool) => {
                const meta = toolTooltipMeta(tool.id, hintContext);

                return {
                  checked: activeTool === tool.id,
                  disabled: document === null,
                  disabledReason: document === null ? TOOLBAR_COPY.noDocument : undefined,
                  label: meta.label,
                  shortcut: meta.shortcut,
                  onSelect: () => setActiveTool(tool.id),
                };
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
            className="focus-ring mt-1 grid h-6 w-9 shrink-0 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-disabled:cursor-default aria-disabled:text-[var(--button-disabled-text)] aria-disabled:hover:bg-transparent aria-disabled:hover:text-[var(--button-disabled-text)]"
            aria-disabled={overflow.atEnd ? true : undefined}
            onClick={() => { if (!overflow.atEnd) moveTools('next'); }}
            type="button"
          >
            <ChevronDown aria-hidden="true" className="h-3 w-3" />
          </button>
        </Tooltip>
      ) : null}
      <div className={clsx('mb-1 mt-2 flex flex-col items-center gap-1 transition-opacity duration-150 ease-pro', !document && 'opacity-55')} ref={footRef}>
        <div className="relative h-10 w-10">
          <ToolbarColorSwatch
            className="focus-ring-within absolute bottom-0 right-0 h-6 w-6 overflow-hidden rounded border border-strong shadow-sm transition-[border-color,box-shadow] duration-150 ease-pro hover:border-accent-hover"
            color={backgroundColor}
            onChange={previewBackground}
            onCommit={publishRecentColor}
            target="background"
          />
          <ToolbarColorSwatch
            className="focus-ring-within absolute left-0 top-0 h-7 w-7 overflow-hidden rounded border border-primary shadow-sm transition-[border-color,box-shadow] duration-150 ease-pro hover:border-accent-hover"
            color={foregroundColor}
            onChange={previewForeground}
            onCommit={publishRecentColor}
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
          <Tooltip content={toolbarSwapColorsTooltip(foregroundColor, backgroundColor, SHORTCUTS.swapColors)} side="right">
            <button
              aria-keyshortcuts={ariaKeyShortcut(SHORTCUTS.swapColors)}
              aria-label={toolbarSwapColorsAriaLabel(SHORTCUTS.swapColors)}
              className="focus-ring grid h-6 w-6 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
              onClick={swapColors}
              type="button"
            >
              <ArrowLeftRight aria-hidden="true" className="h-3 w-3" />
            </button>
          </Tooltip>
          <Tooltip content={toolbarResetColorsTooltip(SHORTCUTS.defaultColors, DEFAULT_FOREGROUND_COLOR, DEFAULT_BACKGROUND_COLOR)} side="right">
            <button
              aria-keyshortcuts={ariaKeyShortcut(SHORTCUTS.defaultColors)}
              aria-label={toolbarResetColorsAriaLabel(SHORTCUTS.defaultColors)}
              className="focus-ring grid h-6 w-6 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
              onClick={() => resetColors()}
              type="button"
            >
              <RotateCcw aria-hidden="true" className="h-3 w-3" />
            </button>
          </Tooltip>
        </div>
      </div>
    </aside>
  );
}

/**
 * One direct tool. Memoised on plain props so a tool switch re-renders only the
 * two buttons whose pressed state changes, not every tool's tooltip tree.
 */
const ToolRailButton = memo(function ToolRailButton({
  active,
  ariaLabel,
  compact,
  hasDocument,
  hint,
  icon: Icon,
  id,
  label,
  onDoubleClick,
  onFocusStop,
  onSelect,
  registerStop,
  shortcut,
  tabbable,
}: {
  active: boolean;
  ariaLabel: string;
  /** Essentials in a window 760 px tall or less: 32 px buttons so the 12 tools fit without chevrons. */
  compact: boolean;
  hasDocument: boolean;
  hint: string;
  icon: LucideIcon;
  id: ToolId;
  label: string;
  onDoubleClick?: (tool: ToolId) => void;
  onFocusStop: (key: string, button: HTMLButtonElement) => void;
  onSelect: (tool: ToolId) => void;
  registerStop: (key: string) => (node: HTMLButtonElement | null) => void;
  shortcut: string;
  tabbable: boolean;
}) {
  return (
    <Tooltip
      content={
        <span className="block max-w-[230px]">
          <span className="flex min-w-28 items-center justify-between gap-5">
            <span>{label}</span>
            <span className="numeric text-secondary">{shortcut}</span>
          </span>
          <span className="mt-1 block leading-4 text-secondary">{hint}</span>
        </span>
      }
    >
      <IconButton
        active={active}
        activeMarkOutside
        aria-disabled={!hasDocument}
        aria-keyshortcuts={ariaKeyShortcut(shortcut)}
        className={clsx('relative', compact && '[@media(max-height:760px)]:h-8', !hasDocument && 'opacity-45 hover:bg-transparent hover:text-secondary active:scale-100')}
        {...{ [GLIDE_TARGET_ATTRIBUTE]: id }}
        label={hasDocument ? ariaLabel : ariaLabel + '. ' + TOOLBAR_COPY.noDocument}
        onClick={hasDocument ? () => onSelect(id) : undefined}
        onDoubleClick={hasDocument && onDoubleClick ? () => onDoubleClick(id) : undefined}
        onFocus={(event) => onFocusStop(id, event.currentTarget)}
        ref={registerStop(id)}
        tabIndex={tabbable ? 0 : -1}
      >
        <Icon aria-hidden="true" className="h-4 w-4" />
      </IconButton>
    </Tooltip>
  );
});

const ToolbarColorSwatch = memo(function ToolbarColorSwatch({
  className,
  color,
  onChange,
  onCommit,
  target,
}: {
  className: string;
  color: string;
  onChange: (color: string) => void;
  onCommit: (color: string) => void;
  target: ToolbarColorTarget;
}) {
  const label = toolbarColorAriaLabel(target, color);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [tipOpen, setTipOpen] = useState(false);

  return (
    <Tooltip content={toolbarColorTooltip(target, color)} onOpenChange={(next) => setTipOpen(!pickerOpen && next)} open={!pickerOpen && tipOpen} side="right">
      <span className={className}>
        <ColorSwatch fill hideLabel label={label} onChange={onChange} onClose={onCommit} onOpenChange={(open) => { setPickerOpen(open); if (open) setTipOpen(false); }} value={color} />
      </span>
    </Tooltip>
  );
});
