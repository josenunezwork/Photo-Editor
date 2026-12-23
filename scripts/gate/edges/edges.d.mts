export type ImportKind = 'value' | 'dynamic' | 'type';
export interface Problem { rule: 'imports' | 'network' | 'size'; line: number; message: string }
export interface Records {
  imports: Map<string, Map<string, ImportKind>>;
  network: Map<string, { uses: Set<string>; gate: string; reason: string }>;
  size: Map<string, number>;
}
export interface Found { imports: Map<string, { kind: ImportKind; line: number }>; network: Map<string, number>; lines: number }
export const SIZE_LIMIT: number;
export const SIZE_ALLOWANCE: number;
export const SIZE_SLACK: number;
export function isChecked(file: string): boolean;
export function layerOf(file: string): string | null;
export function wrongWay(from: string, to: string): string | null;
export function inspect(file: string, text: string, root?: string): Found;
export function problemsOf(file: string, found: Found, records: Records): Problem[];
export function readRecords(dir?: string): Records;
export function main(argv: string[]): number;
