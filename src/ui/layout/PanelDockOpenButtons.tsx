import { PanelsLeftRight } from 'lucide-react';
import { useLayoutEffect, useRef, type RefObject } from 'react';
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

/**
 * Publishes the top-right floating button's width + air on `:root` so top-right
 * canvas bars (`CropActionStrip`) sit beside it instead of under it when All Panels
 * is off or the narrow drawer trigger is showing.
 */
const PANEL_DOCK_FLOATING_WIDTH_VAR = '--panel-dock-floating-w';
const FLOATING_BUTTON_GAP_PX = 8;

function usePublishFloatingButtonInset(
  ref: RefObject<HTMLDivElement>,
  visible: boolean,
  fallbackWidthPx: number,
) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!visible) {
      root.style.removeProperty(PANEL_DOCK_FLOATING_WIDTH_VAR);
      return;
    }
    const publish = () => {
      const width = Math.ceil(ref.current?.getBoundingClientRect().width ?? 0) || fallbackWidthPx;
      root.style.setProperty(PANEL_DOCK_FLOATING_WIDTH_VAR, `${(width + FLOATING_BUTTON_GAP_PX).toString()}px`);
    };
    publish();
    const observer = typeof ResizeObserver !== 'undefined' && ref.current ? new ResizeObserver(publish) : null;
    if (observer && ref.current) observer.observe(ref.current);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(PANEL_DOCK_FLOATING_WIDTH_VAR);
    };
  }, [ref, visible, fallbackWidthPx]);
}

export function NarrowPanelDockOpenButton({
  buttonRef,
  onClick,
  open,
}: {
  buttonRef: RefObject<HTMLButtonElement>;
  onClick: () => void;
  open: boolean;
}) {
  const seatRef = useRef<HTMLDivElement>(null);
  usePublishFloatingButtonInset(seatRef, !open, 80);

  return (
    <div
      className={
        open
          ? `pointer-events-none invisible ${STAGE_FLOATING_BUTTON_CLASS}`
          : STAGE_FLOATING_BUTTON_CLASS
      }
      ref={seatRef}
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
  const seatRef = useRef<HTMLDivElement>(null);
  usePublishFloatingButtonInset(seatRef, true, 28);

  return (
    <div className={STAGE_FLOATING_BUTTON_CLASS} ref={seatRef}>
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
