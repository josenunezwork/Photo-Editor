import type { Ref } from 'react';
import type { AskBody, AskExperienceProps } from './askPresentationTypes';
import { AskInvolvementControl } from './AskInvolvementControl';
import { ASK_CONTROL_CLASS, ASK_COPY } from './askCopy';

/**
 * The involvement control renders its own meaning line, and that line is the single
 * biggest band in the header. Below the short-viewport threshold it becomes `sr-only`:
 * it stays in the accessibility tree and stays the select's `aria-describedby` target,
 * it just stops spending two visible lines on secondary chrome. This only applies when
 * the control is a real select — when one mode is qualified its paragraph IS the mode
 * name, and hiding that would hide the state itself.
 */
const COMPACT_INVOLVEMENT_MEANING = '[@media(max-height:640px)]:[&_p]:sr-only';

export interface AskHeaderProps extends Pick<AskExperienceProps, 'view' | 'activeBody' | 'onBodyChange' | 'onInput' | 'onShowEditorPanels' | 'onRequestPeek' | 'onClose' | 'sourceLabel' | 'canAdmitCurrentPhoto'> {
  readonly titleId: string;
  readonly bodyId: string;
  readonly conversationButtonRef?: Ref<HTMLButtonElement>;
}

/**
 * CP1 §3 — "Narrow chrome prioritizes task identity/scope; involvement is secondary,
 * and Context/Activity share an accessible view switcher."
 *
 * The header used to be four stacked full-width bands: identity, involvement, the
 * view switcher, and Show Editor Panels. At roughly 280 px that is affordable on a
 * tall shell and ruinous on a short one — measured on 2026-09-07, at a 500 px layout
 * height (a 1440 × 1000 desktop at 200% browser zoom is 720 × 500) the involvement
 * selector, the switcher and Show Editor Panels all fell below the header band and
 * could only be reached by scrolling the header itself.
 *
 * The bands are now one wrapping row, in the priority order CP1 §3 states: identity
 * and scope, then the shared Context/Activity switcher and the manual-panels escape,
 * and involvement last because it is the secondary one. Above the short-viewport
 * threshold every part still claims a full line, so nothing changes on an ordinary
 * desktop, laptop or phone; below it they share lines and the header stops competing
 * with the one decision and the composer for the same pixels.
 *
 * This is CSS only, deliberately: the transition must not reparent anything, because
 * the same subtree change that reflows the header would take the unsent words with it.
 * Every control keeps its 44 × 44 floor; the compaction comes from sharing lines, never
 * from shrinking a target.
 *
 * R72 (2026-09-07) — compaction alone was not enough at 1440 × 500, where the editor
 * column leaves the band 132 px against this header's compacted 167 px and the
 * involvement selector scrolls out of reach. The 640 px below is now also the height
 * at which the whole workspace presents as a sheet
 * (`AGENT_WORKSPACE_SHORT_MAX_HEIGHT`, `agentWorkspaceUsesSheet`), so the compacted
 * header is measured against the full layout height rather than what the column has
 * left over. Keep the two numbers equal: a header that compacted at a height the shell
 * still laid out as a column would be back to giving its own controls away.
 */
export function AskHeader({ view, activeBody, onBodyChange, onInput, onShowEditorPanels, onRequestPeek, onClose, sourceLabel, canAdmitCurrentPhoto = false, titleId, bodyId, conversationButtonRef }: AskHeaderProps) {
  const labels: Readonly<Record<AskBody, string>> = { conversation: ASK_COPY.conversation, context: ASK_COPY.context, activity: ASK_COPY.activity };
  // The same closed-set rule `AskInvolvementControl` applies to decide select versus label.
  const involvementIsSelect = new Set(view.involvement.qualified).size > 1;
  return <header data-ask-header="true" className="grid shrink-0 gap-2 border-b border-border bg-panel px-3 py-3 [@media(max-height:640px)]:gap-1 [@media(max-height:640px)]:py-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      {/* Task identity, scope and the photo this assignment is bound to are one block:
          three short lines beside the close control, not three competing bands. */}
      <div className="min-w-0"><h2 id={titleId} className="text-[13px] font-semibold text-primary">{ASK_COPY.title}</h2>
        <p className="text-[11px] text-secondary">{!view.source && !canAdmitCurrentPhoto ? ASK_COPY.noPhoto : view.scope.kind === 'region' ? ASK_COPY.reviewedArea : ASK_COPY.wholePhoto}</p>
        {sourceLabel ? <p className="break-words text-[11px] text-secondary [@media(max-height:640px)]:truncate" aria-label={ASK_COPY.source}>{sourceLabel}</p> : null}
      </div>
      {view.scope.kind === 'region' ? <button type="button" className={ASK_CONTROL_CLASS}
        disabled={!view.actions['set-scope'].enabled || view.inputContext === null}
        onClick={() => { if (view.actions['set-scope'].enabled && view.inputContext) onInput({ type: 'set-scope', scope: { kind: 'whole-photo' }, context: view.inputContext }); }}>{ASK_COPY.useWholePhoto}</button> : null}
      {onClose ? <button type="button" className={ASK_CONTROL_CLASS} onClick={onClose}>{ASK_COPY.close}</button> : null}
    </div>
    <div data-ask-header-secondary="true" className="flex flex-wrap items-start gap-2 [@media(max-height:640px)]:gap-1">
      {/* Switcher and manual-panels escape come first: involvement is the secondary one. */}
      <nav className="flex min-w-0 flex-1 basis-full flex-wrap gap-1 [@media(max-height:640px)]:basis-44" aria-label={ASK_COPY.bodyNavigation}>
        {(Object.keys(labels) as AskBody[]).map(body => <button type="button" key={body}
          ref={body === 'conversation' ? conversationButtonRef : undefined} className={`${ASK_CONTROL_CLASS} flex-1 aria-[current=page]:bg-active`}
          aria-current={body === activeBody ? 'page' : undefined} aria-controls={`${bodyId}-${body}`}
          onClick={() => onBodyChange(body)}>{labels[body]}</button>)}
      </nav>
      <div className="flex min-w-0 flex-1 basis-full flex-wrap gap-2 [@media(max-height:640px)]:basis-40">
        <button type="button" className={`${ASK_CONTROL_CLASS} flex-1`} onClick={onShowEditorPanels}>{ASK_COPY.showEditorPanels}</button>
        {onRequestPeek ? <button type="button" className={ASK_CONTROL_CLASS} onClick={onRequestPeek}>{ASK_COPY.viewPhoto}</button> : null}
      </div>
      <div className={`min-w-0 flex-1 basis-full [@media(max-height:640px)]:basis-52 ${involvementIsSelect ? COMPACT_INVOLVEMENT_MEANING : ''}`}>
        <AskInvolvementControl involvement={view.involvement} availability={view.actions['set-involvement']}
          onChange={(involvement) => { onInput({ type: 'set-involvement', involvement }); }} />
      </div>
    </div>
  </header>;
}
