type Environment = Readonly<Record<string, string | undefined>>;
export const BUILDS_FOLDER: string;
export function writeManifest(build: { root: string; folder: string; inputs: Iterable<string>; absent?: Iterable<string>; environmentNames?: Iterable<string>; startedMs: number; env: Environment }): void;
export function staleReason(root: string, folder: string, env: Environment): string | null;
export function buildFolders(root: string): string[];
export function markRunning(folder: string): boolean;
export function unmarkRunning(folder: string): void;
export function pruneBuilds(root: string): void;
