import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { hasKnownImageMethodStructuralIncompatibility, rankImageMethods, type GeneralImageMethodRetrievalContext } from '@/lib/automation/generalImage/methodRetrieval';

/** Storage verifies versions; select the latest per method before ranking the bounded catalog. */
export function latestProjectMethods(methods: readonly GeneralImageMethodVersion[], context?: GeneralImageMethodRetrievalContext): readonly GeneralImageMethodVersion[] {
  const latest = new Map<string, GeneralImageMethodVersion>();
  for (const method of methods) {
    const previous = latest.get(method.methodId);
    if (!previous || method.version > previous.version || (method.version === previous.version && method.contentDigest < previous.contentDigest)) latest.set(method.methodId, method);
  }
  const versions = [...latest.values()];
  return (context ? rankImageMethods(versions.filter(method => !hasKnownImageMethodStructuralIncompatibility(method, context)), context) : versions.sort((left, right) => left.methodId < right.methodId ? -1 : left.methodId > right.methodId ? 1 : 0))
    .slice(0, GENERAL_IMAGE_METHOD_LIMITS.methods);
}
