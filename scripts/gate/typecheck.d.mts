export const PROJECTS: Readonly<Record<string, readonly string[]>>;
export const GROUPS: Readonly<Record<string, readonly string[]>>;
export const TSC_ONLY_PROJECTS: ReadonlySet<string>;
export const TSC_ENV: string;
export const TSGO_ENV: string;
export function expandProjects(names: readonly string[]): string[];
export function chooseCompiler(input: { project: string; env?: NodeJS.ProcessEnv; tsgoAvailable: boolean }): { compiler: 'tsgo' | 'tsc'; reason: string };
export function compilerBinary(root: string, compiler: 'tsgo' | 'tsc'): string;
export function runTypecheck(options: {
  root: string;
  projects: readonly string[];
  env?: NodeJS.ProcessEnv;
  exists?: (path: string) => boolean;
  run?: (binary: string, args: readonly string[], cwd: string) => number;
  log?: (line: string) => void;
}): { status: number; runs: { project: string; compiler: 'tsgo' | 'tsc'; reason: string; status: number }[] };
export const DEPENDS: Readonly<Record<string, readonly string[]>>;
export const SERIAL_ENV: string;
export function runMode(env: NodeJS.ProcessEnv): 'serial' | 'parallel';
export function runTypecheckParallel(options: {
  root: string;
  projects: readonly string[];
  env?: NodeJS.ProcessEnv;
  exists?: (path: string) => boolean;
  start?: (binary: string, args: readonly string[], cwd: string) => Promise<{ status: number; output: string }>;
  log?: (line: string) => void;
  write?: (text: string) => void;
}): Promise<{ status: number; runs: { project: string; compiler: 'tsgo' | 'tsc'; reason: string; status: number }[] }>;
