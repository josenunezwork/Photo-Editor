export function adrTitle(text: string): string | null;
export function adrSlug(title: string, max?: number): string;
export function adrRecords(root: string): Array<{ id: string; file: string; title: string }>;
export function adrIndex(root: string, words?: readonly string[]): string[];
export function promoteAdrDrafts(root: string, day?: string): Array<{ draft: string; file: string }>;
