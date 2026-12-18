import { PanelsLeftRight, X } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { shortenName } from '@/lib/shell/copyFormat';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import type { AskBody, AskExperienceProps } from './askPresentationTypes';
import { AskInvolvementControl } from './AskInvolvementControl';
import { ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import { ASK_CONTROL_CLASS, ASK_COPY } from './askCopy';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { useActiveAskArea } from './area/askAreaState';
import { AskTip } from './AskTip';
import { ASK_SET_HEADER_COPY } from './askSetCopy';
import { AskPresenceMark } from './AskPresenceMark';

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

/**
 * E1-4: a header icon is a ghost 28 px button (ADR 0112 density); the 44 px target stays for coarse pointers. Pressed
 * is the tinted fill, never a slab. The More Options summary uses the same class.
 */
export const ASK_HEADER_ICON_CLASS = 'focus-ring inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[8px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-pressed:bg-accent-surface aria-pressed:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';
const ASK_HEADER_TEXT_CLASS = 'focus-ring inline-flex h-7 shrink-0 items-center rounded-[8px] px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:h-11';

export interface AskHeaderProps extends Pick<AskExperienceProps, 'view' | 'selectedArea' | 'onInput' | 'onShowEditorPanels' | 'onRequestPeek' | 'onClose' | 'sourceLabel' | 'canAdmitCurrentPhoto'> {
  readonly titleId: string;
  readonly projectScopeLabel?: string | null;
  readonly engineStatus?: ReactNode;
  /** Kept for callers; the name line is present before and after a first request (E1-4). */
  readonly simplifiedEmpty?: boolean;
  /** The task owns Ask's body and composer, so parent navigation cannot conceal it. */
  readonly taskWorkspaceActive?: boolean;
  /** In the Project Hub there are no manual editor panels to reveal. */
  readonly hideEditorPanels?: boolean;
  /** Ask's More Options disclosure: it sits between the panels toggle and Close and opens a popover under its button. */
  readonly options?: ReactNode;
  /** The engine chip, first in the right-hand icon group; the caller omits it in the task workspace. */
  readonly engineChip?: ReactNode;
}

/**
 * CP1 §3 — "Narrow chrome prioritizes task identity/scope; involvement is secondary,
 * and Context/Activity share an accessible view switcher."
 *
 * E1-4: the header is one 44 px row. "Ask" at Section title size, the photo's name as Meta beside it (the scope
 * sentence takes its place when the host supplies no name, and stays in the accessibility tree otherwise), then
 * ghost 28 px icons at the right: panels, More Options, Close. The switcher and involvement are `AskHeaderOptions`,
 * which `AskExperience` renders inside the More Options popover that opens under its icon here, so opening it never
 * moves the composer. A fixed 44 px row has no short-viewport compaction to do: it already fits the 500 px layout
 * height that the older four-band header could not, and Show Editor Panels is still in the row in every state.
 *
 * This is CSS only, deliberately: nothing is reparented, because the same subtree change would take the unsent
 * words with it. Coarse pointers keep the 44 px floor on every icon.
 */
export function AskHeader({ view, selectedArea, onInput, onShowEditorPanels, onRequestPeek, onClose, sourceLabel, canAdmitCurrentPhoto = false, titleId, projectScopeLabel, taskWorkspaceActive = false, hideEditorPanels = false, engineStatus, options, engineChip }: AskHeaderProps) {
  const markedArea = useActiveAskArea(useDocumentExceptEffectPreview()).hasArea;
  const scopeLabel = projectScopeLabel ?? (markedArea || selectedArea?.getView().target === 'selected-area' ? ASK_COPY.selectedArea : !view.source && !canAdmitCurrentPhoto ? ASK_COPY.noPhoto : view.scope.kind === 'region' ? ASK_COPY.reviewedArea : ASK_COPY.wholePhoto);
  const escapes = <>
    {onRequestPeek ? <button type="button" className={taskWorkspaceActive ? ASK_CONTROL_CLASS : ASK_HEADER_TEXT_CLASS} onClick={onRequestPeek}>{ASK_COPY.viewPhoto}</button> : null}
    {hideEditorPanels ? null : <AskEditorPanelsButton onShowEditorPanels={onShowEditorPanels} compact={!taskWorkspaceActive} />}
    {taskWorkspaceActive ? null : options}
    {onClose ? <AskTip content={ASK_COPY.close}><button type="button" className={taskWorkspaceActive ? ASK_CONTROL_CLASS : ASK_HEADER_ICON_CLASS} aria-label={ASK_COPY.close} onClick={onClose}><X size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" /></button></AskTip> : null}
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

  // The name is always present: the host's photo name when it supplies one, the scope sentence otherwise. The scope
  // stays in the accessibility tree beside a name. Each is one truncated Meta line; the full line is the tooltip. A
  // set's line is already short ("8 photos · Project"), so its tooltip is the set-aware sentence.
  const metaLine = 'min-w-0 truncate text-[12px] leading-4 text-secondary';
  const scopeTitle = projectScopeLabel ? ASK_SET_HEADER_COPY.title(projectScopeLabel) : undefined;
  return <header data-ask-header="true" className="relative flex h-11 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
    {/* Ask's one mark, the same spark as the top-bar entry; the heading text stays exactly "Ask". */}
    <span className="flex shrink-0 items-center gap-1.5">
      <AskPresenceMark />
      <h2 id={titleId} className="text-[15px] font-semibold leading-5 tracking-[-0.01em] text-primary">{ASK_COPY.title}</h2>
    </span>
    <div className="flex min-w-0 flex-1 items-baseline">
      {/* No scope sentence beside "Ask" for one photo ("This Photo", "This Area"): the photo and its mark's tag say what
          Ask works on, and the words stay for assistive technology. A set keeps its visible count line, since what Ask
          acts on is then not what is on screen. The photo's name stays: it tells open photos apart. */}
      <p className={projectScopeLabel && !sourceLabel ? metaLine : 'sr-only'} title={sourceLabel ? undefined : scopeTitle}>{scopeLabel}</p>
      {/* `role="group"` is load-bearing: a roleless <p> is role=generic, where ARIA
          1.2 prohibits naming, so the browser dropped ASK_COPY.source entirely. */}
      {sourceLabel ? <p className={metaLine} aria-label={ASK_COPY.source} role="group" title={sourceLabel}>{shortenName(sourceLabel, 28)}</p> : null}
    </div>
    {view.scope.kind === 'region' ? <button type="button" className={ASK_HEADER_TEXT_CLASS}
      disabled={!view.actions['set-scope'].enabled || view.inputContext === null}
      onClick={() => { if (view.actions['set-scope'].enabled && view.inputContext) onInput({ type: 'set-scope', scope: { kind: 'whole-photo' }, context: view.inputContext }); }}>{ASK_COPY.useWholePhoto}</button> : null}
    <div className="flex shrink-0 items-center gap-0.5">{engineChip}{escapes}</div>
    {/* The switcher and involvement live in Ask's More Options popover (`AskExperience`), under its icon above. */}
  </header>;
}

/**
 * The manual-panels escape as an icon with the same accessible name. It sits in the identity row in every state, so
 * it is never behind a disclosure and never wraps below the band a short viewport can show.
 */
function AskEditorPanelsButton({ onShowEditorPanels, compact }: Pick<AskExperienceProps, 'onShowEditorPanels'> & { readonly compact: boolean }) {
  const shared = useAgentWorkspaceStore(state => state.sharedRowAvailable);
  const shown = useAgentWorkspaceStore(state => state.askDockExpanded);
  const label = shared ? shown ? ASK_COPY.hidePanels : ASK_COPY.showPanels : ASK_COPY.showEditorPanels;
  return <AskTip content={label}><button type="button" data-ask-editor-panels="true" className={compact ? ASK_HEADER_ICON_CLASS : ASK_CONTROL_CLASS} aria-label={label} aria-pressed={shared ? shown : undefined}
    onClick={onShowEditorPanels}><PanelsLeftRight size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" /></button></AskTip>;
}

export interface AskHeaderOptionsProps extends Pick<AskExperienceProps, 'view' | 'activeBody' | 'onBodyChange' | 'onInput'> {
  readonly bodyId: string;
  readonly conversationButtonRef?: Ref<HTMLButtonElement>;
}

/**
 * The shared view switcher and involvement, at the top of Ask's More Options popover. The switcher is one
 * `ToggleGroup` inside a named `nav`; involvement is the `Select` primitive with its meaning line beneath.
 */
export function AskHeaderOptions({ view, activeBody, onBodyChange, onInput, conversationButtonRef }: AskHeaderOptionsProps) {
  const labels: Readonly<Record<AskBody, string>> = { conversation: ASK_COPY.conversation, context: ASK_COPY.context, activity: ASK_COPY.activity };
  // The same closed-set rule `AskInvolvementControl` applies to decide select versus label.
  const involvementIsSelect = new Set(view.involvement.qualified).size > 1;
  return <div data-ask-header-secondary="true" className="grid gap-3">
    {/* The switcher comes first: involvement is the secondary one. */}
    <nav className="min-w-0" aria-label={ASK_COPY.bodyNavigation} ref={node => { assignButtonRef(conversationButtonRef, node?.querySelector<HTMLButtonElement>('button[role="radio"]') ?? null); }}>
      <ToggleGroup label={ASK_COPY.bodyNavigation} value={activeBody} onValueChange={value => {
        const body = (Object.keys(labels) as AskBody[]).find(candidate => candidate === value);
        if (body) onBodyChange(body);
      }} items={(Object.keys(labels) as AskBody[]).map(body => ({ value: body, label: labels[body] }))} />
    </nav>
    <div className={`min-w-0 ${involvementIsSelect ? COMPACT_INVOLVEMENT_MEANING : ''}`}>
      <AskInvolvementControl involvement={view.involvement} availability={view.actions['set-involvement']}
        onChange={(involvement) => { onInput({ type: 'set-involvement', involvement }); }} />
    </div>
  </div>;
}

function assignButtonRef(ref: Ref<HTMLButtonElement> | undefined, node: HTMLButtonElement | null): void {
  if (!ref) return;
  if (typeof ref === 'function') ref(node);
  else (ref as { current: HTMLButtonElement | null }).current = node;
}
