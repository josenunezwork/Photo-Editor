import { PanelsLeftRight } from 'lucide-react';
import type { RefObject } from 'react';
import { panelDockRestoreLabel, panelDockRestoreTooltip } from '@/lib/shell/panelDock';
import { useEditorStore } from '@/state/editorStore';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';

/**
 * D5-2 — the stage's floating buttons sit BELOW the document tab strip, never
 * on it. `<main>` is their positioned ancestor and the `h-8` strip is its first
 * row, so the `top-3` these wrappers used to carry put a `min-h-11` trigger's
 * lower half over the strip at `z-page`: a press at the New-tab button's own
 * centre landed on the floating button instead, and at 375 and 480 the whole
 * right end of the tab row — the overflow chevron included — was unreachable.
 * 44 px clears the 32 px strip outright. Nothing else occupies that band: the
 * zoom readout is centred at `top-12` and the selection bar is left-anchored at
 * `top-14`, and all three surfaces are suppressed together in Zen and the Hub.
 */
const STAGE_FLOATING_BUTTON_CLASS = 'absolute right-2 top-11 z-page';

export function NarrowPanelDockOpenButton({
  buttonRef,
  onClick,
  open,
}: {
  buttonRef: RefObject<HTMLButtonElement>;
  onClick: () => void;
  open: boolean;
}) {
  return (
    <div
      className={
        open
          ? `pointer-events-none invisible ${STAGE_FLOATING_BUTTON_CLASS}`
          : STAGE_FLOATING_BUTTON_CLASS
      }
      data-open-panels="drawer"
    >
      <Tooltip content="Open the Adjust panel as a temporary drawer" side="left">
        <button
          aria-label="Open Adjust drawer"
          className="btn btn-quiet focus-ring mo-press inline-flex min-h-11 items-center gap-1.5 rounded border border-transparent bg-button-fill px-2.5 text-[11px] font-medium text-primary shadow-xl shadow-black/25 backdrop-blur-sm transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
          data-narrow-panel-sheet-trigger="true"
          onClick={onClick}
          ref={buttonRef}
          type="button"
        >
          <PanelsLeftRight
            aria-hidden="true"
            className="h-3.5 w-3.5 text-accent"
          />
          Adjust
        </button>
      </Tooltip>
    </div>
  );
}

export function PanelDockRestoreButton({ onClick }: { onClick: () => void }) {
  const experienceMode = useEditorStore((state) => state.experienceMode);

  return (
    <div className={STAGE_FLOATING_BUTTON_CLASS} data-open-panels="dock">
      <Tooltip content={panelDockRestoreTooltip(experienceMode)} side="left">
        <IconButton
          className="border-border bg-panel shadow-xl shadow-black/20 backdrop-blur-sm"
          label={panelDockRestoreLabel()}
          onClick={onClick}
          size="sm"
        >
          <PanelsLeftRight aria-hidden="true" className="h-3.5 w-3.5" />
        </IconButton>
      </Tooltip>
    </div>
  );
}
