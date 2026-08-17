import type { LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';

import {
  Bandage,
  Brush,
  Crop,
  Droplets,
  Eraser,
  Ellipsis,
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
  Type,
  WandSparkles,
  Waves,
  ZoomIn,
} from 'lucide-react';

import { DEFAULT_BACKGROUND_COLOR, DEFAULT_FOREGROUND_COLOR, useEditorStore } from '@/state/editorStore';
import type { ToolId } from '@/model/EditorValueTypes';
import { SHORTCUTS, ariaKeyShortcut } from '@/lib/keymap';
import { toolTooltipMeta } from '@/lib/toolHints';
import { TOOLBAR_MORE_STOP_KEY, type ToolbarStop, toolbarRovingKeyboardAction } from '@/lib/toolbarNav';
import {
  toolbarColorAriaLabel,
  toolbarColorTooltip,
  toolbarResetColorsAriaLabel,
  toolbarResetColorsTooltip,
  toolbarSwapColorsAriaLabel,
  toolbarSwapColorsTooltip,
  type ToolbarColorTarget,
} from '@/lib/toolbarColors';
import { Dropdown, IconButton, Tooltip } from '@/ui/primitives';

interface ToolDefinition {
  id: ToolId;
  icon: LucideIcon;
}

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
  gradient: Droplets,
  clone: Stamp,
  heal: Bandage,
  patch: Shuffle,
  dodgeBurn: RotateCcw,
  sponge: Droplets,
  blurSharpen: WandSparkles,
  smudge: Brush,
  liquify: Waves,
  text: Type,
  pen: PenTool,
  shape: Shapes,
  picker: Pipette,
  zoom: ZoomIn,
  hand: Hand,
};

const toolOrder: ToolId[] = [
  'move',
  'transform',
  'marquee',
  'lasso',
  'magneticLasso',
  'wand',
  'crop',
  'brush',
  'pencil',
  'eraser',
  'bucket',
  'gradient',
  'clone',
  'heal',
  'patch',
  'dodgeBurn',
  'sponge',
  'blurSharpen',
  'smudge',
  'liquify',
  'text',
  'pen',
  'directSelect',
  'shape',
  'picker',
  'zoom',
  'hand',
];

const tools: ToolDefinition[] = toolOrder.map((id) => ({
  id,
  icon: toolIcons[id],
}));

const essentialsToolIds: ToolId[] = [
  'move',
  'transform',
  'marquee',
  'crop',
  'brush',
  'eraser',
  'bucket',
  'gradient',
  'text',
  'picker',
  'zoom',
  'hand',
];

const moreToolIds: ToolId[] = ['lasso', 'magneticLasso', 'wand', 'pencil', 'clone', 'heal', 'patch', 'dodgeBurn', 'sponge', 'blurSharpen', 'smudge', 'liquify', 'pen', 'directSelect', 'shape'];
const essentialsTools = essentialsToolIds.map((id) => ({ id, icon: toolIcons[id] }));
const moreTools = moreToolIds.map((id) => ({ id, icon: toolIcons[id] }));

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
  const activeLayer = document?.layers.find((layer) => layer.id === document.activeLayerId) ?? null;
  const editingMask = Boolean(activeLayer && activeEditTarget?.layerId === activeLayer.id && activeEditTarget.kind === 'mask' && activeLayer.hasMask);
  const hintContext = {
    activeLayer: activeLayer ? { locked: activeLayer.locked, type: activeLayer.type } : null,
    editingMask,
    hasDocument: document !== null,
    hasSelection: Boolean(document?.selection?.bounds),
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
          ? activeMoreToolMeta.label + ' is selected. Open to choose another specialist tool.'
          : 'Lasso, Magic Wand, Pencil, Clone, and Liquify.'}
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

  const tabbableStopKey = focusedStopKey ?? activeStopKey;
  const stopRefs = useRef(new Map<string, HTMLButtonElement>());

  const registerStop = (key: string) => (node: HTMLButtonElement | null) => {
    if (node) {
      stopRefs.current.set(key, node);
    } else {
      stopRefs.current.delete(key);
    }
  };

  const handleToolbarKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (document === null) {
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
    >
      <div
        aria-label="Editor tools"
        aria-orientation="vertical"
        className="flex flex-1 flex-col items-center gap-1 overflow-y-auto px-1"
        onKeyDown={handleToolbarKeyDown}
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
        {experienceMode === 'essentials' ? (
          <>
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
          </>
        ) : null}
      </div>
      <div className={clsx('mb-1 mt-2 flex flex-col items-center gap-1 transition-opacity duration-150 ease-pro', !document && 'opacity-55')}>
        <div className="relative h-10 w-10">
          <ToolbarColorSwatch
            className="focus-ring absolute bottom-0 right-0 h-6 w-6 overflow-hidden rounded border border-strong shadow-sm"
            color={backgroundColor}
            onChange={setBackgroundColor}
            target="background"
          />
          <ToolbarColorSwatch
            className="focus-ring absolute left-0 top-0 h-7 w-7 overflow-hidden rounded border border-primary shadow-sm"
            color={foregroundColor}
            onChange={setForegroundColor}
            target="foreground"
          />
          <MousePointer2 aria-hidden="true" className="absolute bottom-0 left-0 h-3 w-3 text-muted" />
        </div>
        <div className="flex items-center gap-1">
          <Tooltip content={toolbarSwapColorsTooltip(foregroundColor, backgroundColor, SHORTCUTS.swapColors)} side="right">
            <button
              aria-keyshortcuts={ariaKeyShortcut(SHORTCUTS.swapColors)}
              aria-label={toolbarSwapColorsAriaLabel(SHORTCUTS.swapColors)}
              className="focus-ring grid h-5 w-5 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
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
              className="focus-ring grid h-5 w-5 place-items-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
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
