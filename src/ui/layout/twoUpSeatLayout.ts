import { TWO_UP_WIDTH_VARIABLE } from '@/state/twoUpStore';

export const TWO_UP_PANE_MIN_PX = 280;
/** Room for the canvas's own bottom row: the Jobs capsule beside its zoom bar. */
export const TWO_UP_CANVAS_MIN_PX = 384;
export const TWO_UP_SPLITTER_PX = 4;

/** `min-width` wins over `max-width`, so on a stage too narrow for both the pane keeps two fifths. */
export const twoUpPaneStyle = (share: number) => ({
  width: `${(share * 100).toString()}%`,
  minWidth: `min(${TWO_UP_PANE_MIN_PX.toString()}px, 40%)`,
  maxWidth: `calc(100% - ${(TWO_UP_CANVAS_MIN_PX + TWO_UP_SPLITTER_PX).toString()}px)`,
});

/** Published like the view bar's width: chrome laid out from the window's edge (Jobs, the suggestion bar) steps over the pane. */
export function publishTwoUpWidth(pane: HTMLElement): () => void {
  const root = document.documentElement;
  const publish = () => root.style.setProperty(TWO_UP_WIDTH_VARIABLE, `${(pane.offsetWidth + TWO_UP_SPLITTER_PX).toString()}px`);
  publish();
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish);
  observer?.observe(pane);
  return () => {
    observer?.disconnect();
    root.style.removeProperty(TWO_UP_WIDTH_VARIABLE);
  };
}
