export const EXCUSED: Readonly<Record<string, string>>;
export function auditGateProblems(
  report: { vulnerabilities?: Record<string, { severity: string }> } | null,
  excused?: Readonly<Record<string, string>>,
): string[];
