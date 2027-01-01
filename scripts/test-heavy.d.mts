export function relatedHeavyTests(input: { tests: string[]; changed: string[]; root?: string }): string[];
export function onlyReportTimeouts(output: string): boolean;
export function failedHeavyFiles(files: string[], report: string, root: string): string[];
export function heavyWorkers(cores: number, memory: number): number;
