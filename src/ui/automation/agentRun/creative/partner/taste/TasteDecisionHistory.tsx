import type { TasteDecisionRecordV1 } from '@/lib/automation/agent/creativePartner/taste/tasteDecision';
import { TASTE_BUTTON, TASTE_COPY as copy } from './tasteCopy';

const answerLabels = { 'prefer-a': copy.preferA, 'prefer-b': copy.preferB, neither: copy.neither, 'too-similar': copy.similar } as const;
export function TasteDecisionHistory({ records, availableDecisionIds, disabled = false, onRevisit }: {
  readonly records: readonly TasteDecisionRecordV1[];
  readonly availableDecisionIds: readonly string[];
  readonly disabled?: boolean;
  readonly onRevisit: (decisionId: string) => void;
}) {
  return <section aria-label={copy.history} className="grid gap-2">{records.map((record, index) => {
    const id = record.question.decision.decisionId;
    const available = availableDecisionIds.includes(id);
    return <div key={id} className="grid gap-1 rounded border border-border p-2">
      <p className="text-[12px] text-primary">{copy.choice(index)} · {answerLabels[record.answer]}</p>
      <button type="button" className={TASTE_BUTTON} disabled={disabled || !available} onClick={() => onRevisit(id)}>{copy.revisit}</button>
      {!available && <p className="text-[11px] text-secondary">{copy.sourceUnavailable}</p>}
    </div>;
  })}</section>;
}
