export function isSourceFile(path: string): boolean;
export function pinRevision(pin: { qualifiedBase: string; editorRevision: string }, head: string, check: boolean): string;
export function sourcePaths(previous: string[], current: string[], exists: (path: string) => boolean, configScripts?: string[]): string[];
export function viteConfigScripts(read: (path: string) => string, isFile: (path: string) => boolean): string[];
export function sourceRow(path: string, rawBytes: Uint8Array, previous?: { projection?: string }): { path: string; sha256: string; bytes: number; projection?: string };
export function menuCheckEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
export function recipeSurfaceCheckEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
export function standaloneBuildEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
export function formatBundleBaselineDiff(beforeRaw: string, afterRaw: string): string | null;
export function pruneConsumedAllowancesDocument<T extends { readonly baseCommit: string }>(
  doc: { readonly schemaVersion: 1; readonly allowances?: readonly T[] },
  mergeBase: string,
  isAncestorOfMergeBase: (commit: string) => boolean,
): { nextDocument: { schemaVersion: 1; allowances: T[] }; pruned: T[] };
export const PIN_GROUPS: { readonly generated: readonly string[]; readonly heavy: readonly string[] };
export function parsePinsArgs(argv: readonly string[]): { check: boolean; groups: Array<'generated' | 'heavy'>; reuseDist: string | null };
