import type { GeneralImageCollectionBudgets } from '@/lib/automation/generalImage/collection/collectionTypes';
import { COLLECTION_COPY as COPY } from './collectionCopy';

const fields = [{ key: 'modelMicros', label: COPY.modelBudget }, { key: 'imageMicros', label: COPY.imageBudget }, { key: 'totalMicros', label: COPY.totalBudget }] as const;
export function CollectionBudgetFields({ budgets, disabled, onChange }: Readonly<{
  budgets: GeneralImageCollectionBudgets; disabled: boolean; onChange: (budgets: GeneralImageCollectionBudgets) => void;
}>) {
  return <section className="grid gap-2"><div className="grid grid-cols-1 gap-2 sm:grid-cols-3">{fields.map(field => <label key={field.key} className="grid gap-1">{field.label}<input type="number" min="0" max="1000" step="0.01" className="numeric control-field focus-ring h-7 rounded bg-control-fill px-2 text-[12px] tabular-nums text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(pointer:coarse)]:min-h-11" value={budgets[field.key] / 1_000_000} disabled={disabled} onChange={event => onChange({ ...budgets, [field.key]: Math.min(1_000_000_000, Math.max(0, Math.round((Number(event.target.value) || 0) * 1_000_000))) })} /></label>)}</div><p className="text-secondary">{COPY.allowanceMeaning}</p></section>;
}
