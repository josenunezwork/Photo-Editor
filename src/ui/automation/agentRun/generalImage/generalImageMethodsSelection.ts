import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';

/** Project storage verifies every version; admit one latest version per method in stable ID order. */
export function latestProjectMethods(methods: readonly GeneralImageMethodVersion[]): readonly GeneralImageMethodVersion[] {
  const latest = new Map<string, GeneralImageMethodVersion>();
  for (const method of methods) {
    const previous = latest.get(method.methodId);
    if (!previous || method.version > previous.version || (method.version === previous.version && method.contentDigest < previous.contentDigest)) latest.set(method.methodId, method);
  }
  return [...latest.values()].sort((left, right) => left.methodId < right.methodId ? -1 : left.methodId > right.methodId ? 1 : 0).slice(0, GENERAL_IMAGE_METHOD_LIMITS.methods);
}
