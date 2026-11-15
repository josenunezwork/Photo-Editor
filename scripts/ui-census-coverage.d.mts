export const REQUIRED_CENSUS_SURFACES: Readonly<Record<string, readonly string[]>>;

export function censusCoverageFailures(
  report: unknown,
  contexts: readonly string[],
  baseline: unknown,
  menus: readonly string[],
  dialogs: readonly string[],
): Array<{ context: string; line: string }>;

export function partitionCensusFindings<T extends { context: string }>(
  findings: readonly T[],
  desktopOnly: boolean,
): { gated: T[]; informational: T[] };

export function measureCensusContext(
  report: { contexts: Record<string, { hub: Record<string, unknown>; editor: Record<string, unknown>; errors: string[] }> },
  key: string,
  measure: () => Promise<void>,
): Promise<void>;
