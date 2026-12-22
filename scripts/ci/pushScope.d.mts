export function needsHostedDatabase(changed: readonly string[]): boolean;
export function comparisonBase(input: {
  greens: readonly string[];
  before: string | undefined;
  distance: (sha: string) => number | null;
}): string;
