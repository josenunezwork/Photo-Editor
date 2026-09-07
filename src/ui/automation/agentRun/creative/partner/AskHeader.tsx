import type { Ref } from 'react';
import type { AskBody, AskExperienceProps } from './askPresentationTypes';
import { AskInvolvementControl } from './AskInvolvementControl';
import { ASK_CONTROL_CLASS, ASK_COPY } from './askCopy';

export interface AskHeaderProps extends Pick<AskExperienceProps, 'view' | 'activeBody' | 'onBodyChange' | 'onInput' | 'onShowEditorPanels' | 'onRequestPeek' | 'onClose' | 'sourceLabel' | 'canAdmitCurrentPhoto'> {
  readonly titleId: string;
  readonly bodyId: string;
  readonly conversationButtonRef?: Ref<HTMLButtonElement>;
}

export function AskHeader({ view, activeBody, onBodyChange, onInput, onShowEditorPanels, onRequestPeek, onClose, sourceLabel, canAdmitCurrentPhoto = false, titleId, bodyId, conversationButtonRef }: AskHeaderProps) {
  const labels: Readonly<Record<AskBody, string>> = { conversation: ASK_COPY.conversation, context: ASK_COPY.context, activity: ASK_COPY.activity };
  return <header className="grid shrink-0 gap-2 border-b border-border bg-panel px-3 py-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0"><h2 id={titleId} className="text-[13px] font-semibold text-primary">{ASK_COPY.title}</h2>
        <p className="text-[11px] text-secondary">{!view.source && !canAdmitCurrentPhoto ? ASK_COPY.noPhoto : view.scope.kind === 'region' ? ASK_COPY.reviewedArea : ASK_COPY.wholePhoto}</p>
      </div>
      {view.scope.kind === 'region' ? <button type="button" className={ASK_CONTROL_CLASS}
        disabled={!view.actions['set-scope'].enabled || view.inputContext === null}
        onClick={() => { if (view.actions['set-scope'].enabled && view.inputContext) onInput({ type: 'set-scope', scope: { kind: 'whole-photo' }, context: view.inputContext }); }}>{ASK_COPY.useWholePhoto}</button> : null}
      {onClose ? <button type="button" className={ASK_CONTROL_CLASS} onClick={onClose}>{ASK_COPY.close}</button> : null}
    </div>
    {sourceLabel ? <p className="break-words text-[11px] text-secondary" aria-label={ASK_COPY.source}>{sourceLabel}</p> : null}
    <AskInvolvementControl involvement={view.involvement} availability={view.actions['set-involvement']}
      onChange={(involvement) => { onInput({ type: 'set-involvement', involvement }); }} />
    <nav className="flex flex-wrap gap-1" aria-label={ASK_COPY.bodyNavigation}>
      {(Object.keys(labels) as AskBody[]).map(body => <button type="button" key={body}
        ref={body === 'conversation' ? conversationButtonRef : undefined} className={`${ASK_CONTROL_CLASS} flex-1 aria-[current=page]:bg-active`}
        aria-current={body === activeBody ? 'page' : undefined} aria-controls={`${bodyId}-${body}`}
        onClick={() => onBodyChange(body)}>{labels[body]}</button>)}
    </nav>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={`${ASK_CONTROL_CLASS} flex-1`} onClick={onShowEditorPanels}>{ASK_COPY.showEditorPanels}</button>
      {onRequestPeek ? <button type="button" className={ASK_CONTROL_CLASS} onClick={onRequestPeek}>{ASK_COPY.viewPhoto}</button> : null}
    </div>
  </header>;
}
