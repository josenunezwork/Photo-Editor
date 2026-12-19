import type { CollectionCensusEntry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import { Select } from '@/ui/primitives/Select';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { collectionLearningChoices } from './collectionLearningDraft';
import { COLLECTION_LEARNING_COPY as COPY } from './collectionLearningCopy';

const NONE = '__none__';
export function CollectionLearningOption({ census, selected, disabled, opening, onSelect, onDevelop, onCancel }: Readonly<{
  census: readonly CollectionCensusEntry[]; selected: string; disabled: boolean; opening: boolean;
  onSelect: (id: string) => void; onDevelop: () => void; onCancel: () => void;
}>) {
  const choices = collectionLearningChoices(census);
  if (!choices.length) return null;
  return <section aria-label={COPY.title} className="grid gap-2 rounded bg-panel-raised p-3"><h4 className="font-medium">{COPY.title}</h4><p className="text-secondary">{COPY.meaning}</p>
    <div className="grid gap-1">{COPY.photo}<Select label={COPY.photo} className="min-h-7 [@media(pointer:coarse)]:min-h-11" disabled={disabled || opening} value={selected || NONE}
      options={[{ value: NONE, label: COPY.placeholder }, ...choices.map(entry => ({ value: entry.memberId, label: entry.name }))]}
      onChange={memberId => onSelect(memberId === NONE ? '' : memberId)} /></div>
    <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={disabled || opening || !selected} onClick={onDevelop}>{COPY.develop}</button>
    {opening ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={onCancel}>{COPY.cancel}</button> : null}
  </section>;
}
