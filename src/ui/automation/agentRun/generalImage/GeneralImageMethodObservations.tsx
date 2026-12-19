import type { GeneralImageMethodLearningObservation } from '@/lib/automation/generalImage/methodLearning';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_METHOD_LEARNING_COPY as COPY } from './generalImageMethodLearningCopy';

/** Local summaries remain inert text; observations never change qualification or command admission. */
export function GeneralImageMethodObservations({ observations, disabled, onRetain, onRemove, title = COPY.inspect }: Readonly<{
  observations: readonly GeneralImageMethodLearningObservation[];
  disabled: boolean;
  title?: string;
  onRetain?: (observation: GeneralImageMethodLearningObservation) => void;
  onRemove?: (index: number) => void;
}>) {
  if (!observations.length) return null;
  return <details><summary className="focus-ring min-h-7 cursor-pointer rounded px-2 py-1 text-primary transition-colors duration-150 ease-pro hover:bg-button-fill [@media(pointer:coarse)]:min-h-11">{title}</summary>
    <div className="grid gap-2"><p>{COPY.advisory}</p><p>{COPY.privacy}</p><p>{COPY.policy}</p>
      {observations.slice(0, 4).map((observation, index) => <article key={index} className="grid gap-1 rounded bg-panel p-3">
        <p className="text-primary">{COPY.outcome[observation.outcome]}</p>
        <p>{COPY.reviewBasis[observation.reviewBasis]} · {COPY.reason[observation.reason]}</p>
        <p>{COPY.artifact[observation.conditions.artifactKind]} · {COPY.target[observation.conditions.targetMode]} · {COPY.references(observation.conditions.referenceCount)} · {observation.conditions.protectedArea ? COPY.protected : COPY.unprotected}</p>
        <dl><dt className="text-primary">{COPY.localSummary}</dt><dd className="whitespace-pre-wrap break-words">{observation.summary ?? COPY.noSummary}</dd></dl>
        {onRetain ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={disabled} onClick={() => onRetain(observation)}>{COPY.retain}</button> : null}
        {onRemove ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={disabled} onClick={() => onRemove(index)}>{COPY.remove}</button> : null}
      </article>)}
    </div>
  </details>;
}
