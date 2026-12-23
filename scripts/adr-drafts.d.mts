export function adrTitle(text: string): string | null;
export function adrSlug(title: string, max?: number): string;
export function syncAdrIndex(root: string): { indexed: string[]; duplicates: string[] };
export function promoteAdrDrafts(root: string): {
  promoted: Array<{ draft: string; file: string; number: string }>;
  indexed: string[];
  duplicates: string[];
};
