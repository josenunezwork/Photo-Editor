import { useLayoutEffect, useRef, useState } from 'react';

/** `folded`: still one row, with Export Photos… in the project's ⋯ menu instead of beside Looks…. */
type TitleRowLayout = 'full' | 'folded' | 'stacked';
/** `compact` keeps the grid tools on one row beside an open Ask panel; `stacked` gives them their own row. */
export type ProjectGridToolsLayout = 'roomy' | 'compact' | 'stacked';

const TITLE_SPACE = 288;
/** What the find, filter, sort and select row needs before it wraps, with the shortest roomy search box. */
const ROOMY_TOOLS_WIDTH = 960;

/** `controlsWidth` counts every control, the foldable one included; `foldableWidth` is that one with its gap. */
export function projectTitleRowLayout(available: number, controlsWidth: number, foldableWidth = 0): TitleRowLayout {
  if (available >= controlsWidth + TITLE_SPACE) return 'full';
  return foldableWidth > 0 && available >= controlsWidth - foldableWidth + TITLE_SPACE ? 'folded' : 'stacked';
}

export function useProjectTitleRow(hasPhotos: boolean, hasContinue: boolean) {
  const row = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<TitleRowLayout>('full');
  const [narrow, setNarrow] = useState(false);
  /** The foldable control's width the last time it was drawn, so the row knows when there is room for it again. */
  const foldableWidth = useRef(0);

  useLayoutEffect(() => {
    const header = row.current;
    const back = header?.firstElementChild;
    const controls = actions.current;
    if (!header || !back || !controls) return;

    const measure = () => {
      const width = (element: Element) => element.getBoundingClientRect().width;
      const gap = parseFloat(getComputedStyle(controls).columnGap) || 0;
      // Measuring each control keeps the one-row threshold stable when the controls wrap.
      const drawnWidth = Array.from(controls.children).reduce((sum, child) => sum + width(child) + gap, width(back) + gap);
      const foldable = controls.querySelector('[data-project-title-foldable]');
      if (foldable) foldableWidth.current = width(foldable) + gap;
      const controlsWidth = drawnWidth + (foldable ? 0 : foldableWidth.current);
      const available = width(header);
      if (available > 0) setLayout(projectTitleRowLayout(available, controlsWidth, foldableWidth.current));
      if (available > 0) setNarrow(available < ROOMY_TOOLS_WIDTH);
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    observer.observe(back);
    for (const child of controls.children) observer.observe(child);
    return () => observer.disconnect();
  }, [hasContinue, hasPhotos, layout]);

  const tools: ProjectGridToolsLayout = layout === 'stacked' ? 'stacked' : narrow ? 'compact' : 'roomy';
  return { row, title, actions, layout, tools };
}
