import type { Ref } from 'react';
import type { AskBody, AskExperienceProps } from './askPresentationTypes';
import { AskInvolvementControl } from './AskInvolvementControl';
import { ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import { ASK_CONTROL_CLASS, ASK_COPY } from './askCopy';

/**
 * The involvement control renders its own prose, and that is the single biggest band
 * in the header. At or below `ASK_SHORT_CHROME_MAX_HEIGHT` the rule takes EVERY `<p>`
 * in that subtree `sr-only` — it is a descendant selector, so it applies to the
 * meaning line and to the refusal line that appears beneath a disabled select. Both
 * stay in the accessibility tree and both are named: `${id}-meaning` and
 * `${id}-refusal` are the select's `aria-describedby` targets, the second added
 * exactly when the control is disabled. So the compaction stops spending visible
 * lines on secondary chrome without taking the reason with it.
 *
 * F6-4 (2026-09-14) — before that, the refusal line carried no id and was referenced
 * by nothing, so at 812 px (the common phone sheet, deliberately inside this
 * threshold) a locked Involvement select showed a greyed control with no visible
 * reason and no relationship carrying one. The selector is deliberately NOT narrowed
 * to spare the line: this band is measured as over-subscribed.
 *
 * This only applies when the control is a real select — when one mode is qualified
 * its paragraph IS the mode name, and hiding that would hide the state itself.
 */
const COMPACT_INVOLVEMENT_MEANING = ASK_SHORT_CHROME.hideMeaningLine;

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
 * involvement selector scrolls out of reach. At or below 640 px the whole workspace
 * now presents as a sheet (`AGENT_WORKSPACE_SHORT_MAX_HEIGHT`,
 * `agentWorkspaceUsesSheet`), so there the compacted header is measured against the
 * full layout height rather than against what the column has left over.
 *
 * R94 (2026-09-07) — that sheet threshold is NOT this compaction threshold, and R72
 * left them equal by accident of history rather than by measurement. Just above 640
 * the shell keeps the column and none of the compaction applied, so the band was asked
 * to hold the whole 248 px header out of what the column had left and could not until
 * 775: at 1440 × 660 the band measured 133/248 and Show Editor Panels was `covered by
 * other chrome`. The rules here now key to `ASK_SHORT_CHROME_MAX_HEIGHT` (820 after
 * CP18's public Ask entry-row measurement), which
 * carries the compaction across that mid-band; the sheet threshold deliberately did not
 * move, because making 1440 × 700 a modal sheet is a far larger product change than
 * this defect asks for.
 */
export function AskHeader({ view, activeBody, onBodyChange, onInput, onShowEditorPanels, onRequestPeek, onClose, sourceLabel, canAdmitCurrentPhoto = false, titleId, bodyId, conversationButtonRef }: AskHeaderProps) {
  const labels: Readonly<Record<AskBody, string>> = { conversation: ASK_COPY.conversation, context: ASK_COPY.context, activity: ASK_COPY.activity };
  // The same closed-set rule `AskInvolvementControl` applies to decide select versus label.
  const involvementIsSelect = new Set(view.involvement.qualified).size > 1;
  return <header data-ask-header="true" className={`grid shrink-0 gap-2 border-b border-border bg-panel px-3 py-3 ${ASK_SHORT_CHROME.stackGap} ${ASK_SHORT_CHROME.padY}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      {/* Task identity, scope and the photo this assignment is bound to are one block:
          three short lines beside the close control, not three competing bands. */}
      <div className="min-w-0"><h2 id={titleId} className="text-[13px] font-semibold text-primary">{ASK_COPY.title}</h2>
        <p className="text-[11px] text-secondary">{!view.source && !canAdmitCurrentPhoto ? ASK_COPY.noPhoto : view.scope.kind === 'region' ? ASK_COPY.reviewedArea : ASK_COPY.wholePhoto}</p>
        {/* `role="group"` is load-bearing: a roleless <p> is role=generic, where ARIA
            1.2 prohibits naming, so the browser dropped ASK_COPY.source entirely. */}
        {sourceLabel ? <p className={`break-words text-[11px] text-secondary ${ASK_SHORT_CHROME.truncateSource}`} aria-label={ASK_COPY.source} role="group">{sourceLabel}</p> : null}
      </div>
      {view.scope.kind === 'region' ? <button type="button" className={ASK_CONTROL_CLASS}
        disabled={!view.actions['set-scope'].enabled || view.inputContext === null}
        onClick={() => { if (view.actions['set-scope'].enabled && view.inputContext) onInput({ type: 'set-scope', scope: { kind: 'whole-photo' }, context: view.inputContext }); }}>{ASK_COPY.useWholePhoto}</button> : null}
      {onClose ? <button type="button" className={ASK_CONTROL_CLASS} onClick={onClose}>{ASK_COPY.close}</button> : null}
    </div>
    <div data-ask-header-secondary="true" className={`flex flex-wrap items-start gap-2 ${ASK_SHORT_CHROME.stackGap}`}>
      {/* Switcher and manual-panels escape come first: involvement is the secondary one. */}
      <nav className={`flex min-w-0 flex-1 basis-full flex-wrap gap-1 ${ASK_SHORT_CHROME.switcherBasis}`} aria-label={ASK_COPY.bodyNavigation}>
        {(Object.keys(labels) as AskBody[]).map(body => <button type="button" key={body}
          ref={body === 'conversation' ? conversationButtonRef : undefined} className={`${ASK_CONTROL_CLASS} flex-1 aria-[current=page]:bg-active`}
          aria-current={body === activeBody ? 'page' : undefined} aria-controls={`${bodyId}-${body}`}
          onClick={() => onBodyChange(body)}>{labels[body]}</button>)}
      </nav>
      <div className={`flex min-w-0 flex-1 basis-full flex-wrap gap-2 ${ASK_SHORT_CHROME.escapeBasis}`}>
        <button type="button" className={`${ASK_CONTROL_CLASS} flex-1`} onClick={onShowEditorPanels}>{ASK_COPY.showEditorPanels}</button>
        {onRequestPeek ? <button type="button" className={ASK_CONTROL_CLASS} onClick={onRequestPeek}>{ASK_COPY.viewPhoto}</button> : null}
      </div>
      <div className={`min-w-0 flex-1 basis-full ${ASK_SHORT_CHROME.involvementBasis} ${involvementIsSelect ? COMPACT_INVOLVEMENT_MEANING : ''}`}>
        <AskInvolvementControl involvement={view.involvement} availability={view.actions['set-involvement']}
          onChange={(involvement) => { onInput({ type: 'set-involvement', involvement }); }} />
      </div>
    </div>
  </header>;
}
