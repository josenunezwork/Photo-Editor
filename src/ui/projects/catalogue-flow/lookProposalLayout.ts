import { numberText } from '@/lib/shell/copyFormat';

/**
 * The suggested look's size on the project page: one strip whose height follows the window, so a whole row of the
 * person's photos stays visible under it. Pure numbers here; the panel draws from the CSS twins below, which give
 * the same values without a resize listener.
 */

/** A sample frame's edge: 15% of the window height, never under 88 px or over 132 px. */
export const LOOK_FRAME_EDGE = { min: 88, viewportShare: 0.15, max: 132 } as const;
/** The strip's tallest height: 208 px in a 720 px window, growing evenly to 248 px at 900 px. */
export const LOOK_PANEL_HEIGHT = { shortWindow: 720, short: 208, tallWindow: 900, tall: 248 } as const;
/** The strip's own top and bottom padding (`py-2`), part of the panel height. */
export const LOOK_PANEL_PADDING = 16;
/** The right column: title, summary, the primary at full width, and the two quiet actions. */
export const LOOK_ACTION_COLUMN_WIDTH = 300;
/** The least width three Before/After pairs keep (~74 px per frame) before the action column wraps cleanly under them. */
export const LOOK_PAIRS_MIN_WIDTH = 480;
/** The gap between the pairs and the action column (`gap-x-4`). */
export const LOOK_STRIP_COLUMN_GAP = 16;
/**
 * The strip is one row only from this width of its own box. Its height limit applies from here and never below: a
 * wrapped strip is taller than the limit, and capping it there cut the primary button in half behind a scrollbar
 * (a 1280 px window with Ask open). The panel's class spells the same number in a container query.
 */
export const LOOK_ONE_ROW_MIN_WIDTH = LOOK_PAIRS_MIN_WIDTH + LOOK_STRIP_COLUMN_GAP + LOOK_ACTION_COLUMN_WIDTH;

/**
 * What sits above the strip on a desktop project page: the app bar, the project header, the status band and the
 * grid's toolbar, with the gaps between them. Read from the page's classes, not measured in a browser.
 */
export const PROJECT_PAGE_CHROME_ABOVE_LOOK = 300;
/** A photo tile at the grid's default size: the 140 px thumbnail box, its border and the 28 px title row. */
export const PROJECT_GRID_DEFAULT_ROW = 140 + 30;
/** The gap between the strip and the first row of photos. */
export const LOOK_PANEL_GAP_BELOW = 8;
/** The one line under the strip that says how many photos the look leaves alone; shown only while it has something to say. */
export const LEFT_ALONE_LINE_HEIGHT = 28;

const clamp = (min: number, value: number, max: number) => Math.min(max, Math.max(min, value));
const PANEL_SLOPE = (LOOK_PANEL_HEIGHT.tall - LOOK_PANEL_HEIGHT.short) / (LOOK_PANEL_HEIGHT.tallWindow - LOOK_PANEL_HEIGHT.shortWindow);

export interface LookProposalLayout {
  /** One Before or After frame's edge in px. */
  readonly frameEdge: number;
  /** The strip's tallest height in px while its Adjust row is closed. */
  readonly panelHeight: number;
  /** Window height left under the page chrome and the strip, for the person's photos. */
  readonly roomForPhotos: number;
}

export function lookProposalLayout(viewport: { readonly width: number; readonly height: number },
  options: { /** The left-alone line is showing under the strip. */ readonly leftAloneLine?: boolean } = {}): LookProposalLayout {
  const frameEdge = Math.round(clamp(LOOK_FRAME_EDGE.min, viewport.height * LOOK_FRAME_EDGE.viewportShare, LOOK_FRAME_EDGE.max));
  const panelHeight = Math.round(clamp(LOOK_PANEL_HEIGHT.short,
    LOOK_PANEL_HEIGHT.short + (viewport.height - LOOK_PANEL_HEIGHT.shortWindow) * PANEL_SLOPE, LOOK_PANEL_HEIGHT.tall));
  return { frameEdge, panelHeight, roomForPhotos: viewport.height - PROJECT_PAGE_CHROME_ABOVE_LOOK - panelHeight - LOOK_PANEL_GAP_BELOW
    - (options.leftAloneLine ? LEFT_ALONE_LINE_HEIGHT : 0) };
}

/** The frame edge as CSS, the same clamp as `lookProposalLayout`. */
export const LOOK_FRAME_EDGE_CSS = `clamp(${LOOK_FRAME_EDGE.min}px, ${numberText(LOOK_FRAME_EDGE.viewportShare * 100)}vh, ${LOOK_FRAME_EDGE.max}px)`;
/** The strip's inner height limit as CSS: the panel height less its own padding, scaled with rem for large browser text. */
export const LOOK_STRIP_MAX_HEIGHT_CSS = `calc(clamp(${LOOK_PANEL_HEIGHT.short / 16}rem, ${LOOK_PANEL_HEIGHT.short / 16}rem + (100vh - ${LOOK_PANEL_HEIGHT.shortWindow}px) * ${PANEL_SLOPE.toFixed(4)}, ${LOOK_PANEL_HEIGHT.tall / 16}rem) - ${LOOK_PANEL_PADDING / 16}rem)`;
