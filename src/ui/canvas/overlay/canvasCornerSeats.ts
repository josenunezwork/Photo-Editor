/**
 * The canvas's bottom-right corner, as arithmetic instead of prose.
 *
 * Corner ownership (keep new widgets a deliberate choice). The bottom-right is
 * a FOUR-seat stack, and every seat is the one below it plus a control and its
 * air — so a widget added without a seat lands on another one. Until this
 * module the four values were declared in four files and related to each other
 * only in a comment inside `CanvasView.tsx`, which was wrong once already: the
 * round-7 tour falsified its "never collide at any width" claim at two of five
 * viewports (the view bar wrapped to two rows past the bell's fixed offset, and
 * the Jobs launcher landed in the strip's phone band). The coarse tiers exist
 * because the bar's and the bell's controls take the 44 px floor on a touch
 * pointer, which makes every seat above them taller too.
 *
 * Seat 1 — `VIEW_BAR_BOTTOM_INSET_STYLE`, 0.75 rem: the zoom/view bar
 *   (`CanvasViewBar`), one row at every width.
 * Seat 2 — `NOTIFICATION_TRIGGER_INSET_CLASS`, 3.5 rem fine / 4.5 rem coarse:
 *   the notification bell (`NotificationCenter`).
 * Seat 3 — `AUTOMATION_JOBS_LAUNCHER_SEAT_CLASS`, 6.5 rem fine / 8.25 rem
 *   coarse: the Jobs launcher, which renders OUTSIDE `.app-chrome`
 *   (`automationRuntime/AutomationWorkspaceHost`) and so adds AppShell's
 *   published `--editor-bottom-gutter` to its own seat. It imports the two
 *   class strings from here rather than restating their `calc()` bodies, which
 *   is why the classes — not the bodies — are the literals below.
 * Seat 4 — `CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS`, 11.5 rem on the phone tier:
 *   the contextual suggestion strip (`ContextualActionBar`). At `sm` and wider
 *   the strip moves out of the stack into its own row beside the bell, where it
 *   takes `bottom-12` on a fine pointer and the bell's own coarse tier on a
 *   coarse one — the view bar is 3.375 rem tall there, so 3 rem sat INSIDE it
 *   and the census counted the overlap on six surfaces at 1024×768 coarse.
 *
 * The bottom-LEFT corner is a separate stack (selection HUD, canvas hints) and
 * is not described here.
 *
 * Every class string below is written as a literal on purpose: Tailwind scans
 * this file (`content: ['./src/**\/*.{ts,tsx}']`) for the arbitrary-value
 * utilities it must emit, and an interpolated class name is invisible to it.
 */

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

/**
 * The view bar's own height, in the two pointer tiers, as the parts it is made
 * of: `p-1` twice, one control, and the two 1 px borders. Seat 2 and the
 * strip's wide-viewport tier are this plus air, and the seats test is what
 * keeps that true.
 */
export const VIEW_BAR_HEIGHT_REM = {
  /** `[@media(pointer:coarse)]:h-11` — the product's 44 px floor. */
  coarse: 0.5 + 2.75 + 0.125,
  /** `size="sm"` — the 28 px fine-pointer step. */
  fine: 0.5 + 1.75 + 0.125,
} as const;

/** Seat 2 — the notification bell's trigger, one control and its air above the bar. */
export const NOTIFICATION_TRIGGER_INSET_CLASS = 'bottom-[calc(3.5rem+var(--agent-canvas-reply-peek-inset,0px))] [@media(pointer:coarse)]:bottom-[calc(4.5rem+var(--agent-canvas-reply-peek-inset,0px))]';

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

/**
 * Seat 4 — where the contextual suggestion strip sits, in both disclosure
 * states.
 *
 * It used to take its right inset from a private `panelWidth + 16` computed in
 * MenuBar, which knew about the panel dock and nothing else — so with Ask in
 * column presentation the strip ran underneath the Ask column. AppShell already
 * publishes `--editor-right-gutter`, which mirrors the stage's grid template
 * branch for branch, and `gutter + 0.75rem` reproduces the old arithmetic
 * exactly (the gutter is `panelWidth + 4`). The extra 2.5rem on top of that
 * reserves the notification bell's own column, which is the 1024 collision:
 * the bell was painted on the bar's "Hide".
 *
 * The phone tier is the fourth seat of the canvas's bottom-right stack: the
 * view bar at 0.75rem, the bell at 4.5rem, the Jobs launcher at 8.25rem, this
 * at 11.5rem — each the one below it plus a 44 px control and its air.
 *
 * `sm:bottom-12` is the wide-viewport tier, where the strip leaves the stack
 * and sits beside the bell instead. On a coarse pointer 3 rem is INSIDE the
 * view bar (3.375 rem tall there, over a 0.75 rem inset), which the census
 * counted as a `bar×viewBar` overlap on six surfaces at 1024×768; the coarse
 * tier lifts the strip to the bell's own 4.5 rem, clear of the bar's top.
 *
 * On a FINE pointer the bar is 3.125 rem tall over the same inset and the
 * 3 rem tier still kisses its top edge by 2 px (measured at 1440×900). That is
 * left as it shipped on purpose: raising the fine tier moves the strip on every
 * desktop viewport, which is a design change and not this seam's business.
 *
 * Both disclosure states MUST carry the identical string; a test pins that,
 * because the strip visibly jumps when they drift.
 */
export const CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS = 'pointer-events-none fixed bottom-[calc(var(--statusbar-h)+11.5rem)] left-3 right-3 z-30 flex justify-center sm:absolute sm:bottom-12 sm:[@media(pointer:coarse)]:bottom-[4.5rem] sm:left-[calc(var(--toolbar-w)+12px)] sm:right-[calc(var(--editor-right-gutter,0px)+3.25rem)] sm:[@media(pointer:coarse)]:right-[calc(var(--editor-right-gutter,0px)+4rem)]';
