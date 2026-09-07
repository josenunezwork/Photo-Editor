import type { ReactNode } from 'react';
import type { AskPresentation } from './askPresentationTypes';

/**
 * R94 (2026-09-07) — the height at which the Ask chrome compacts. It is NOT the
 * height at which the workspace becomes a sheet, and the two must not be merged.
 *
 * `AGENT_WORKSPACE_SHORT_MAX_HEIGHT` (640) answers "column or sheet?"; this
 * answers "compact or full?". Between them the workspace keeps its column, so
 * the chrome is measured against the layout height minus roughly 109 px of
 * editor chrome rather than against the whole viewport — and the uncompacted
 * header is 248 px tall. Measured in Chromium at 1440 px wide with one Keep card
 * on screen, 2026-09-07 (`tests/e2e/cp-ui.editor-canary.spec.ts`, header band
 * client/scroll):
 *
 *     660 -> 133/248   700 -> 173/248   720 -> 193/248   740 -> 213/248
 *     760 -> 233/248   780 -> 248/248   800 -> 248/248   820 -> 248/248
 *
 * The band grows 1:1 with the viewport, so the uncompacted header first fits at
 * 775 = 109 editor chrome + 248 header + 221 composer + 96 body floor + 101 Keep
 * card. Below that the header withdraws its own controls, and at 660 it is worse
 * than a scroll: **Show Editor Panels** — the only escape back to the manual
 * Layers/Properties dock without ending the assignment (CP1 §3 §Manual tools) —
 * measured `covered by other chrome`, i.e. a real press at its own centre landed
 * on something else.
 *
 * 800 rather than that 775 cliff, for the reason `AGENT_WORKSPACE_SHORT_MAX_HEIGHT`
 * is not its own cliff either: 775 is the cliff for today's 101 px Keep card, and
 * the tallest decision this experience has measured is the 133 px partial-result
 * card — R72's figure, taken on the phone rows, not re-measured here — whose cliff
 * is 807 by the same arithmetic. 800 carries most of that margin and still leaves the common
 * 812 px phone sheet uncompacted — compaction there would spend the composer label
 * and the shortcut hint on a sheet with 114 px of room for them. The residue is a
 * 801–806 window where a partial-result card can cost the header a few pixels of
 * band; every control stays reachable there, which is the failure this threshold
 * is actually about.
 */
export const ASK_SHORT_CHROME_MAX_HEIGHT = 800;

/**
 * The compaction rules themselves, in one place.
 *
 * Tailwind 3 emits a class only when the whole literal appears in a scanned file,
 * so the media query cannot be interpolated from the number above — these ARE the
 * literals, written once. The frame, the header and the composer all read them
 * from here, so the threshold cannot be raised in one of the three and forgotten
 * in the other two, which is exactly how R94 arrived: three rules keyed to 640 and
 * a shell that had stopped agreeing with them. `AskWorkspaceFrame.test.tsx` pins
 * every value to `ASK_SHORT_CHROME_MAX_HEIGHT`.
 */
export const ASK_SHORT_CHROME = {
  /** Header: the wrapping basis the manual-panels escape claims. */
  escapeBasis: '[@media(max-height:800px)]:basis-40',
  /** Header: the involvement control, last because CP1 §3 calls it secondary. */
  involvementBasis: '[@media(max-height:800px)]:basis-52',
  /** Header: the shared Context/Activity switcher. */
  switcherBasis: '[@media(max-height:800px)]:basis-44',
  /** Frame: the body gives its readable floor back before anything else does. */
  bodyFloor: '[@media(max-height:800px)]:min-h-8',
  /** Frame: one decision may not become the column. */
  decisionCap: '[@media(max-height:800px)]:max-h-[40%]',
  /** Composer: the textarea keeps a usable field, just a shorter one. */
  inputFloor: '[@media(max-height:800px)]:min-h-14',
  inputPadding: '[@media(max-height:800px)]:p-2',
  /** Kept in the accessibility tree, off the visible line. */
  hideLine: '[@media(max-height:800px)]:sr-only',
  hideMeaningLine: '[@media(max-height:800px)]:[&_p]:sr-only',
  padTop: '[@media(max-height:800px)]:pt-2',
  padY: '[@media(max-height:800px)]:py-2',
  stackGap: '[@media(max-height:800px)]:gap-1',
  truncateSource: '[@media(max-height:800px)]:truncate',
} as const;

export interface AskWorkspaceFrameProps {
  readonly presentation: AskPresentation;
  readonly titleId: string;
  readonly header: ReactNode;
  readonly body: ReactNode;
  readonly decision: ReactNode;
  readonly composer: ReactNode;
}

/**
 * Fixed child positions are deliberate: body/layout changes never reparent the
 * textarea.
 *
 * CP1 §3 — "Header/composer/active decision stay visible, body scrolls
 * independently". The frame used to be one scroll container with a `min-h-64`
 * body, so a short layout viewport (1440 at 200% browser zoom is a 720 × 500
 * layout viewport; a 320 × 720 phone in landscape chrome is the other end)
 * pushed the composer and its submit BELOW the viewport entirely — measured on
 * 2026-09-06, composer top 679 in a 500 px viewport, `toBeVisible()` passing
 * the whole time because the frame merely scrolled.
 *
 * The four bands now divide the column explicitly:
 *
 *   - header   — `shrink`, and the only band allowed to give room back. It
 *     scrolls inside its own band, so its identity row stays put.
 *   - body     — `flex-1` on a `0%` basis with a 96 px floor: it takes every
 *     spare pixel when there are any and never starves below a readable band.
 *   - decision — `shrink-0`: the one current decision is never the thing that
 *     gets pushed off. Capped at 45% so a long recovery card cannot become the
 *     column either.
 *   - composer — `shrink-0` and `sticky bottom-0`. The shrink order above
 *     already keeps it on screen; the sticky is the belt to that braces, so an
 *     unforeseen intrinsic minimum can push content past the frame without ever
 *     pushing the submit out of reach.
 *
 * At or below `ASK_SHORT_CHROME_MAX_HEIGHT` the body's readable floor is the wrong
 * constant: at a 500 px layout height a 96 px body floor is the difference between
 * a header that fits and a header that has to scroll its own controls. The body is
 * the band CP1 §3 says scrolls independently, so at that height it gives its floor
 * back first and the header, the one decision and the composer stay put.
 */
export function AskWorkspaceFrame({ presentation, titleId, header, body, decision, composer }: AskWorkspaceFrameProps) {
  const hidden = presentation === 'sheet-peek' || presentation === 'editor-panels';
  return <section role="region" aria-labelledby={titleId} hidden={hidden} data-ask-experience="true" data-ask-presentation={presentation}
    data-automation-workspace-host="true" className={hidden ? 'hidden' : 'flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-panel'}>
    <div className="min-h-0 shrink overflow-y-auto overscroll-contain" data-ask-header-band="true">{header}</div>
    {/* A short visual viewport must scroll rather than collapse status and body controls to zero. */}
    <div className={`flex min-h-24 flex-1 flex-col overflow-y-auto overscroll-contain ${ASK_SHORT_CHROME.bodyFloor}`}>{body}</div>
    <div className={`max-h-[45%] min-h-0 shrink-0 overflow-y-auto overscroll-contain ${ASK_SHORT_CHROME.decisionCap}`} data-ask-decision-band="true">{decision}</div>
    <div className="sticky bottom-0 z-10 shrink-0 bg-panel" data-ask-composer-band="true">{composer}</div>
  </section>;
}
