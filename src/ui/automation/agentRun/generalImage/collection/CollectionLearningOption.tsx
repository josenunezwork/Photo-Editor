import type { CollectionCensusEntry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { collectionLearningChoices } from './collectionLearningDraft';
import { COLLECTION_LEARNING_COPY as COPY } from './collectionLearningCopy';

export function CollectionLearningOption({ census, selected, disabled, opening, onSelect, onDevelop, onCancel }: Readonly<{
  census: readonly CollectionCensusEntry[]; selected: string; disabled: boolean; opening: boolean;
  onSelect: (id: string) => void; onDevelop: () => void; onCancel: () => void;
}>) {
  const choices = collectionLearningChoices(census);
  if (!choices.length) return null;
  return <section aria-label={COPY.title} className="grid gap-2 rounded border border-border p-2"><h4 className="font-medium">{COPY.title}</h4><p className="text-secondary">{COPY.meaning}</p>
    <label className="grid gap-1">{COPY.photo}<select className="focus-ring min-h-11 rounded border border-control bg-input px-2" disabled={disabled || opening} value={selected} onChange={event => onSelect(event.target.value)}><option value="">{COPY.placeholder}</option>{choices.map(entry => <option key={entry.memberId} value={entry.memberId}>{entry.name}</option>)}</select></label>
    <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 w-fit`} disabled={disabled || opening || !selected} onClick={onDevelop}>{COPY.develop}</button>
    {opening ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 w-fit`} onClick={onCancel}>{COPY.cancel}</button> : null}
  </section>;
}
