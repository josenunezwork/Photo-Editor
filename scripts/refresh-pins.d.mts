export function viteConfigScripts(read: (path: string) => string, isFile: (path: string) => boolean): string[];
export function findEditorSourceListProblems(list: unknown, read: (path: string) => string, isFile: (path: string) => boolean): string[];
export function smallEditorSourceList(list: unknown): unknown;
export function checkEditorSourceList(root: string): string[];
export function recipeSurfaceCheckEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
export const PIN_GROUPS: { readonly generated: readonly string[]; readonly heavy: readonly string[] };
export function parsePinsArgs(argv: readonly string[]): { check: boolean; groups: Array<'generated' | 'heavy'>; reuseDist: string | null };
