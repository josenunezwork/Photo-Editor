import type { ReactNode } from 'react';
import type { AskPresentation } from './askPresentationTypes';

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
 * Below the short-viewport threshold the body's readable floor is the wrong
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
    <div className="flex min-h-24 flex-1 flex-col overflow-y-auto overscroll-contain [@media(max-height:640px)]:min-h-8">{body}</div>
    <div className="max-h-[45%] min-h-0 shrink-0 overflow-y-auto overscroll-contain [@media(max-height:640px)]:max-h-[40%]" data-ask-decision-band="true">{decision}</div>
    <div className="sticky bottom-0 z-10 shrink-0 bg-panel" data-ask-composer-band="true">{composer}</div>
  </section>;
}
