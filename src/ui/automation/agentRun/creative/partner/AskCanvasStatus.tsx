import type { AskExperienceProps } from './askPresentationTypes';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_REFUSAL_COPY, askStageCopy } from './askCopy';

export type AskCanvasStatusProps = Pick<AskExperienceProps, 'view' | 'onInput' | 'onRequestReview'>;

/** Only this status seat moves into the existing peek portal. Keep stays in its one review slot. */
export function AskCanvasStatus({ view, onInput, onRequestReview }: AskCanvasStatusProps) {
  return <section aria-label={ASK_COPY.title} data-ask-canvas-status="true" data-automation-workspace-host="true"
    className="grid gap-2 border-t border-border bg-panel px-3 pt-2 [padding-bottom:max(0.5rem,env(safe-area-inset-bottom))]">
    <p className="text-[12px] leading-5 text-primary" role="status" aria-atomic="true">{view.refusal ? ASK_REFUSAL_COPY[view.refusal] : askStageCopy(view)}</p>
    <div className="flex flex-wrap gap-3">
      <button type="button" className={`${ASK_CONTROL_CLASS} flex-1`} onClick={onRequestReview}>{ASK_COPY.openAsk}</button>
      {view.actions.stop.enabled ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => { onInput({ type: 'stop' }); }}>{ASK_COPY.stop}</button> : null}
    </div>
  </section>;
}
