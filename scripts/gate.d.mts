export interface TestGroup {
  id: string;
  kind: string;
  always: boolean;
  reason: string;
  testPrefixes: string[];
  testFiles: string[];
  sourcePaths: string[];
  command?: string;
  projects?: string[];
}
export const TEST_GROUPS: TestGroup[];
export const AGENT_SPEC_PATTERN: RegExp;
export const LEGACY_AGENT_SPECS: string[];
export function classifyUnitTest(file: string): string;
export function listFiles(root?: string, folder?: string): string[];
export function assertClassified(files: string[]): void;
export function excludedUnitTests(selected: string[], files: string[]): string[];
export function importedFiles(seeds: string[], root?: string): Set<string>;
export function isInfrastructure(path: string): boolean;
export function parseOptions(argv: string[]): { full: boolean; only?: string; allowConcurrent: boolean; plan: boolean };
export function changedFiles(root?: string, baseRef?: string): string[] | null;
export function planGroups(options: { full?: boolean; only?: string }, changed: string[] | null, dependencies?: Map<string, Set<string>>): (TestGroup & { selected: boolean; selectionReason: string })[];
export function competingJobs(output: string, pid: number): { pid: number; ppid: number; command: string }[];
export function testSteps(groups: string[]): { name: string; command: string; args: string[]; env: Record<string, string> }[];
export function browserWorkers(maximum: number, environment?: Record<string, string | undefined>): number;
export function unitGroups(value?: string): string[];
