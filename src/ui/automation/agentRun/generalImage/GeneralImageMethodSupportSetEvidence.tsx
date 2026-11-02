import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { parseStoredGeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { matchesGeneralImageMethodSupportSetSummary } from '@/lib/automation/generalImage/methodSupportSetPreparationProtocol';
import { GENERAL_IMAGE_METHOD_LOCALIZATION_COPY as COPY } from './generalImageMethodLocalizationCopy';

/** Checked summary metadata describes its recorded source; no mask or region capability is reconstructed. */
export function GeneralImageMethodSupportSetEvidence({ method, preparation }: Readonly<{ method: GeneralImageMethodVersion; preparation?: GeneralImageMethodRegionPreparationSummary }>) {
  const summary = parseStoredGeneralImageMethodRegionPreparationSummary(preparation);
  if (method.definition.schema !== 'general-image-method-v5' || summary?.proofRevision !== 'sam-support-set-v1'
    || summary.methodContentDigest !== method.contentDigest || !matchesGeneralImageMethodSupportSetSummary(method.definition, summary)) return null;
  return <section aria-label={COPY.observed} className="grid gap-1 border-t border-border pt-2">
    <h5 className="font-medium text-primary">{COPY.observed}</h5><p>{COPY.observedMeaning}</p>
    {summary.groups.map(group => <div key={group.name}><p>{COPY.groupCensus(group.name, group.returnedCount)}</p><p className="whitespace-pre-wrap break-words">{group.query}</p></div>)}
    <p>{summary.supportOrigin === 'computed' ? COPY.computed : COPY.reused}</p>
    <p>{COPY.accounting(summary.completedOperations, summary.chargedRegionOperations, summary.registeredRegions)}</p>
    <p>{COPY.originAccounting(summary.logicalOperations, summary.logicalRegions)}</p>
    <dl className="break-all"><dt>{COPY.sourceDigest}</dt><dd>{summary.sourceDigest}</dd><dt>{COPY.effectiveMaskDigest}</dt><dd>{summary.effectiveMaskSha256}</dd></dl>
  </section>;
}
