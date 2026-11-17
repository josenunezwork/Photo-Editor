import { inspectGeneralImageMethodCompatibility } from '@/lib/automation/generalImage/methodCompatibility';
import type { GeneralImageMethodRetrievalContext } from '@/lib/automation/generalImage/methodRetrieval';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { GENERAL_IMAGE_METHOD_COMPATIBILITY_COPY as COPY } from './generalImageMethodCompatibilityCopy';

export function GeneralImageMethodCompatibility({ method, context }: Readonly<{ method: GeneralImageMethodVersion; context?: GeneralImageMethodRetrievalContext }>) {
  const result = inspectGeneralImageMethodCompatibility(method, context);
  if (result.artifact === 'recipe') return null;
  return <details className="rounded border border-border p-2">
    <summary className="focus-ring min-h-11 cursor-pointer rounded py-2 text-primary">{COPY.title}: {COPY.state[result.state]}</summary>
    <ul className="list-disc space-y-1 pl-4">{result.checks.map(item => <li key={item.reason}>{COPY.reasons[item.reason]}</li>)}</ul>
    <p className="mt-2 text-primary">{COPY.artifactTitle}</p><p>{COPY.artifact[result.artifact]}</p>
    <p className="mt-2">{COPY.meaning}</p>
  </details>;
}
