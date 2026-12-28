/** The pages of `docs/manual/`, as they are in this version of the app: read here, nothing is fetched from an address. */
const files = import.meta.glob<string>('/docs/manual/*.md', { eager: true, query: '?raw', import: 'default' });

export interface ManualPage { readonly id: string; readonly title: string; readonly about: string; readonly text: string }
export interface ManualGroup { readonly title: string; readonly pages: readonly ManualPage[] }

const textOf = (id: string): string | undefined => files[`/docs/manual/${id}.md`];

/** The groups of the manual's own first page (README.md), so that a new page needs its row only there. */
export function readManualGroups(index: string, read: (id: string) => string | undefined): readonly ManualGroup[] {
  return index.split(/^## /mu).slice(1).flatMap((part) => {
    const pages = [...part.matchAll(/^\| \[([^\]]+)\]\(([a-z-]+)\.md\) \| (.+?) \|$/gmu)].flatMap(([, title, id, about]) => {
      const text = read(id!);
      return text === undefined ? [] : [{ id: id!, title: title!, about: about!, text }];
    });
    return pages.length > 0 ? [{ title: part.split('\n', 1)[0]!.trim(), pages }] : [];
  });
}

export const MANUAL_GROUPS = readManualGroups(textOf('README') ?? '', textOf);
export const MANUAL_PAGES = MANUAL_GROUPS.flatMap(({ pages }) => pages);
