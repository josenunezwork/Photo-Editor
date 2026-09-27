export const REQUIRED_CENSUS_SURFACES: Readonly<Record<string, readonly string[]>>;

export function censusCoverageFailures(
  report: unknown,
  contexts: readonly string[],
  baseline: unknown,
  menus: readonly string[],
  dialogs: readonly string[],
): Array<{ context: string; line: string }>;
