import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { GeneralImageMethodSupportSetEvidence } from './GeneralImageMethodSupportSetEvidence';
import { GENERAL_IMAGE_METHODS_COPY as METHOD_COPY } from './generalImageMethodsCopy';
import { GENERAL_IMAGE_METHOD_LOCALIZATION_COPY as COPY } from './generalImageMethodLocalizationCopy';

/** A recipe explains localization intent without presenting a stored region as reusable authority. */
export function GeneralImageMethodLocalization({ method, observedPreparation }: Readonly<{ method: GeneralImageMethodVersion; observedPreparation?: GeneralImageMethodRegionPreparationSummary }>) {
  const preparation = method.definition.regionPreparation;
  if (!preparation) return null;
  return <section aria-label={COPY.title} className="grid gap-1 rounded bg-panel p-3 text-[12px] leading-5 text-secondary">
    <h4 className="font-medium text-primary">{COPY.title}</h4><p>{COPY.meaning}</p>
    {method.definition.schema === 'general-image-method-v4' ? <><p>{COPY.preparedReference}</p><p>{COPY.canonicalReference}</p><p>{COPY.referenceReview}</p></> : null}
    {preparation.kind === 'sam-support-set' ? <><p>{COPY.supportSet}</p>{preparation.groups.map(group => <section key={group.name} className="grid gap-1"><h5 className="font-medium text-primary">{COPY.group(group.name)}</h5><dl><dt className="text-primary">{COPY.query}</dt><dd className="whitespace-pre-wrap break-words">{group.queryParts.map((part, index) => <span key={index}>{part.kind === 'literal' ? part.text : METHOD_COPY.parameterPlaceholder(part.name)}</span>)}</dd></dl><p>{COPY.matches[group.matches]}</p></section>)}<p>{COPY.supportTarget[preparation.target]}</p><GeneralImageMethodSupportSetEvidence method={method} preparation={observedPreparation} /></> : <><dl><dt className="text-primary">{COPY.query}</dt><dd className="whitespace-pre-wrap break-words">{preparation.queryParts.map((part, index) => <span key={index}>{part.kind === 'literal' ? part.text : METHOD_COPY.parameterPlaceholder(part.name)}</span>)}</dd></dl><p>{COPY.matches[preparation.matches]}</p><p>{COPY.target[preparation.target]}</p></>}
    <details><summary className="focus-ring min-h-11 cursor-pointer rounded px-2 py-2 text-primary transition-colors duration-150 ease-pro hover:bg-button-fill">{COPY.inspect}</summary><dl className="grid gap-1 break-all"><dt>{COPY.model}</dt><dd>{preparation.model.modelId}</dd><dt>{COPY.checkpoint}</dt><dd>{preparation.model.checkpointSha256}</dd><dt>{COPY.revision}</dt><dd>{preparation.model.executionRevision}</dd></dl></details>
  </section>;
}
