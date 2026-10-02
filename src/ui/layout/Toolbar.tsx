import type { LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';

import {
  Bandage,
  Blend,
  Brush,
  ChevronDown,
  ChevronUp,
  Crop,
  Droplets,
  Eraser,
  Ellipsis,
  Fingerprint,
  Focus,
  Frame,
  Hand,
  Lasso,
  Magnet,
  MousePointer2,
  Move,
  PaintBucket,
  Pencil,
  PenTool,
  Pipette,
  RotateCcw,
  Shapes,
  Shuffle,
  SquareDashed,
  Stamp,
  SunMedium,
  Type,
  WandSparkles,
  Waves,
  ZoomIn,
} from 'lucide-react';

import { DEFAULT_BACKGROUND_COLOR, DEFAULT_FOREGROUND_COLOR, useEditorStore } from '@/state/editorStore';
import type { ToolId } from '@/model/EditorValueTypes';
import { activeLayerOf } from '@/model/Layer';
import { ESSENTIAL_TOOL_IDS, MORE_TOOL_IDS, TOOL_IDS } from '@/model/toolRegistry';
import { SHORTCUTS, ariaKeyShortcut } from '@/lib/shell/keymap';
import { toolTooltipMeta } from '@/lib/shell/toolHints';
import { TOOLBAR_MORE_STOP_KEY, type ToolbarStop, toolbarRovingKeyboardAction } from '@/lib/shell/toolbarNav';
import {
  toolbarColorAriaLabel,
  toolbarColorTooltip,
  toolbarResetColorsAriaLabel,
  toolbarResetColorsTooltip,
  toolbarSwapColorsAriaLabel,
  toolbarSwapColorsTooltip,
  type ToolbarColorTarget,
} from '@/lib/shell/toolbarColors';
import { Dropdown, IconButton, Tooltip } from '@/ui/primitives';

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
const toolIcons: Record<ToolId, LucideIcon> = {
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

function scrollBehavior(): ScrollBehavior {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

// Order and the Essentials/More split come from the registry, so a new tool appears here by
// declaring `toolbarGroup` there rather than by editing three parallel lists.
const tools: ToolbarEntry[] = TOOL_IDS.map(toolbarEntry);
const essentialsTools: ToolbarEntry[] = ESSENTIAL_TOOL_IDS.map(toolbarEntry);
const moreTools: ToolbarEntry[] = MORE_TOOL_IDS.map(toolbarEntry);

export function Toolbar() {
  const activeTool = useEditorStore((state) => state.activeTool);
  const experienceMode = useEditorStore((state) => state.experienceMode);
  const document = useEditorStore((state) => state.document);
  const activeEditTarget = useEditorStore((state) => state.activeEditTarget);
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  const foregroundColor = useEditorStore((state) => state.foregroundColor);
  const backgroundColor = useEditorStore((state) => state.backgroundColor);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);
  const swapColors = useEditorStore((state) => state.swapColors);
  const resetColors = useEditorStore((state) => state.resetColors);
  const quickMaskActive = useEditorStore((state) => state.quickMaskActive);
  const activeLayer = activeLayerOf(document);
  const editingMask = Boolean(activeLayer && activeEditTarget?.layerId === activeLayer.id && activeEditTarget.kind === 'mask' && activeLayer.hasMask);
  const hintContext = {
    activeLayer: activeLayer ? { locked: activeLayer.locked, type: activeLayer.type, vector: Boolean(activeLayer.vector) } : null,
    editingMask,
    hasDocument: document !== null,
    hasSelection: Boolean(document?.selection?.bounds),
    quickMaskActive,
  };
  const directTools = experienceMode === 'pro' ? tools : essentialsTools;
  const activeMoreTool = experienceMode === 'essentials'
    ? moreTools.find((tool) => tool.id === activeTool) ?? null
    : null;
  const activeMoreToolMeta = activeMoreTool ? toolTooltipMeta(activeMoreTool.id, hintContext) : null;
  const moreToolsLabel = activeMoreToolMeta
    ? 'More tools, ' + activeMoreToolMeta.label + ' selected'
    : 'More tools';
  const moreToolsTooltip = (
    <span className="block max-w-[230px]">
      <span className="block font-medium">More tools</span>
      <span className="mt-1 block leading-4 text-secondary">
        {activeMoreToolMeta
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

  // Focus can rest on the menu trigger without selecting anything, so track the
  // roving focus separately and fall back to the active tool's stop. Resetting
  // on active-tool changes keeps Tab landing on the selected tool after an
  // external switch (e.g. the V/B/E global shortcuts).
  const [focusedStopKey, setFocusedStopKey] = useState<string | null>(null);

  useEffect(() => {
    setFocusedStopKey(null);
  }, [activeStopKey]);

  // In Pro the rail lists all 26 tools in one column — 1,036px of buttons in a
  // box the window bounds to roughly 490px at 1280x720 — and `overflow-y-auto`
  // scrolled it silently, so seven tools sat below the fold with nothing saying
  // so. This is the affordance the tab strip and the Tool Options row already
  // use, kept local to the rail. Unlike those two the viewport has no single
  // content wrapper to observe, so a changed tool list is picked up through the
  // effect's dependency instead of a second observed node.
  const [overflow, setOverflow] = useState<ToolbarOverflow>(NO_TOOLBAR_OVERFLOW);
  const toolViewportRef = useRef<HTMLDivElement | null>(null);
  const stopRefs = useRef(new Map<string, HTMLButtonElement>());
  const previousRevealTargetRef = useRef<{ mode: typeof experienceMode; stopKey: string } | null>(null);

  useEffect(() => {
    const previousTarget = previousRevealTargetRef.current;
    previousRevealTargetRef.current = { mode: experienceMode, stopKey: activeStopKey };

    if (previousTarget === null || (previousTarget.mode === experienceMode && previousTarget.stopKey === activeStopKey)) {
      return;
    }

    const viewport = toolViewportRef.current;
    const selectedTool = stopRefs.current.get(activeStopKey);

    if (!viewport || !selectedTool) {
      return;
    }

    const viewportBounds = viewport.getBoundingClientRect();
    const selectedBounds = selectedTool.getBoundingClientRect();
    const visibleTop = viewportBounds.top + viewport.clientTop;
    const visibleBottom = visibleTop + viewport.clientHeight;

    if (selectedBounds.top < visibleTop) {
      viewport.scrollBy({ behavior: scrollBehavior(), top: selectedBounds.top - visibleTop });
    } else if (selectedBounds.bottom > visibleBottom) {
      viewport.scrollBy({ behavior: scrollBehavior(), top: selectedBounds.bottom - visibleBottom });
    }
  }, [activeStopKey, experienceMode]);

  useEffect(() => {
    const viewport = toolViewportRef.current;

    if (!viewport) {
      return;
    }

    const refreshOverflow = () => {
      const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      const next = {
        atEnd: viewport.scrollTop >= maxScrollTop - 1,
        atStart: viewport.scrollTop <= 1,
        present: maxScrollTop > 1,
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
  }, [directTools]);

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

  const tabbableStopKey = focusedStopKey ?? activeStopKey;

  const registerStop = (key: string) => (node: HTMLButtonElement | null) => {
    if (node) {
      stopRefs.current.set(key, node);
    } else {
      stopRefs.current.delete(key);
    }
  };

  const handleToolbarKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || document === null) {
      return;
    }

    const action = toolbarRovingKeyboardAction(event.key, tabbableStopKey, stops);

    if (!action) {
      return;
    }

    // Claim the key so the canvas nudge handler (window keydown) does not also
    // act while the user is roving the palette.
    event.preventDefault();
    event.stopPropagation();

    setFocusedStopKey(action.key);

    if (action.type === 'select') {
      setActiveTool(action.toolId);
    }

    stopRefs.current.get(action.key)?.focus();
  };

  return (
    <aside
      aria-label="Editor tools"
      className={clsx(
        'flex min-h-0 w-toolbar flex-col items-center border-r border-strong bg-panel py-2 transition-colors duration-150 ease-pro',
        !document && 'bg-app',
      )}
      data-document-state={document ? 'ready' : 'empty'}
      id="editor-tool-rail"
      tabIndex={-1}
    >
      {overflow.present ? <p className="sr-only" id={TOOLBAR_OVERFLOW_HINT_ID}>{TOOLBAR_COPY.overflowHint}</p> : null}
      {overflow.present ? (
        <button
          aria-label={TOOLBAR_COPY.previous}
          className="focus-ring mb-1 grid h-6 w-9 shrink-0 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
          disabled={overflow.atStart}
          onClick={() => moveTools('previous')}
          title={TOOLBAR_COPY.previous}
          type="button"
        >
          <ChevronUp aria-hidden="true" className="h-3 w-3" />
        </button>
      ) : null}
      <div
        aria-describedby={overflow.present ? TOOLBAR_OVERFLOW_HINT_ID : undefined}
        aria-label="Editor tools"
        aria-orientation="vertical"
        className="flex flex-1 flex-col items-center gap-1 overflow-y-auto px-1"
        onKeyDown={handleToolbarKeyDown}
        ref={toolViewportRef}
        role="toolbar"
      >
        {directTools.map((tool) => {
          const Icon = tool.icon;
          const meta = toolTooltipMeta(tool.id, hintContext);
          const ariaShortcut = ariaKeyShortcut(meta.shortcut);

          return (
            <Tooltip
              content={
                <span className="block max-w-[230px]">
                  <span className="flex min-w-28 items-center justify-between gap-5">
                    <span>{meta.label}</span>
                    <span className="numeric text-secondary">{meta.shortcut}</span>
                  </span>
                  <span className="mt-1 block leading-4 text-secondary">{meta.hint}</span>
                </span>
              }
              key={tool.id}
            >
              <IconButton
                active={document !== null && activeTool === tool.id}
                aria-disabled={document === null}
                aria-keyshortcuts={ariaShortcut}
                className={clsx(document === null && 'opacity-45 hover:bg-transparent hover:text-secondary active:scale-100')}
                label={document ? meta.ariaLabel : meta.ariaLabel + '. Open or create a document to use this tool.'}
                onClick={document ? () => setActiveTool(tool.id) : undefined}
                onFocus={() => setFocusedStopKey(tool.id)}
                ref={registerStop(tool.id)}
                tabIndex={tabbableStopKey === tool.id ? 0 : -1}
              >
                <Icon aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            </Tooltip>
          );
        })}
        {/*
          Pinned, not appended: at 1280x720 Essentials has 525px of rail in a
          472px column, and the one thing below the fold was the route to the
          other fourteen tools. The Dropdown stays the scroller's last DOM child
          and the roving model reads the `stops` array, not DOM order, so
          nothing in toolbarNav moves. The wash matches the aside so the tools
          scrolling underneath do not show through.
        */}
        {experienceMode === 'essentials' ? (
          <div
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
                  disabledReason: document === null ? 'Open or create a document to use this tool.' : undefined,
                  label: meta.label,
                  shortcut: meta.shortcut,
                  onSelect: () => setActiveTool(tool.id),
                };
              })}
              side="right"
              trigger={(
                <IconButton
                  active={document !== null && activeMoreTool !== null}
                  label={moreToolsLabel}
                  onFocus={() => setFocusedStopKey(TOOLBAR_MORE_STOP_KEY)}
                  ref={registerStop(TOOLBAR_MORE_STOP_KEY)}
                  tabIndex={tabbableStopKey === TOOLBAR_MORE_STOP_KEY ? 0 : -1}
                >
                  <Ellipsis aria-hidden="true" className="h-4 w-4" />
                </IconButton>
              )}
              triggerDisabled={document === null}
              triggerDisabledLabel="More tools unavailable. Open or create a document to start editing."
              triggerTooltip={moreToolsTooltip}
              triggerTooltipSide="right"
            />
          </div>
        ) : null}
      </div>
      {overflow.present ? (
        <button
          aria-label={TOOLBAR_COPY.next}
          className="focus-ring mt-1 grid h-6 w-9 shrink-0 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
          disabled={overflow.atEnd}
          onClick={() => moveTools('next')}
          title={TOOLBAR_COPY.next}
          type="button"
        >
          <ChevronDown aria-hidden="true" className="h-3 w-3" />
        </button>
      ) : null}
      <div className={clsx('mb-1 mt-2 flex flex-col items-center gap-1 transition-opacity duration-150 ease-pro', !document && 'opacity-55')}>
        <div className="relative h-10 w-10">
          <ToolbarColorSwatch
            className="focus-ring-within absolute bottom-0 right-0 h-6 w-6 overflow-hidden rounded border border-strong shadow-sm transition-[border-color,box-shadow] duration-150 ease-pro hover:border-accent-hover"
            color={backgroundColor}
            onChange={setBackgroundColor}
            target="background"
          />
          <ToolbarColorSwatch
            className="focus-ring-within absolute left-0 top-0 h-7 w-7 overflow-hidden rounded border border-primary shadow-sm transition-[border-color,box-shadow] duration-150 ease-pro hover:border-accent-hover"
            color={foregroundColor}
            onChange={setForegroundColor}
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
              <Shuffle aria-hidden="true" className="h-3 w-3" />
            </button>
          </Tooltip>
          <Tooltip content={toolbarResetColorsTooltip(SHORTCUTS.defaultColors, DEFAULT_FOREGROUND_COLOR, DEFAULT_BACKGROUND_COLOR)} side="right">
            <button
              aria-keyshortcuts={ariaKeyShortcut(SHORTCUTS.defaultColors)}
              aria-label={toolbarResetColorsAriaLabel(SHORTCUTS.defaultColors)}
              className="focus-ring grid h-6 w-6 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
              onClick={resetColors}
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

function ToolbarColorSwatch({
  className,
  color,
  onChange,
  target,
}: {
  className: string;
  color: string;
  onChange: (color: string) => void;
  target: ToolbarColorTarget;
}) {
  const label = toolbarColorAriaLabel(target, color);

  return (
    <Tooltip content={toolbarColorTooltip(target, color)} side="right">
      <label
        aria-label={label}
        className={className}
        style={{ backgroundColor: color }}
      >
        <input
          aria-label={label}
          className="h-full w-full cursor-pointer opacity-0"
          onChange={(event) => onChange(event.currentTarget.value)}
          type="color"
          value={color}
        />
      </label>
    </Tooltip>
  );
}
