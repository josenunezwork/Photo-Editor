import { Slider } from '@/ui/primitives';
import type { CreativeLightBalanceIntentV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { CREATIVE_LIGHT_BALANCE_CATALOG_V1, mapCreativeTypedCandidateV1 } from '@/lib/automation/agent/creative/instrumentCatalogV1';
import { CREATIVE_INSTRUMENT_COPY as copy } from './instrumentCopy';

/** Controlled presentation. Changes request previews; no gesture grants Keep. */
export function InstrumentDeck({ value, disabled = false, pending = false, onChange }: {
  readonly value: CreativeLightBalanceIntentV1;
  readonly disabled?: boolean;
  readonly pending?: boolean;
  readonly onChange: (next: CreativeLightBalanceIntentV1) => void;
}) {
  const catalog = CREATIVE_LIGHT_BALANCE_CATALOG_V1;
  const effects = mapCreativeTypedCandidateV1({ templateId: catalog.templateId,
    balanceMillistops: value.balanceMillistops, liftMillistops: value.liftMillistops }, ['readout-inside', 'readout-outside']);
  const unavailable = disabled || effects === null;
  return <section aria-label={copy.title} className="space-y-3 rounded border border-border bg-panel p-3 text-[12px] text-primary">
    <h3 className="font-medium">{copy.title}</h3>
    <p className="text-secondary">{copy.scope}</p>
    <div className="space-y-2">
      <span>{copy.balance}</span>
      <Slider label={copy.balance} value={value.balanceMillistops} min={catalog.min} max={catalog.max} step={catalog.step}
        disabled={unavailable} onChange={balanceMillistops => {
          if (!unavailable) onChange({ ...value, balanceMillistops });
        }} />
      <span>{copy.lift}</span>
      <Slider label={copy.lift} value={value.liftMillistops} min={catalog.min} max={catalog.max} step={catalog.step}
        disabled={unavailable} onChange={liftMillistops => {
          if (!unavailable) onChange({ ...value, liftMillistops });
        }} />
    </div>
    {effects && <p className="text-secondary">
      {copy.insideValue(effects[0]!.params.exposure as number)} · {copy.outsideValue(effects[1]!.params.exposure as number)}
    </p>}
    <p role="status" className="text-secondary">{unavailable ? copy.unavailable : pending ? copy.preparing : copy.ready}</p>
  </section>;
}
