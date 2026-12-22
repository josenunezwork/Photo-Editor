export function needsHostedDatabase(changed: readonly string[]): boolean;
export function comparisonBase(input: {
  lastGreen: string | null;
  before: string | undefined;
  isAncestor: (sha: string) => boolean;
}): string;
