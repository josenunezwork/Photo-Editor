/**
 * The canvas's floating chrome, as arithmetic instead of prose.
 *
 * E2-1 (one floating stack). On a desktop viewport (`sm` and wider) the bottom
 * of the canvas is ONE row, 0.75 rem above the canvas edge, and each seat in it
 * holds one thing:
 *
 * - bottom-right, the view bar (`CanvasViewBar`), with the notification bell
 *   (`NotificationCenter`) joined to its left end;
 * - bottom-centre, one action bar: the contextual suggestions
 *   (`NextStepsStrip`) or, while it shows, the instant-effect pill
 *   (`InstantEffectPill`), which REPLACES the suggestions instead of stacking
 *   above them.
 *
 * Every member of the row is a 36 px floating bar on a fine pointer (`p-1`
 * around a 28 px control), so their bottoms and tops line up. The bell needs to
 * know where the bar's left end is, and the action bar where the bell's is; the
 * bar publishes its own measured width as {@link VIEW_BAR_WIDTH_VARIABLE} for
 * exactly that, so neither is a guess about how many controls the bar holds.
 *
 * Below `sm` (a phone) the old vertical stack stays: the bar scrolls across the
 * whole width there, so the bell, the Jobs launcher and the strip sit above it.
 * The Jobs launcher is stacked there too; at `sm` and wider on a fine pointer
 * it is a 36 px capsule that joins the row left of the bell.
 *
 * Every class string below is written as a literal on purpose: Tailwind scans
 * this file (`content: ['./src/**\/*.{ts,tsx}']`) for the arbitrary-value
 * utilities it must emit, and an interpolated class name is invisible to it.
 */

/** One surface for every bar standing on the photo, as the view bar and the text box's bar have it. */
export const PHOTO_BAR_SURFACE_CLASS = 'floating-material rounded-floating shadow-xl shadow-black/25 ring-1 ring-inset ring-border';

/**
 * CR1 — the phone peek strip publishes its measured border-box height into
 * `--agent-canvas-reply-peek-inset`. Outside peek the variable is `0px`, so
 * these are byte-for-byte the same positions the bottom canvas controls have
 * always had; in peek they lift by exactly the strip's real height rather than
 * by a hard-coded guess. `CanvasView` re-exports this name — it was declared
 * there until the seats moved here, and the arithmetic below needs it at
 * module scope, which an import back from `CanvasView` could not give it
 * without a cycle.
 */
export const CANVAS_PEEK_INSET_VARIABLE = '--agent-canvas-reply-peek-inset';

/** Seat 1 — the view bar's own inset, the floor every seat above measures from. */
export const VIEW_BAR_BOTTOM_INSET_STYLE = { bottom: `calc(0.75rem + var(${CANVAS_PEEK_INSET_VARIABLE}, 0px))` } as const;

/** A note that belongs to the view bar but must not widen it (the bell and action bar read its width) floats 40 px above the bar's seat, as a sibling. */
export const VIEW_BAR_NOTE_STYLE = { bottom: `calc(${VIEW_BAR_BOTTOM_INSET_STYLE.bottom} + 40px)` } as const;

/** The navigator's picture stands on the view bar that opened it: the bar's 36 px and 8 px of air. The width is the map's own. */
export const NAVIGATOR_CARD_STYLE = { bottom: `calc(${VIEW_BAR_BOTTOM_INSET_STYLE.bottom} + 44px)`, width: 'max-content' } as const;

/** The look of such a note. It wraps: a cut-off sentence would hide its last words, which say what to do next. */
export const VIEW_BAR_NOTE_CLASS = 'absolute right-3 z-30 w-max max-w-[240px] rounded bg-elevated px-2 py-1 text-[11px] leading-4 text-secondary shadow-md';

/**
 * The view bar's own height, in the two pointer tiers, as the parts it is made
 * of: `p-1` twice and one control. Its hairline is an inset ring, which takes
 * no height, so a fine bar is the 36 px every floating bar on the canvas is.
 */
export const VIEW_BAR_HEIGHT_REM = {
  /** `[@media(pointer:coarse)]:h-11` — the product's 44 px floor. */
  coarse: 0.5 + 2.75,
  /** `size="sm"` — the 28 px fine-pointer step. */
  fine: 0.5 + 1.75,
} as const;

/**
 * The CSS custom property the view bar publishes on the root element: its own
 * border-box width in px, measured, `0px` while it is not laid out. The bell
 * and the bottom-centre action bar read it to stand clear of the bar's LEFT
 * end, which moves with the guide workflow's Cancel button while Guides loads.
 */
export const VIEW_BAR_WIDTH_VARIABLE = '--canvas-view-bar-w';

/**
 * The notification bell's seat.
 *
 * On a phone it is seat 2 of the vertical stack: one control and its air above
 * the bar in each pointer tier. At `sm` and wider it joins the bar's row at the
 * bar's left end: the same 0.75 rem inset as the bar on a fine pointer (the
 * bell is the bar's 36 px height), and centred on the 52 px coarse bar on a
 * coarse one (a 44 px bell, 0.25 rem higher). Its right edge is the bar's left
 * edge plus 0.375 rem of air.
 */
export const NOTIFICATION_TRIGGER_INSET_CLASS = 'bottom-[calc(3.5rem+var(--agent-canvas-reply-peek-inset,0px))] [@media(pointer:coarse)]:bottom-[calc(4.5rem+var(--agent-canvas-reply-peek-inset,0px))] sm:bottom-[calc(0.75rem+var(--agent-canvas-reply-peek-inset,0px))] sm:[@media(pointer:coarse)]:bottom-[calc(1rem+var(--agent-canvas-reply-peek-inset,0px))] sm:right-[calc(0.75rem+var(--canvas-view-bar-w,0px)+0.375rem)]';

/** The bell publishes the row it takes, its width and its air, on the root element; unset, it takes none. */
export const NOTIFICATION_TRIGGER_SEAT_VARIABLE = '--canvas-bell-w';

/** The bell's own width at `sm` and wider on a fine pointer: the 36 px floating capsule. */
export const NOTIFICATION_TRIGGER_WIDTH_REM = 2.25;

/**
 * Seat 3 — the Jobs launcher's whole `bottom-[…]` class in each tier.
 *
 * The launcher renders outside `.app-chrome`, in `automationRuntime`, so it
 * adds AppShell's published bottom gutter to the seat. It imports these two
 * class strings and concatenates them whole: Tailwind scans this file for the
 * arbitrary-value utilities it must emit, and a class the host assembled from
 * an interpolated `calc()` body would be invisible to that scan.
 */
export const AUTOMATION_JOBS_LAUNCHER_SEAT_CLASS = {
  coarse: '[@media(pointer:coarse)]:bottom-[calc(var(--editor-bottom-gutter,0px)+8.25rem+var(--agent-canvas-reply-peek-inset,0px))]',
  fine: 'bottom-[calc(var(--editor-bottom-gutter,0px)+6.5rem+var(--agent-canvas-reply-peek-inset,0px))]',
} as const;

/**
 * Seat 3 on the row — at `sm` and wider on a fine pointer the Jobs launcher is
 * a 36 px capsule IN the bottom row, not a 44 px square above it. It shares
 * the view bar's inset and stands left of the bell while there is one: the
 * bar's measured width, 0.375 rem of air, then {@link NOTIFICATION_TRIGGER_SEAT_VARIABLE},
 * so no hole is left beside the bar while no notice waits. On a coarse
 * pointer it keeps the stacked seat and its 44 px floor. The strip's right
 * reserve ({@link JOBS_LAUNCHER_ROW_RESERVE_REM}) clears the capsule.
 */
export const AUTOMATION_JOBS_LAUNCHER_ROW_SEAT_CLASS = 'sm:[@media(pointer:fine)]:bottom-[calc(var(--editor-bottom-gutter,0px)+1px+0.75rem+var(--agent-canvas-reply-peek-inset,0px))] sm:[@media(pointer:fine)]:right-[calc(var(--editor-right-gutter,0px)+0.75rem+var(--canvas-view-bar-w,0px)+0.375rem+var(--canvas-bell-w,0px))] sm:[@media(pointer:coarse)]:bottom-[calc(var(--editor-bottom-gutter,0px)+8.25rem+var(--agent-canvas-reply-peek-inset,0px))]';

/** Room the action bar leaves for the launcher capsule: its air plus the widest capsule (icon and count badge). */
export const JOBS_LAUNCHER_ROW_RESERVE_REM = 4.5;

/** The `calc()` body of a `bottom-[calc(…)]` class token, without its wrapper. */
function calcBody(classToken: string): string {
  return classToken.slice(classToken.indexOf('calc(') + 'calc('.length, classToken.lastIndexOf(')]'));
}

/**
 * Seat 3's arithmetic, read back out of the classes above so the two can never
 * drift: the seats test measures this stack in rem, and the host is pinned to
 * the classes themselves.
 */
export const AUTOMATION_JOBS_LAUNCHER_SEAT = {
  coarse: calcBody(AUTOMATION_JOBS_LAUNCHER_SEAT_CLASS.coarse),
  fine: calcBody(AUTOMATION_JOBS_LAUNCHER_SEAT_CLASS.fine),
} as const;

/** The element `AppShell` renders for the strip and the pill that takes its place. */
export const NEXT_STEPS_STRIP_PORTAL_ID = 'contextual-action-bar-portal';

/**
 * The bottom-centre action seat: where the next-steps strip sits,
 * in both disclosure states, and where the instant-effect pill takes its place.
 *
 * At `sm` and wider it is the canvas's bottom row, 0.75 rem above the edge like
 * the view bar, in the span between the tool column and the bell: the left
 * edge is the toolbar plus 12 px, and the right inset is the editor's published
 * right gutter, the bar's 0.75 rem, the bar's measured width, the bell's
 * 2.25 rem with 0.375 rem of air either side, and 0.5 rem more so the strip
 * never touches the bell. `--editor-right-gutter` mirrors the stage's grid
 * template branch for branch, so this is right with the dock open, closed or
 * with Ask in column presentation. Both pointer tiers share the row: the strip
 * and the bar are both `p-1` around a control of the tier's height.
 *
 * The strip hides itself while the pill's seat is in the same portal
 * (`[:has(>[data-instant-effect-pill-seat])>&]:hidden`): the later one
 * replaces the earlier and they never stack. Fit stops measuring a hidden seat,
 * and the pill is measured as a transient seat on the same row instead.
 *
 * The phone tier is unchanged: the fourth seat of the canvas's vertical stack,
 * above the view bar at 0.75rem, the bell at 4.5rem and the Jobs launcher at
 * 8.25rem, lifted by the phone peek inset like the seats below it.
 *
 * Both disclosure states MUST carry the identical string; a test pins that,
 * because the strip visibly jumps when they drift.
 *
 * UX10 F1 — Ask's manual card takes this strip's place rather than sharing the
 * corner with it: AppShell hides the strip's portal while the card is up, and
 * the strip returns here, unmoved, when the card goes.
 */
export const NEXT_STEPS_STRIP_PLACEMENT_CLASS = 'pointer-events-none fixed bottom-[calc(var(--statusbar-h)+11.5rem+var(--agent-canvas-reply-peek-inset,0px))] left-3 right-3 z-page flex min-h-11 items-end justify-center sm:absolute sm:bottom-3 sm:min-h-0 sm:left-[calc(var(--editor-left-gutter,var(--toolbar-w))+12px)] sm:right-[calc(var(--editor-right-gutter,0px)+0.75rem+var(--canvas-view-bar-w,0px)+8rem)] [:has(>[data-instant-effect-pill-seat])>&]:hidden';

/**
 * The action row's own height on a fine pointer: `p-1` around a 28 px control,
 * the same 36 px as the view bar beside it, so the two share one top edge.
 */
export const NEXT_STEPS_STRIP_ROW_REM = 2.25;

/**
 * MAGIC2 I3 / E2-1 — the instant-effect pill (`InstantEffectPill`) takes the
 * bottom-centre action seat itself, not a seat above it: the same portal (so it
 * is hidden with the strip while Ask's manual card is up), the same span and
 * the same row in every tier. While it shows, the strip hides (see
 * {@link NEXT_STEPS_STRIP_PLACEMENT_CLASS}); when it retires, the strip
 * is back where it was.
 */
export const INSTANT_EFFECT_PILL_SEAT_CLASS = 'pointer-events-none fixed bottom-[calc(var(--statusbar-h)+11.5rem+var(--agent-canvas-reply-peek-inset,0px))] left-3 right-3 z-page flex justify-center sm:absolute sm:bottom-3 sm:left-[calc(var(--editor-left-gutter,var(--toolbar-w))+12px)] sm:right-[calc(var(--editor-right-gutter,0px)+0.75rem+var(--canvas-view-bar-w,0px)+8rem)]';

/**
 * Where the row has no room for the pill (a narrow canvas beside Ask and the panels), it stands one row up, over the
 * view bar, and two up while the Pro selection bar has that place. Put after the seat class, these win at `sm`.
 */
export const INSTANT_EFFECT_PILL_LIFTED_CLASS = {
  one: 'sm:!bottom-14 sm:!right-[calc(var(--editor-right-gutter,0px)+0.75rem)]',
  two: 'sm:!bottom-[6.25rem] sm:!right-[calc(var(--editor-right-gutter,0px)+0.75rem)]',
} as const;

/**
 * The view bar's own element, as `CanvasViewBar` marks it. Ask's manual card
 * measures it to decide whether it stands under seat 1 and so owes the peek
 * inset (`AskPanel`); the census finds the bar by the same marker.
 */
export const CANVAS_VIEW_BAR_SELECTOR = '[data-canvas-bottom-controls="true"]';

/**
 * Whether a bottom card (Ask's peek strip or manual card, anchored at the
 * status bar) stands on the canvas's bottom-right corner and so must publish
 * its height as `--agent-canvas-reply-peek-inset`, lifting seats 1–3 above it.
 * It does when it reaches the viewport's right edge (the sheet's peek, any
 * card on a phone), or when its right edge passes the view bar's left edge —
 * the dock-open 1024 px case, where the canvas is narrow enough that the bar
 * reaches back under a 420 px card. Beside the corner it owes nothing, and the
 * bar does not move.
 */
export function askCardStandsOnCanvasCorner(
  card: Pick<DOMRect, 'right'>,
  viewBar: Pick<DOMRect, 'left' | 'width'> | null,
  viewportWidth: number,
): boolean {
  if (card.right >= viewportWidth - 1) return true;
  return viewBar !== null && viewBar.width > 0 && card.right > viewBar.left;
}

/**
 * The bottom-LEFT corner's one positioned member: the Pro selection bar
 * (`CanvasView`), which renders in the SAME containing block as the view bar
 * (`#canvas-workspace`) and so clears the same two bar heights.
 *
 * Same arithmetic as the phone bell seat: 0.75 rem of inset, the bar's height
 * in this pointer tier, and 0.5 rem of air. Fine is 0.75 + 2.25 + 0.5 = 3.5 rem;
 * coarse is 0.75 + 3.25 + 0.5 = 4.5 rem. With the fine tier
 * only, the HUD's bottom sits 10 px inside the coarse bar at 1024×768 (measured:
 * HUD bottom 685, bar top 675). An inline style cannot carry a media query, so
 * the seat is a class pair like seat 2's.
 */
export const SELECTION_BAR_BOTTOM_INSET_CLASS = 'bottom-[calc(3.5rem+var(--agent-canvas-reply-peek-inset,0px))] [@media(pointer:coarse)]:bottom-[calc(4.5rem+var(--agent-canvas-reply-peek-inset,0px))]';

/**
 * One bar on the photo at a time: while Ask's own small menu stands on the marked area, the selection's bar steps aside.
 * The two are siblings in the canvas workspace, so this needs nothing from Ask but the attribute its menu carries.
 */
export const YIELDS_TO_ASK_TAG_CLASS = '[:has(>[data-ask-area-tag])>&]:hidden [:has(>[data-move-thing])>&]:hidden';

/**
 * A wrapped Pro selection bar stays left of the Jobs launcher's stage-right
 * seat, including its count badge. The reserved width includes both edge gaps;
 * the HUD keeps its natural width on a wide canvas.
 */
export const SELECTION_BAR_JOBS_CLEARANCE_CLASS = 'max-w-[calc(100%-9.25rem)]';
