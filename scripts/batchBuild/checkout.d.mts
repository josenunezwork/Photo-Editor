export function checkedOutCommit(root: string): { commit: string; reason?: undefined } | { commit?: undefined; reason: string };
export function refuseUntracked(root: string, files: readonly string[], tsconfigs: readonly string[]): Promise<void>;
