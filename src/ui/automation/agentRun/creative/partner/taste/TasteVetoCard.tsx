import type { TasteAxisV1 } from '@/lib/automation/agent/creativePartner/taste/tasteExperiment';
import type { TasteVetoDirectionV1 } from '@/lib/automation/agent/creativePartner/taste/tasteVeto';
import { TASTE_BUTTON, TASTE_COPY as copy } from './tasteCopy';

export function TasteVetoCard({ axis, status, disabled = false, onPropose, onConfirm, onRevisit }: {
  readonly axis: TasteAxisV1;
  readonly status: 'choose' | 'preparing' | 'inspect' | 'confirmed' | 'withdrawn' | 'contradictory';
  readonly disabled?: boolean;
  readonly onPropose: (direction: TasteVetoDirectionV1) => void;
  readonly onConfirm: (closer: boolean) => void;
  readonly onRevisit: () => void;
}) {
  return <section aria-label={copy.vetoTitle} className="grid gap-2">
    {status === 'choose' ? <div className="flex flex-wrap gap-2">
      <button type="button" className={TASTE_BUTTON} disabled={disabled} onClick={() => onPropose('too-high')}>{axis === 'temperature' ? copy.tooWarm : copy.tooBright}</button>
      <button type="button" className={TASTE_BUTTON} disabled={disabled} onClick={() => onPropose('too-low')}>{axis === 'temperature' ? copy.tooCool : copy.tooDark}</button>
    </div> : <p role="status" className="text-[12px] text-secondary">{status === 'preparing' ? copy.vetoPending : status === 'inspect' ? copy.closer
      : status === 'confirmed' ? copy.vetoConfirmed : status === 'contradictory' ? copy.contradiction : copy.vetoWithdrawn}</p>}
    {status === 'inspect' && <div className="flex gap-2">
      <button type="button" className={TASTE_BUTTON} disabled={disabled} onClick={() => onConfirm(true)}>{copy.yes}</button>
      <button type="button" className={TASTE_BUTTON} disabled={disabled} onClick={() => onConfirm(false)}>{copy.no}</button>
    </div>}
    {status === 'contradictory' && <button type="button" className={TASTE_BUTTON} disabled={disabled} onClick={onRevisit}>{copy.revisit}</button>}
  </section>;
}
