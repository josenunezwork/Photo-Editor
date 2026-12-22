import type { GeneralImageMethodScalar, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { GeneralImageMethodLocalization } from '@/ui/automation/agentRun/generalImage/GeneralImageMethodLocalization';
import { FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { COLLECTION_COPY as COPY } from './collectionCopy';

export function CollectionMethodSettings({ method, values, disabled, onChange }: Readonly<{
  method: GeneralImageMethodVersion; values: Readonly<Record<string, GeneralImageMethodScalar>>; disabled: boolean;
  onChange: (name: string, value: GeneralImageMethodScalar) => void;
}>) {
  return <section className="grid gap-2"><GeneralImageMethodLocalization method={method} />
    {method.definition.parameters.length ? <fieldset disabled={disabled} className="grid gap-2"><legend className="font-medium">{COPY.parameters}</legend>{method.definition.parameters.map(parameter => parameter.type === 'boolean'
      ? <Checkbox rowClassName="min-h-11" key={parameter.name} checked={(values[parameter.name] ?? parameter.default) === true} onChange={event => onChange(parameter.name, event.target.checked)} label={parameter.name} />
      : <label key={parameter.name} className="grid gap-1">{parameter.name}<input type={parameter.type === 'number' ? 'number' : 'text'} className={FIELD_CLASS.panel} value={String(values[parameter.name] ?? parameter.default)} min={parameter.type === 'number' ? parameter.min : undefined} max={parameter.type === 'number' ? parameter.max : undefined} maxLength={parameter.type === 'text' ? parameter.maxLength : undefined} onChange={event => onChange(parameter.name, parameter.type === 'number' ? Number(event.target.value) : event.target.value)} /></label>)}</fieldset> : null}
  </section>;
}
