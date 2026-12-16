/** A model family: every listed id this matches, with the version as its first two groups (minor optional). */
export type ModelFamily = RegExp;

function familyVersion(id: string, family: ModelFamily): readonly [number, number] | null {
  const match = family.exec(id);
  return match ? [Number(match[1]), Number(match[2] ?? 0)] : null;
}

/** The highest-versioned listed model of one family, or null when the list has none. */
export function newestListedModel(ids: readonly string[], family: ModelFamily): string | null {
  const matches = ids.flatMap(id => {
    const version = familyVersion(id, family);
    return version ? [{ id, version }] : [];
  });
  matches.sort((a, b) => b.version[0] - a.version[0] || b.version[1] - a.version[1]);
  return matches[0]?.id ?? null;
}

/**
 * The newest listed model of the family when it is newer than `current`, else null. Only ever a notice: the caller keeps
 * running `current`, because a model without a reviewed price has no ceiling to hold its calls to (ADR 0156).
 */
export function newerListedModel(ids: readonly string[], family: ModelFamily, current: string): string | null {
  const newest = newestListedModel(ids, family), running = familyVersion(current, family);
  const version = newest === null ? null : familyVersion(newest, family);
  if (newest === null || !version || !running) return null;
  return version[0] > running[0] || version[0] === running[0] && version[1] > running[1] ? newest : null;
}
