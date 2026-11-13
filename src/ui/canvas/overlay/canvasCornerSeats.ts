/**
 * The canvas's bottom-right corner, as arithmetic instead of prose.
 *
 * Corner ownership (keep new widgets a deliberate choice). The bottom-right is
 * a FOUR-seat stack, and every seat is the one below it plus a control and its
 * air — so a widget added without a seat lands on another one. Declaring a
 * seat's value anywhere but here is what `canvasCornerSeats.test.ts` refuses:
 * four values that relate to each other only in prose collide at some
 * viewport, and that test's own doc records the two occasions they did. The
 * coarse tiers exist because the bar's and the bell's controls take the 44 px
 * floor on a touch pointer, which makes every seat above them taller too.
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
 *   takes `bottom-14` on a fine pointer and the bell's own coarse tier on a
 *   coarse one. Neither tier may be a single `bottom-12`: 3 rem sits INSIDE the
 *   3.375 rem coarse bar (the census counted that overlap on six surfaces at
 *   1024×768 coarse) and 2 px inside the 2.375 rem fine one.
 *
 * The bottom-LEFT corner is a separate stack, and its one positioned member is
 * described here too — `SELECTION_HUD_BOTTOM_INSET_CLASS`, below seat 4. It is
 * not a seat in the right-hand stack (nothing sits on top of it), but it clears
 * the SAME view bar, which is why its arithmetic belongs beside the bar's
 * height rather than beside the HUD's markup.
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
 * The right inset rides AppShell's published `--editor-right-gutter`, which
 * mirrors the stage's grid template branch for branch. A private
 * `panelWidth + 16` computed in MenuBar knows about the panel dock and nothing
 * else, so it runs the strip underneath the Ask column whenever Ask is in
 * column presentation; `gutter + 0.75rem` is the same arithmetic for the dock
 * (the gutter is `panelWidth + 4`) and right for every other branch. The extra
 * 2.5rem on top of that reserves the notification bell's own column — without
 * it the bell is painted on the bar's "Hide" at 1024.
 *
 * The phone tier is the fourth seat of the canvas's bottom-right stack: the
 * view bar at 0.75rem, the bell at 4.5rem, the Jobs launcher at 8.25rem, this
 * at 11.5rem — each the one below it plus a 44 px control and its air.
 *
 * The `sm:` pair is the wide-viewport tier, where the strip leaves the stack
 * and sits beside the bell instead. Neither tier may be `sm:bottom-12`: on a
 * coarse pointer 3 rem is INSIDE the view bar (3.375 rem tall there, over a
 * 0.75 rem inset), which the census counted as a `bar×viewBar` overlap on six
 * surfaces at 1024×768, so the coarse tier takes the bell's own 4.5 rem, clear
 * of the bar's top.
 *
 * On a FINE pointer the bar's top is 0.75 + 2.375 = 3.125 rem over the same
 * edge, so a 3 rem tier puts the strip's bottom 2 px INSIDE it (measured
 * 1440×900, strip bottom 825, bar top 823, both boxes bottoming out at the same
 * 873). Those 2 px are the difference between a 3 rem tier and a 3.125 rem bar
 * top and nothing else — the portal `#contextual-action-bar-portal` is
 * `absolute inset-0` over the same stage the bar measures from, so the two
 * containers' bottom edges coincide and the two insets are directly
 * comparable. The fine tier is `bottom-14` (3.5 rem): the smallest quarter-rem
 * step that clears the fine bar by 6 px, which is the same 0.375 rem of air the
 * bell takes above the bar in both tiers.
 *
 * Both disclosure states MUST carry the identical string; a test pins that,
 * because the strip visibly jumps when they drift.
 *
 * UX10 F1 — Ask's manual strip (the "needs your answer / Open Ask" card shown
 * with the editor panels) is `fixed` at the toolbar edge over this corner. On
 * the phone tier it spans the width and publishes the peek inset, so seat 4
 * lifts by that inset like seats 1–3 beneath it. At `sm` and wider it is
 * `ASK_MANUAL_STRIP_WIDTH` wide and publishes no inset, so the strip's left
 * edge starts after it instead: AppShell publishes
 * `--agent-manual-strip-clearance` as that width while the card is up and
 * `0px` otherwise, which leaves the strip exactly where it was.
 */
export const CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS = 'pointer-events-none fixed bottom-[calc(var(--statusbar-h)+11.5rem+var(--agent-canvas-reply-peek-inset,0px))] left-3 right-3 z-30 flex justify-center sm:absolute sm:bottom-14 sm:[@media(pointer:coarse)]:bottom-[4.5rem] sm:left-[calc(var(--toolbar-w)+var(--agent-manual-strip-clearance,0px)+12px)] sm:right-[calc(var(--editor-right-gutter,0px)+3.25rem)] sm:[@media(pointer:coarse)]:right-[calc(var(--editor-right-gutter,0px)+4rem)]';

/** The custom property AppShell publishes on `.app-chrome` for the strip's `sm:` left edge. */
export const ASK_MANUAL_STRIP_CLEARANCE_VARIABLE = '--agent-manual-strip-clearance';

/**
 * The width of Ask's manual strip, mirrored from its own class in
 * `AgentWorkspaceShell` (`w-[min(420px,calc(100vw-var(--toolbar-w)))]`); the
 * seats test reads that file so the two cannot drift.
 */
export const ASK_MANUAL_STRIP_WIDTH = 'min(420px, calc(100vw - var(--toolbar-w)))';

/** What AppShell publishes: the card's width while it stands on the corner, `0px` otherwise. */
export function askManualStripClearance(cardPresent: boolean): string {
  return cardPresent ? ASK_MANUAL_STRIP_WIDTH : '0px';
}

/**
 * The bottom-LEFT corner's one positioned member: the Pro selection HUD
 * (`CanvasView`), which renders in the SAME containing block as the view bar
 * (`#canvas-workspace`) and so clears the same two bar heights.
 *
 * Same arithmetic as seat 2, and for the same reason: 0.75 rem of inset, the
 * bar's height in this pointer tier, and 0.375 rem of air. Fine is
 * 0.75 + 2.375 + 0.375 = 3.5 rem, which is what the HUD already had as an
 * inline `style`; coarse is 0.75 + 3.375 + 0.375 = 4.5 rem. With the fine tier
 * only, the HUD's bottom sits 10 px inside the coarse bar at 1024×768 (measured:
 * HUD bottom 685, bar top 675). An inline style cannot carry a media query, so
 * the seat is a class pair like seat 2's.
 */
export const SELECTION_HUD_BOTTOM_INSET_CLASS = 'bottom-[calc(3.5rem+var(--agent-canvas-reply-peek-inset,0px))] [@media(pointer:coarse)]:bottom-[calc(4.5rem+var(--agent-canvas-reply-peek-inset,0px))]';

/**
 * A wrapped Pro selection HUD stays left of the Jobs launcher's stage-right
 * seat, including its count badge. The reserved width includes both edge gaps;
 * the HUD keeps its natural width on a wide canvas.
 */
export const SELECTION_HUD_JOBS_CLEARANCE_CLASS = 'max-w-[calc(100%-9.25rem)]';
