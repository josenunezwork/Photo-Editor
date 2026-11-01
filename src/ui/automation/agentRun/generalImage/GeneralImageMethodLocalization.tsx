import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { GENERAL_IMAGE_METHODS_COPY as METHOD_COPY } from './generalImageMethodsCopy';
import { GENERAL_IMAGE_METHOD_LOCALIZATION_COPY as COPY } from './generalImageMethodLocalizationCopy';

/** A recipe explains localization intent without presenting a stored region as reusable authority. */
export function GeneralImageMethodLocalization({ method }: Readonly<{ method: GeneralImageMethodVersion }>) {
  const preparation = method.definition.regionPreparation;
  if (!preparation) return null;
  return <section aria-label={COPY.title} className="grid gap-1 rounded border border-border p-2 text-[12px] leading-5 text-secondary">
    <h4 className="font-medium text-primary">{COPY.title}</h4><p>{COPY.meaning}</p>
    {method.definition.schema === 'general-image-method-v4' ? <><p>{COPY.preparedReference}</p><p>{COPY.canonicalReference}</p><p>{COPY.referenceReview}</p></> : null}
    <dl><dt className="text-primary">{COPY.query}</dt><dd className="whitespace-pre-wrap break-words">{preparation.queryParts.map((part, index) => <span key={index}>{part.kind === 'literal' ? part.text : METHOD_COPY.parameterPlaceholder(part.name)}</span>)}</dd></dl>
    <p>{COPY.matches[preparation.matches]}</p><p>{COPY.target[preparation.target]}</p>
    <details><summary className="focus-ring min-h-11 cursor-pointer py-2 text-primary">{COPY.inspect}</summary><dl className="grid gap-1 break-all"><dt>{COPY.model}</dt><dd>{preparation.model.modelId}</dd><dt>{COPY.checkpoint}</dt><dd>{preparation.model.checkpointSha256}</dd><dt>{COPY.revision}</dt><dd>{preparation.model.executionRevision}</dd></dl></details>
  </section>;
}
