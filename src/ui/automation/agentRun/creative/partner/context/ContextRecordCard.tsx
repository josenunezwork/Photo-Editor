import { useId } from 'react';
import { BUTTON_DANGER_GHOST } from '@/ui/primitives/buttonStyles';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { ASK_CONTROL_CLASS, ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { ContextRecordCardProps } from './contextPresentationTypes';
import { CONTEXT_COPY as COPY } from './contextCopy';
import { CONTEXT_SELECTION_COPY } from './contextSelectionCopy';

export function ContextRecordCard({ record, included, consumed, selection, onInspect, onSetIncluded, onDelete }: ContextRecordCardProps) {
  const instanceId = useId();
  const { payload, dependency } = record;
  const inclusionAction = included ? record.remove : record.include;
  const title = payload.kind === 'direction' ? payload.name : COPY.kind[payload.kind];
  const namedDirection = payload.kind === 'direction';
  const titleId = `${instanceId}-title`;
  const inspectActionId = `${instanceId}-inspect`;
  const inclusionActionId = `${instanceId}-inclusion`;
  const deleteActionId = `${instanceId}-delete`;
  const directionDeletionId = `${instanceId}-direction-deletion`;
  return <article aria-label={COPY.record(title)} className="space-y-2 rounded bg-panel-raised p-3">
    <h3 id={titleId} className="break-words text-[12px] font-medium text-primary">{title}</h3>
    <p className="numeric text-[12px] text-secondary">{COPY.saved} · {COPY.savedAt(record.savedAtLabel)}</p>
    <div className="text-[12px] text-secondary"><p>{included ? COPY.included : COPY.notIncluded}</p><p>{consumed ? COPY.consumed : COPY.notConsumed}</p></div>
    {payload.kind === 'direction' || ('origin' in payload && payload.origin === 'compared')
      ? <p className="text-[12px] text-secondary">{COPY.supportedMeaning}</p> : null}
    {'origin' in payload && <p className="text-[12px] text-secondary">{payload.origin === 'compared' ? COPY.comparedMeaning : COPY.writtenMeaning}</p>}
    {'text' in payload && <p className="whitespace-pre-wrap break-words text-[12px] text-primary">{payload.text}</p>}
    {namedDirection && <p id={directionDeletionId} className="text-[12px] text-secondary">
      {record.ownsPreview ? COPY.deleteOwnedDirectionMeaning : COPY.deleteDirectionMeaning}</p>}
    {payload.kind === 'unresolved-choice' && <p className="text-[12px] text-secondary">{payload.status === 'resolved' ? COPY.resolved : COPY.unresolved}</p>}
    {payload.reference && <>
      {record.referenceLabel && <p className="break-words text-[12px] text-secondary">{COPY.reference(record.referenceLabel)}</p>}
      {record.previewUrl ? <img src={record.previewUrl} alt={record.referenceLabel ?? COPY.kind[payload.kind]} className="max-h-36 max-w-full rounded-[6px] bg-input object-contain" />
        : <p className="text-[12px] text-secondary">{COPY.previewUnavailable}</p>}
    </>}
    {record.disposition}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={ASK_CONTROL_CLASS} disabled={!record.inspect.enabled}
        aria-labelledby={namedDirection ? `${inspectActionId} ${titleId}` : undefined}
        onClick={() => { if (record.inspect.enabled) onInspect(dependency); }}><span id={inspectActionId}>{COPY.inspect}</span></button>
      {selection ? <Checkbox rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" checked={selection.selected} disabled={!selection.enabled}
        aria-labelledby={`${inclusionActionId} ${titleId}`}
        onChange={event => { if (selection.enabled) selection.onChange(event.target.checked); }}
        label={<span id={inclusionActionId}>{CONTEXT_SELECTION_COPY.proposed}</span>} /> : <button type="button" className={ASK_CONTROL_CLASS} disabled={!inclusionAction.enabled}
        aria-labelledby={namedDirection ? `${inclusionActionId} ${titleId}` : undefined}
        onClick={() => { if (inclusionAction.enabled) onSetIncluded(dependency, !included); }}><span id={inclusionActionId}>{included ? COPY.remove : COPY.include}</span></button>}
      <button type="button" className={BUTTON_DANGER_GHOST} disabled={selection !== undefined || !record.delete.enabled}
        aria-labelledby={namedDirection ? `${deleteActionId} ${titleId}` : undefined}
        aria-describedby={namedDirection ? directionDeletionId : undefined}
        onClick={event => {
          if (selection !== undefined || !record.delete.enabled) return;
          const trigger = event.currentTarget;
          if (event.detail === 0 && !trigger.disabled && trigger.ownerDocument.activeElement === trigger)
            onDelete(dependency, { trigger, detail: 0 });
          else onDelete(dependency);
        }}><span id={deleteActionId}>{namedDirection ? COPY.deleteSavedDirection : COPY.delete}</span></button>
    </div>
    {!selection && !inclusionAction.enabled && <p className="text-[12px] text-secondary">{ASK_REFUSAL_COPY[inclusionAction.reason]}</p>}
    {!record.delete.enabled && <p className="text-[12px] text-secondary">{ASK_REFUSAL_COPY[record.delete.reason]}</p>}
  </article>;
}
