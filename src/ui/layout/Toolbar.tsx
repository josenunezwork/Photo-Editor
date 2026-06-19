import type { LucideIcon } from 'lucide-react';

import {
  Brush,
  Crop,
  Droplets,
  Eraser,
  Frame,
  Hand,
  Lasso,
  MousePointer2,
  Move,
  PaintBucket,
  Pencil,
  Pipette,
  SquareDashed,
  Stamp,
  Type,
  WandSparkles,
  ZoomIn,
} from 'lucide-react';

import { type ToolId, useEditorStore } from '@/state/editorStore';
import { TOOL_SHORTCUTS } from '@/lib/keymap';
import { IconButton, Tooltip } from '@/ui/primitives';

interface ToolDefinition {
  id: ToolId;
  label: string;
  shortcut: string;
  icon: LucideIcon;
}

const tools: ToolDefinition[] = [
  { id: 'move', label: 'Move', shortcut: TOOL_SHORTCUTS.move, icon: Move },
  { id: 'transform', label: 'Free Transform', shortcut: TOOL_SHORTCUTS.transform, icon: Frame },
  { id: 'marquee', label: 'Marquee', shortcut: TOOL_SHORTCUTS.marquee, icon: SquareDashed },
  { id: 'lasso', label: 'Lasso', shortcut: TOOL_SHORTCUTS.lasso, icon: Lasso },
  { id: 'wand', label: 'Magic Wand', shortcut: TOOL_SHORTCUTS.wand, icon: WandSparkles },
  { id: 'crop', label: 'Crop', shortcut: TOOL_SHORTCUTS.crop, icon: Crop },
  { id: 'brush', label: 'Brush', shortcut: TOOL_SHORTCUTS.brush, icon: Brush },
  { id: 'pencil', label: 'Pencil', shortcut: TOOL_SHORTCUTS.pencil, icon: Pencil },
  { id: 'eraser', label: 'Eraser', shortcut: TOOL_SHORTCUTS.eraser, icon: Eraser },
  { id: 'bucket', label: 'Bucket Fill', shortcut: TOOL_SHORTCUTS.bucket, icon: PaintBucket },
  { id: 'gradient', label: 'Gradient', shortcut: TOOL_SHORTCUTS.gradient, icon: Droplets },
  { id: 'clone', label: 'Clone', shortcut: TOOL_SHORTCUTS.clone, icon: Stamp },
  { id: 'text', label: 'Text', shortcut: TOOL_SHORTCUTS.text, icon: Type },
  { id: 'picker', label: 'Color Picker', shortcut: TOOL_SHORTCUTS.picker, icon: Pipette },
  { id: 'zoom', label: 'Zoom', shortcut: TOOL_SHORTCUTS.zoom, icon: ZoomIn },
  { id: 'hand', label: 'Hand', shortcut: TOOL_SHORTCUTS.hand, icon: Hand },
];

export function Toolbar() {
  const activeTool = useEditorStore((state) => state.activeTool);
  const setActiveTool = useEditorStore((state) => state.setActiveTool);
  const foregroundColor = useEditorStore((state) => state.foregroundColor);
  const backgroundColor = useEditorStore((state) => state.backgroundColor);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);

  return (
    <aside className="flex min-h-0 w-toolbar flex-col items-center border-r border-strong bg-panel py-2">
      <div className="flex flex-1 flex-col items-center gap-1 overflow-y-auto px-1">
        {tools.map((tool) => {
          const Icon = tool.icon;

          return (
            <Tooltip
              content={
                <span className="flex min-w-28 items-center justify-between gap-5">
                  <span>{tool.label}</span>
                  <span className="numeric text-muted">{tool.shortcut}</span>
                </span>
              }
              key={tool.id}
            >
              <IconButton
                active={activeTool === tool.id}
                label={tool.label}
                onClick={() => setActiveTool(tool.id)}
              >
                <Icon aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            </Tooltip>
          );
        })}
      </div>
      <div className="relative mb-1 mt-2 h-10 w-10">
        <label
          aria-label="Background color"
          className="focus-ring absolute bottom-0 right-0 h-6 w-6 overflow-hidden rounded border border-strong shadow-sm"
          style={{ backgroundColor }}
        >
          <input
            aria-label="Background color"
            className="h-full w-full cursor-pointer opacity-0"
            onChange={(event) => setBackgroundColor(event.currentTarget.value)}
            type="color"
            value={backgroundColor}
          />
        </label>
        <label
          aria-label="Foreground color"
          className="focus-ring absolute left-0 top-0 h-7 w-7 overflow-hidden rounded border border-primary shadow-sm"
          style={{ backgroundColor: foregroundColor }}
        >
          <input
            aria-label="Foreground color"
            className="h-full w-full cursor-pointer opacity-0"
            onChange={(event) => setForegroundColor(event.currentTarget.value)}
            type="color"
            value={foregroundColor}
          />
        </label>
        <MousePointer2 aria-hidden="true" className="absolute bottom-0 left-0 h-3 w-3 text-muted" />
      </div>
    </aside>
  );
}
