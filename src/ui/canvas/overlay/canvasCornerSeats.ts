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
 * 3.25rem on top of that reserves the bell's and the Jobs launcher's column —
 * without it the bell is painted on the bar's "Hide" at 1024. It is the coarse
 * column on BOTH pointers: the launcher is 44 px wide on a fine
 * pointer too, and a fine-only 3.25 rem tier ran the strip 4 px under it at
 * 1024×768 with the dock open (strip x 64–680, Jobs x 676–720). The strip also
 * stays one control row high (no rationale line), so its top sits below the
 * launcher's seat and clears it even when a count badge widens the launcher.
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
 * UX10 F1 — Ask's manual card (the "needs your answer / Open Ask" card shown
 * with the editor panels) takes this strip's place rather than sharing the
 * corner with it: AppShell hides the strip's portal while the card is up, and
 * the strip returns here, unmoved, when the card goes. The card lifts seats 1–3
 * by the peek inset whenever it reaches under the view bar; on the phone tier
 * seat 4 lifts by the same inset (the sheet's peek strip spans the width there),
 * so the lifted Jobs launcher never rises into this strip.
 */
export const CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS = 'pointer-events-none fixed bottom-[calc(var(--statusbar-h)+11.5rem+var(--agent-canvas-reply-peek-inset,0px))] left-3 right-3 z-30 flex min-h-11 items-end justify-center sm:absolute sm:bottom-14 sm:[@media(pointer:coarse)]:bottom-[4.5rem] sm:left-[calc(var(--toolbar-w)+12px)] sm:right-[calc(var(--editor-right-gutter,0px)+4rem)]';

/**
 * The strip's own height, at most: one row of chips (`p-1.5`, a `py-1.5`
 * chip, two borders) measured 43 px (2.69 rem) at 1440×900 and 1280×720, and
 * the collapsed disclosure takes the 44 px (2.75 rem) floor on a coarse
 * pointer. Anything seated above the strip clears this plus air.
 */
export const CONTEXTUAL_ACTION_BAR_ROW_REM = 2.75;

/**
 * MAGIC2 I3 — the instant-effect pill (`InstantEffectPill`), the seat directly
 * ABOVE seat 4. It shares the strip's portal (so it is hidden with it while
 * Ask's manual card is up) and the strip's horizontal span, which already
 * leaves the bell's and the Jobs launcher's column free, and centres in it.
 * Vertically each tier is the strip's tier plus {@link CONTEXTUAL_ACTION_BAR_ROW_REM}
 * plus at least 0.25 rem of air: 3.5 → 6.75 rem fine, 4.5 → 7.75 rem coarse,
 * 11.5 → 14.75 rem on the phone tier. Measured at 1440×900: pill 732–765,
 * strip 774–817, Jobs launcher x 1092 (pill right edge 717).
 */
export const INSTANT_EFFECT_PILL_SEAT_CLASS = 'pointer-events-none fixed bottom-[calc(var(--statusbar-h)+14.75rem+var(--agent-canvas-reply-peek-inset,0px))] left-3 right-3 z-30 flex justify-center sm:absolute sm:bottom-[6.75rem] sm:[@media(pointer:coarse)]:bottom-[7.75rem] sm:left-[calc(var(--toolbar-w)+12px)] sm:right-[calc(var(--editor-right-gutter,0px)+4rem)]';

/**
 * The view bar's own element, as `CanvasViewBar` marks it. Ask's manual card
 * measures it to decide whether it stands under seat 1 and so owes the peek
 * inset (`AgentWorkspaceShell`); the census finds the bar by the same marker.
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
