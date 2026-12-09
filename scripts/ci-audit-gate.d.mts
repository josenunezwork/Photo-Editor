export const EXCUSED: Readonly<Record<string, string>>;
export interface AuditAdvisory { url?: string; severity?: string; title?: string }
export interface AuditVulnerability { severity: string; via?: Array<string | AuditAdvisory> }
export function auditGateProblems(
  report: { vulnerabilities?: Record<string, AuditVulnerability> } | null,
  excused?: Readonly<Record<string, string>>,
): string[];
