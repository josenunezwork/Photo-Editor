export interface TestGroup {
  id: string;
  always: boolean;
  reason: string;
  testPrefixes: string[];
  testFiles: string[];
  sourcePaths: string[];
}
export const TEST_GROUPS: TestGroup[];
export function classifyUnitTest(file: string): string;
export function pinCheckArgs(env?: Record<string, string | undefined>): string[];
export function bundleBudgetArgs(env?: Record<string, string | undefined>): string[];
export function listFiles(root?: string, folder?: string): string[];
export function assertClassified(files: string[]): void;
export function excludedUnitTests(selected: string[], files: string[]): string[];
export { importedFiles } from './gate/importedFiles.mjs';
export function isInfrastructure(path: string): boolean;
export function parseOptions(argv: string[]): { full: boolean; only?: string; allowConcurrent: boolean; plan: boolean; failFast: boolean; checkJobs: boolean; stopOnRed: boolean };
export function stopsOnRed(options: { full?: boolean; only?: string; stopOnRed?: boolean }, env?: Record<string, string | undefined>): boolean;
export function needsHostedCheck(changed: string[] | null, root?: string): boolean;
export function changedFiles(root?: string, baseRef?: string): string[] | null;
export function planGroups(options: { full?: boolean; only?: string }, changed: string[] | null, dependencies?: Map<string, Set<string>>, manifest?: string | null): (TestGroup & { selected: boolean; selectionReason: string })[];
export function competingJobs(output: string, pid: number): { pid: number; ppid: number; command: string }[];
export function unitGroups(value?: string): string[];

export interface GateStep { name: string; command: string; args: string[]; env: Record<string, string>; needsBuild?: boolean; overlapGroup?: string; after?: string[]; serialGroup?: string; unitFiles?: string[]; unitReport?: string; browser?: boolean; narrowed?: string; deterministic?: boolean; unitChunks?: string[][]; }
export const ARTIFACT_STEPS: string[];
export function artifactImports(root?: string): Set<string>;
export function artifactReason(options: { full?: boolean }, changed: string[] | null, root?: string, imports?: () => Set<string>): string | null;
export function staticSteps(options?: { full: boolean; hosted?: boolean; parallel?: boolean; artifact?: boolean }, scripts?: Record<string, string>): GateStep[];
export const DESKTOP_TRIGGER_PATHS: string[];
export const DESKTOP_INSTALL_HINT: string;
export function desktopSteps(options: { full?: boolean; only?: string }, changed: string[] | null, root?: string, env?: Record<string, string | undefined>): { lines: string[]; steps: GateStep[] };
export function agenticImports(root?: string): Set<string>;
export function agenticReason(options: { full?: boolean }, changed: string[] | null, root?: string, imports?: () => Set<string>): string | null;
export function agenticSteps(options: { full?: boolean; only?: string }, changed: string[] | null, root?: string, imports?: () => Set<string>): { lines: string[]; steps: GateStep[] };
export function heavySteps(options: { full?: boolean; only?: string }): GateStep[];
export function retriesAfterFailure(step: GateStep, code: number, output: string): boolean;
export function failureReasons(output: string, code: number): string[];
export function unitFailureReasons(report: string, expected: string[], root?: string): string[] | null;
export function snapshotHintLines(failures: { reasons: string[] }[]): string[];
export function runSteps(steps: GateStep[], failFast: boolean, execute?: (step: GateStep, signal?: AbortSignal) => Promise<{code: number; output: string; cpuSeconds?: number; idleCores?: number}>, narrow?: (step: GateStep, output: string) => GateStep, options?: { stopOnRed?: boolean; extend?: { group: string; steps: Promise<{ steps: GateStep[]; stop?: string }> } }): Promise<{ results: {name: string; code: number; reasons: string[]; seconds: number}[]; skipped: string[] }>;
export function main(argv?: string[]): Promise<void>;

export const UNIT_GUARDS: string[][];
export const MAX_CHANGED_FILES: number;
export function unitFallback(options: { full?: boolean }, changed: string[] | null, manifest?: string | null): string | null;
export const GATE_SCRIPT_ROOTS: string[];
export function npmScriptReferences(text: string): Set<string>;
export function scriptClosure(scripts: Record<string, string>, seeds: Iterable<string>, readSource?: (file: string) => string): Set<string>;
export function manifestChange(before: string, after: string, references: Iterable<string>, readSource?: (file: string) => string): string | null;
export function invokedScriptReferences(root?: string): Set<string>;
export function packageManifestChange(root?: string, baseRef?: string): string | null;
export function failedUnitFiles(report: string, expected: string[], root?: string): string[] | null;
export function narrowRetry(step: GateStep, output: string, root?: string): GateStep;
export function selectUnitFiles(related: string[], all: string[], changed?: readonly string[]): string[];
export function scriptGroupSelection(selectedGroups: string[], files: string[], changed: string[] | null, wholeGroups: string | null, root?: string): { selected: Set<string>; lines: string[] };
export function discoverUnitFiles(groups: string[], base?: string): string[];
export function scopeLine(scope: string, units: {related: boolean; selected: number; total: number; proven?: boolean}, ran: string[]): string;

export function relatedCoversCorpus(selected: number, total: number): boolean;

export function discoverUnitInventory(groups: string[], base?: string): {file: string; projectName?: string}[];
export function discoverUnitInventoryAsync(groups: string[], base?: string): Promise<{file: string; projectName?: string}[]>;
export const REAL_CATALOGUE_TESTS: string[];
export function realCatalogueTests(files: string[]): string[];
export function unitTimeoutArgs(env?: Record<string, string | undefined>): string[];
export function unitTimeoutEnv(env?: Record<string, string | undefined>): Record<string, string>;
export function layoutLines(options: { failFast?: boolean; only?: string }, capacity: { source: number; process: number; parallel: boolean; configuredProcess?: number; load1?: number }, env?: Record<string, string | undefined>): string[];
export function landerCapacity(capacity: { source: number; process: number; parallel: boolean }, cores: number, load1: number, env?: Record<string, string | undefined>): { source: number; process: number; parallel: boolean; configuredProcess?: number; load1?: number };
export function qualifiedNodeVersion(root?: string): string;
export function findInstalledNode(version: string, options?: { home?: string; probe?: (binary: string) => string | null }): string | null;
export function resolveQualifiedNodeAction(options: {
  currentVersion: string;
  requiredVersion: string;
  env?: NodeJS.ProcessEnv;
  findNode?: (version: string) => string | null;
}): { kind: 'ok' } | { kind: 'reexec'; nodePath: string; pathPrefix: string } | { kind: 'error'; message: string };
