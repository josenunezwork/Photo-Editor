import type { GeneralImageCollectionBudgets } from '@/lib/automation/generalImage/collection/collectionTypes';
import { FIELD_CLASS, FIELD_FIGURE_CLASS } from '@/ui/primitives/textFieldClass';
import { COLLECTION_COPY as COPY } from './collectionCopy';

const fields = [{ key: 'modelMicros', label: COPY.modelBudget }, { key: 'imageMicros', label: COPY.imageBudget }, { key: 'totalMicros', label: COPY.totalBudget }] as const;
export function CollectionBudgetFields({ budgets, disabled, onChange }: Readonly<{
  budgets: GeneralImageCollectionBudgets; disabled: boolean; onChange: (budgets: GeneralImageCollectionBudgets) => void;
}>) {
  return <section className="grid gap-2"><div className="grid grid-cols-1 gap-2 sm:grid-cols-3">{fields.map(field => <label key={field.key} className="grid gap-1">{field.label}<input type="number" min="0" max="1000" step="0.01" className={FIELD_CLASS.panel + FIELD_FIGURE_CLASS} value={budgets[field.key] / 1_000_000} disabled={disabled} onChange={event => onChange({ ...budgets, [field.key]: Math.min(1_000_000_000, Math.max(0, Math.round((Number(event.target.value) || 0) * 1_000_000))) })} /></label>)}</div><p className="text-secondary">{COPY.allowanceMeaning}</p></section>;
}
