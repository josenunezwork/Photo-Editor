// The shortest list of steps that still breaks. Pure but for `breaks`, which plays a list and says whether it broke.

export interface Shortened<T> {
  readonly steps: readonly T[];
  /** The fault came back at least once when the walk was tried again. */
  readonly repeats: boolean;
  readonly tries: number;
}

/**
 * Tries `starts` first, then all the steps; then leaves out halves, quarters and at last single steps, as long as
 * `timeLeft` says so. A list that broke is the only thing ever kept. A short start is tried twice: hurried steps do not
 * break every time.
 */
export async function shortenSteps<T>(steps: readonly T[], starts: readonly (readonly T[])[], breaks: (steps: readonly T[]) => Promise<boolean>, timeLeft: () => boolean): Promise<Shortened<T>> {
  let tries = 0;
  const test = (list: readonly T[]): Promise<boolean> => {
    tries += 1;
    return breaks(list);
  };
  let best: readonly T[] | null = null;
  for (const list of [...starts.filter((start) => start.length < steps.length), steps]) {
    for (let turn = 0; turn < (list.length <= 15 ? 2 : 1) && best === null && timeLeft(); turn += 1) if (await test(list)) best = list;
  }
  if (best === null) return { steps, repeats: false, tries };
  let size = Math.ceil(best.length / 2);
  while (best.length > 1 && timeLeft()) {
    let shorter: readonly T[] | null = null;
    for (let start = 0; start < best.length && shorter === null && timeLeft(); start += size) {
      const rest: readonly T[] = [...best.slice(0, start), ...best.slice(start + size)];
      if (rest.length > 0 && await test(rest)) shorter = rest;
    }
    if (shorter) best = shorter;
    else if (size === 1) break;
    size = Math.max(1, Math.min(shorter ? size : Math.floor(size / 2), Math.ceil(best.length / 2)));
  }
  return { steps: best, repeats: true, tries };
}
