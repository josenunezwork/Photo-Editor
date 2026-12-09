export const BUILD_STAMP: string;
export function buildEnvironment(env: Record<string, string | undefined>): Record<string, string>;
export function viteConfigImports(root: string): string[];
export function buildInputDigest(root: string, extra?: string[]): string;
export function distDigest(dist: string): string;
export function writeBuildStamp(root: string, stamp: { inputs: string; dist: string; env: Record<string, string> }): void;
export function distReuseRefusal(root: string, dir: string, env: Record<string, string | undefined>, extra?: string[]): string | null;
