/** True when an unreadable row, or its plan, states a version above this build's: a newer version's job, not damage. */
export function isNewerVersionJobRow(value: unknown): boolean {
  const isNewer = (part: unknown): boolean => {
    const version = (part as { schemaVersion?: unknown } | null | undefined)?.schemaVersion;
    return typeof version === 'number' && version > 1;
  };
  return isNewer(value) || isNewer((value as { plan?: unknown } | null | undefined)?.plan);
}
