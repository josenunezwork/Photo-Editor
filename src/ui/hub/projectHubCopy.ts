import { countNoun, countText } from '@/lib/shell/copyFormat';

/** The project page's words that are needed before the page itself has loaded. The rest is in `projectsSectionCopy`. */
export const PROJECT_HUB_COPY = {
  loading: 'Loading projects…',
  loadingLong: 'Still reading your projects on this device.',
  importFolderFailed: 'The folder could not be read. Your files are unchanged. Check that you can access the folder and try again.',
  /**
   * The toolbar count, of the set the pane actually shows.
   *
   * It used to print `projects.length` unconditionally, in the same row as the
   * colour chips that narrow the grid beneath it — "12 projects" over two cards,
   * or over "No projects match the red color tag." — and it excluded the cloud
   * cards the pane renders, so a signed-in user on a new device read "0 projects"
   * above five of them. The bar sits beside the rail's own "Projects" item and
   * the page title, so it carries the numbers alone ("30", "12 of 30").
   */
  projectCountLabel: (shown: number, total: number, cloud: number): string => {
    const base = shown === total ? countText(total) : `${countText(shown)} of ${countText(total)}`;
    return cloud > 0 ? `${base} · ${countText(cloud)} in cloud` : base;
  },
  /** The top bar shows `projectCountLabel`'s bare numbers; a screen reader still hears the words ("30 projects", "12 of 30 projects", "30 projects · 5 in cloud"). */
  projectCountSpoken: (label: string): string => {
    const match = /^([\d,]+)(?: of ([\d,]+))?((?: · .*)?)$/.exec(label);
    if (!match) return label;
    const total = Number((match[2] ?? match[1]!).replaceAll(',', ''));
    const head = match[2] === undefined ? countNoun(total, 'project') : `${match[1]!} of ${countNoun(total, 'project')}`;
    return `${head}${match[3]!}`;
  },
} as const;
