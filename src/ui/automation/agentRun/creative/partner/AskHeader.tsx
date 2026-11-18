import { X } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { PanelsLeftRight } from 'lucide-react';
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
 * lines on secondary chrome without taking the reason with it. Without that id, a
 * locked Involvement select at 812 px (the common phone sheet, deliberately inside
 * this threshold) is a greyed control with no visible reason and no relationship
 * carrying one. The selector is deliberately NOT narrowed to spare the line: this
 * band is measured as over-subscribed.
 *
 * This only applies when the control is a real select — when one mode is qualified
 * its paragraph IS the mode name, and hiding that would hide the state itself.
 */
const COMPACT_INVOLVEMENT_MEANING = ASK_SHORT_CHROME.hideMeaningLine;

export interface AskHeaderProps extends Pick<AskExperienceProps, 'view' | 'selectedArea' | 'onInput' | 'onShowEditorPanels' | 'onRequestPeek' | 'onClose' | 'sourceLabel' | 'canAdmitCurrentPhoto'> {
  readonly titleId: string;
  readonly projectScopeLabel?: string | null;
  readonly engineStatus?: ReactNode;
  /** Before a first request the scope stays available to assistive technology only. */
  readonly simplifiedEmpty?: boolean;
  /** The task owns Ask's body and composer, so parent navigation cannot conceal it. */
  readonly taskWorkspaceActive?: boolean;
  /** In the Project Hub there are no manual editor panels to reveal. */
  readonly hideEditorPanels?: boolean;
}

/**
 * CP1 §3 — "Narrow chrome prioritizes task identity/scope; involvement is secondary,
 * and Context/Activity share an accessible view switcher."
 *
 * UX10 A1: the header now carries identity and escapes only. The switcher and involvement are
 * `AskHeaderOptions`, rendered inside More Options below the box; the compaction rules below still
 * apply to them there, because that disclosure opens inside the composer band of the same column.
 *
 * The bands are one wrapping row, in the priority order CP1 §3 states: identity and
 * scope with the manual-panels escape beside them, then the shared Context/Activity
 * switcher, and involvement last because it is the secondary one. Above the short-viewport threshold
 * every part still claims a full line, so nothing changes on an ordinary desktop,
 * laptop or phone; below it they share lines and the header stops competing with the
 * one decision and the composer for the same pixels. Four stacked full-width bands
 * cost roughly 280 px, which a short shell cannot pay: at a 500 px layout height (a
 * 1440 × 1000 desktop at 200% browser zoom is 720 × 500) the involvement selector and
 * the switcher fall below the header band and are reachable only by scrolling the
 * header itself, which is why Show Editor Panels sits in the identity row.
 *
 * This is CSS only, deliberately: the transition must not reparent anything, because
 * the same subtree change that reflows the header would take the unsent words with it.
 * Every control keeps its 44 × 44 floor; the compaction comes from sharing lines, never
 * from shrinking a target.
 *
 * Two thresholds, deliberately unequal. At or below 640 px the whole workspace presents
 * as a sheet (`AGENT_WORKSPACE_SHORT_MAX_HEIGHT`, `agentWorkspaceUsesSheet`), where the
 * compacted header is measured against the full layout height rather than against what
 * the column has left over; compaction alone does not carry 1440 × 500, where the
 * editor column leaves the band 132 px against this header's compacted 167 px. The
 * rules here key to `ASK_SHORT_CHROME_MAX_HEIGHT` (820) instead, so they also cover the
 * mid-band above 640, where the shell keeps its column and the whole 248 px header does
 * not fit out of what the column has left until 775. The sheet threshold does not move
 * with them: making 1440 × 700 a modal sheet is a far larger product change than the
 * fit problem asks for.
 */
export function AskHeader({ view, selectedArea, onInput, onShowEditorPanels, onRequestPeek, onClose, sourceLabel, canAdmitCurrentPhoto = false, titleId, projectScopeLabel, simplifiedEmpty = false, taskWorkspaceActive = false, hideEditorPanels = false, engineStatus }: AskHeaderProps) {
  const scopeLabel = projectScopeLabel ?? (selectedArea?.getView().target === 'selected-area' ? ASK_COPY.selectedArea : !view.source && !canAdmitCurrentPhoto ? ASK_COPY.noPhoto : view.scope.kind === 'region' ? ASK_COPY.reviewedArea : ASK_COPY.wholePhoto);
  const escapes = <>
    {onRequestPeek ? <button type="button" className={ASK_CONTROL_CLASS} onClick={onRequestPeek}>{ASK_COPY.viewPhoto}</button> : null}
    {hideEditorPanels ? null : <AskEditorPanelsButton onShowEditorPanels={onShowEditorPanels} />}
    {onClose ? <button type="button" className={ASK_CONTROL_CLASS} aria-label={ASK_COPY.close} title={ASK_COPY.close} onClick={onClose}><X size={16} aria-hidden="true" /></button> : null}
  </>;

  if (taskWorkspaceActive) {
    return <header data-ask-header="true" data-ask-header-task="true" className="flex min-h-11 shrink-0 items-center gap-1 border-b border-border bg-panel px-1 py-0">
      {/* The task panel names the work. Ask context remains available to assistive technology without spending a second title band. */}
      <h2 id={titleId} className="sr-only">{ASK_COPY.title}</h2>
      <p className="sr-only">{scopeLabel}</p>
      {sourceLabel ? <p className="sr-only" aria-label={ASK_COPY.source} role="group">{sourceLabel}</p> : null}
      <div className="min-w-0 flex-1">{engineStatus}</div>
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-1">{escapes}</div>
    </header>;
  }

  // The host supplies a photo name only when multiple documents are open, and it shows even before a first
  // request; the scope stays in the accessibility tree until then. Both are one truncated line each.
  const identityText = 'truncate text-[11px] leading-4 text-secondary';
  const identityLine = simplifiedEmpty && !projectScopeLabel ? 'sr-only' : identityText;
  return <header data-ask-header="true" className={`grid grid-cols-[minmax(0,1fr)] shrink-0 gap-2 border-b border-border bg-panel px-3 py-3 ${ASK_SHORT_CHROME.stackGap} ${ASK_SHORT_CHROME.padY}`}>
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      {/* Task identity, scope and the photo this assignment is bound to are one block beside the escapes. */}
      <div className="min-h-[52px] min-w-0 flex-1"><h2 id={titleId} className="text-[13px] font-semibold leading-5 text-primary">{ASK_COPY.title}</h2>
        <p className={identityLine}>{scopeLabel}</p>
        {/* `role="group"` is load-bearing: a roleless <p> is role=generic, where ARIA
            1.2 prohibits naming, so the browser dropped ASK_COPY.source entirely. */}
        {sourceLabel ? <p className={`min-w-0 ${identityText} ${ASK_SHORT_CHROME.truncateSource}`} aria-label={ASK_COPY.source} role="group">{sourceLabel}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {view.scope.kind === 'region' ? <button type="button" className={ASK_CONTROL_CLASS}
          disabled={!view.actions['set-scope'].enabled || view.inputContext === null}
          onClick={() => { if (view.actions['set-scope'].enabled && view.inputContext) onInput({ type: 'set-scope', scope: { kind: 'whole-photo' }, context: view.inputContext }); }}>{ASK_COPY.useWholePhoto}</button> : null}
        {escapes}
      </div>
    </div>
    {/* UX10 A1: the switcher and involvement live in Ask's one More Options disclosure below the box
        (`AskExperience`) before and after a request, so the header is identity and escapes only. */}
  </header>;
}

/**
 * The manual-panels escape as an icon with the same accessible name. It sits in the identity row in every state, so
 * it is never behind a disclosure and never wraps below the band a short viewport can show.
 */
function AskEditorPanelsButton({ onShowEditorPanels }: Pick<AskExperienceProps, 'onShowEditorPanels'>) {
  const shared = useAgentWorkspaceStore(state => state.sharedRowAvailable);
  const shown = useAgentWorkspaceStore(state => state.askDockExpanded);
  const label = shared ? shown ? ASK_COPY.hidePanels : ASK_COPY.showPanels : ASK_COPY.showEditorPanels;
  return <button type="button" data-ask-editor-panels="true" className={ASK_CONTROL_CLASS} aria-label={label} aria-pressed={shared ? shown : undefined}
    title={label} onClick={onShowEditorPanels}><PanelsLeftRight aria-hidden="true" className="h-4 w-4" /></button>;
}

export interface AskHeaderOptionsProps extends Pick<AskExperienceProps, 'view' | 'activeBody' | 'onBodyChange' | 'onInput'> {
  readonly bodyId: string;
  readonly conversationButtonRef?: Ref<HTMLButtonElement>;
}

/** The shared view switcher and involvement, inside Ask's More Options before and after a first request (UX10 A1). */
export function AskHeaderOptions({ view, activeBody, onBodyChange, onInput, bodyId, conversationButtonRef }: AskHeaderOptionsProps) {
  const labels: Readonly<Record<AskBody, string>> = { conversation: ASK_COPY.conversation, context: ASK_COPY.context, activity: ASK_COPY.activity };
  // The same closed-set rule `AskInvolvementControl` applies to decide select versus label.
  const involvementIsSelect = new Set(view.involvement.qualified).size > 1;
  return <div data-ask-header-secondary="true" className={`flex flex-wrap items-start gap-2 ${ASK_SHORT_CHROME.stackGap}`}>
    {/* The switcher comes first: involvement is the secondary one. */}
    <nav className={`flex min-w-0 flex-1 basis-full flex-wrap gap-1 ${ASK_SHORT_CHROME.switcherBasis}`} aria-label={ASK_COPY.bodyNavigation}>
      {(Object.keys(labels) as AskBody[]).map(body => <button type="button" key={body}
        ref={body === 'conversation' ? conversationButtonRef : undefined} className={`${ASK_CONTROL_CLASS} flex-1 aria-[current=page]:bg-active`}
        aria-current={body === activeBody ? 'page' : undefined} aria-controls={`${bodyId}-${body}`}
        onClick={() => onBodyChange(body)}>{labels[body]}</button>)}
    </nav>
    <div className={`min-w-0 flex-1 basis-full ${ASK_SHORT_CHROME.involvementBasis} ${involvementIsSelect ? COMPACT_INVOLVEMENT_MEANING : ''}`}>
      <AskInvolvementControl involvement={view.involvement} availability={view.actions['set-involvement']}
        onChange={(involvement) => { onInput({ type: 'set-involvement', involvement }); }} />
    </div>
  </div>;
}
