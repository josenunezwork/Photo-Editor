export function pipelineFolder(file: string): string | null;
export function referencedFiles(file: string, source: string, root: string): Set<string>;
export function relatedScriptTests(input: { tests: string[]; changed: string[]; sources?: string[]; root: string }): { selected: string[]; reasons: Map<string, string> };
export function pythonImports(file: string, source: string, root: string): string[];
