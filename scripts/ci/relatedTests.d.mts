export const RELATED_FILE_LIMIT: number;
export function planRelatedTests(input: { changed: string[]; files?: string[]; root?: string }): { selected: string[]; notes: string[] };
