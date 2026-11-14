export function isSourceFile(path: string): boolean;
export function pinRevision(pin: { qualifiedBase: string; editorRevision: string }, head: string, check: boolean): string;
export function sourcePaths(previous: string[], current: string[], exists: (path: string) => boolean): string[];
export function sourceRow(path: string, rawBytes: Uint8Array, previous?: { projection?: string }): { path: string; sha256: string; bytes: number; projection?: string };
export function menuCheckEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
