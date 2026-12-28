import type { KeyboardEventHandler, ReactNode } from 'react';
import type { AskPresentation } from './askPresentationTypes';

/**
 * The height at which the Ask chrome compacts. It is NOT the height at which the
 * workspace becomes a sheet, and the two must not be merged:
 * `AGENT_WORKSPACE_SHORT_MAX_HEIGHT` (640) answers "column or sheet?"; this
 * answers "compact or full?". Between them the workspace keeps its column, so
 * the chrome is measured against the layout height minus roughly 109 px of
 * editor chrome rather than against the whole viewport, and the uncompacted
 * 248 px header does not fit until 775. The band grows 1:1 with the viewport.
 *
 * Below 775 the header withdraws its own controls, and by 660 it is worse than a
 * scroll: **Show Editor Panels** — the only escape back to the manual
 * Layers/Properties dock without ending the assignment (CP1 §3 §Manual tools) —
 * is `covered by other chrome`, so a real press at its own centre lands on
 * something else. Check short-window layouts with real input when changing this
 * threshold, since a visible control can still be covered by another dock.
 */
export const ASK_SHORT_CHROME_MAX_HEIGHT = 820;

/**
 * The compaction rules themselves, in one place.
 *
 * Tailwind 3 emits a class only when the whole literal appears in a scanned file,
 * so the media query cannot be interpolated from the number above — these ARE the
 * literals, written once. The frame, the header and the composer all read them
 * from here, so the threshold cannot be raised in one of the three and forgotten
 * in the other two, which is exactly how R94 arrived: three rules keyed to 640 and
 * a shell that had stopped agreeing with them. Every
 * value here must equal `ASK_SHORT_CHROME_MAX_HEIGHT`.
 */
export const ASK_SHORT_CHROME = {
  /** Header: the involvement control, last because CP1 §3 calls it secondary. */
  involvementBasis: '[@media(max-height:820px)]:basis-52',
  /** Header: the shared Context/Activity switcher. */
  switcherBasis: '[@media(max-height:820px)]:basis-44',
  /** Frame: the body gives its readable floor back before anything else does. */
  bodyFloor: '[@media(max-height:820px)]:min-h-8',
  /** Frame: one decision may not become the column. */
  decisionCap: '[@media(max-height:820px)]:max-h-[40%]',
  /** Kept in the accessibility tree, off the visible line. */
  hideLine: '[@media(max-height:820px)]:sr-only',
  hideMeaningLine: '[@media(max-height:820px)]:[&_p]:sr-only',
  padTop: '[@media(max-height:820px)]:pt-2',
  padY: '[@media(max-height:820px)]:py-2',
  stackGap: '[@media(max-height:820px)]:gap-1',
  starterGap: '[@media(max-height:820px)]:gap-1',
  starterMoodThumb: '[@media(max-height:820px)]:h-9',
  starterSummary: '[@media(max-height:820px)]:py-0',
  truncateSource: '[@media(max-height:820px)]:truncate',
} as const;

/**
 * The composer band leaves `sticky` while a disclosure inside it is open. Pinned to the bottom of an overflowing
 * column, a band that has grown upward paints over whatever sits above it in flow — the decision band, whose
 * buttons then pass every visibility check while a press at their centre lands on More Options. In flow, the column
 * scrolls instead, and nothing the person must answer can be covered by an option they opened, whatever option
 * forgets to close it. The submit sits above the disclosure's summary, so opening it never moves the submit down.
 * Read from the DOM (`:has`), not from React state, so it holds from the frame the disclosure opens.
 */
export const ASK_COMPOSER_OPEN_FLOW = '[&:has(details[open])]:static';

export interface AskWorkspaceFrameProps {
  readonly presentation: AskPresentation;
  readonly titleId: string;
  readonly header: ReactNode;
  readonly body: ReactNode;
  readonly decision: ReactNode;
  readonly composer: ReactNode;
  /** The task owns the whole available body height and its persistent action bar. */
  readonly taskWorkspaceActive?: boolean;
  /** The Ask experience can share editor chords when it has no preview or set under review. */
  readonly shareDocumentShortcuts?: boolean;
  /** Redo stays reachable through the global keymap even while an unchanged Ask draft stands open. */
  readonly shareRedoShortcut?: boolean;
  /** Ask's review keys. React bubbles them here from the draft bar too, which is portalled over the photo. */
  readonly onKeyDown?: KeyboardEventHandler<HTMLElement>;
  readonly onKeyUp?: KeyboardEventHandler<HTMLElement>;
}

/**
 * Fixed child positions are deliberate: body/layout changes never reparent the
 * textarea.
 *
 * CP1 §3 — "Header/composer/active decision stay visible, body scrolls
 * independently". One scroll container with a `min-h-64` body pushes the
 * composer and its submit BELOW a short layout viewport entirely (1440 at 200%
 * browser zoom is a 720 × 500 layout viewport; a 320 × 720 phone in landscape
 * chrome is the other end) while `toBeVisible()` keeps passing the whole time,
 * because the frame merely scrolls.
 *
 * The four bands divide the column explicitly instead:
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
 *     pushing the submit out of reach. While a disclosure in it is open (More
 *     Options) it is not sticky: see `ASK_COMPOSER_OPEN_FLOW`.
 *
 * At or below `ASK_SHORT_CHROME_MAX_HEIGHT` the body's readable floor is the wrong
 * constant: at a 500 px layout height a 96 px body floor is the difference between
 * a header that fits and a header that has to scroll its own controls. The body is
 * the band CP1 §3 says scrolls independently, so at that height it gives its floor
 * back first and the header, the one decision and the composer stay put.
 */
export function AskWorkspaceFrame({ presentation, titleId, header, body, decision, composer, taskWorkspaceActive = false, shareDocumentShortcuts = false, shareRedoShortcut = false, onKeyDown, onKeyUp }: AskWorkspaceFrameProps) {
  const hidden = presentation === 'sheet-peek' || presentation === 'editor-panels';
  return <section role="region" aria-labelledby={titleId} hidden={hidden} data-ask-experience="true"
    data-ask-open={hidden ? undefined : 'true'} data-ask-presentation={presentation}
    data-automation-workspace-host="true"
    data-ask-document-shortcuts={presentation === 'column' && !taskWorkspaceActive && shareDocumentShortcuts ? 'true' : undefined}
    data-ask-redo-shortcut={presentation === 'column' && !taskWorkspaceActive && shareRedoShortcut ? 'true' : undefined}
    onKeyDown={onKeyDown} onKeyUp={onKeyUp} className={hidden ? 'hidden' : 'flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-panel'}>
    {/* The title row is exactly 44 px and never scrolls or shrinks (E1-4): More Options is a popover that opens from
        it over the body, so the band must not clip it, and the composer band below never moves. The task header can
        carry an engine status, so it keeps the old floor and scrolls inside its own band. */}
    <div className={taskWorkspaceActive ? 'min-h-11 shrink overflow-y-auto overscroll-contain' : 'relative z-20 h-11 shrink-0'} data-ask-header-band="true">{header}</div>
    {/* A short visual viewport must scroll rather than collapse status and body controls to zero. */}
    <div className={taskWorkspaceActive ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : `flex min-h-24 flex-1 flex-col overflow-y-auto overscroll-contain ${ASK_SHORT_CHROME.bodyFloor}`}>{body}</div>
    {!taskWorkspaceActive ? <><div className={`max-h-[45%] min-h-0 shrink-0 overflow-y-auto overscroll-contain ${ASK_SHORT_CHROME.decisionCap}`} data-ask-decision-band="true">{decision}</div>
      <div className={`sticky bottom-0 z-10 flex min-h-0 shrink-0 flex-col bg-panel ${ASK_COMPOSER_OPEN_FLOW}`} data-ask-composer-band="true">{composer}</div></> : null}
  </section>;
}
