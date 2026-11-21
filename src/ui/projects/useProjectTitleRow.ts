import { useLayoutEffect, useRef, useState } from 'react';

type TitleRowLayout = 'full' | 'stacked';

const TITLE_SPACE = 288;

export function projectTitleRowLayout(available: number, controlsWidth: number): TitleRowLayout {
  return available >= controlsWidth + TITLE_SPACE ? 'full' : 'stacked';
}

export function useProjectTitleRow(hasPhotos: boolean, hasContinue: boolean) {
  const row = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<TitleRowLayout>('full');

  useLayoutEffect(() => {
    const header = row.current;
    const back = header?.firstElementChild;
    const controls = actions.current;
    if (!header || !back || !controls) return;

    const measure = () => {
      const width = (element: Element) => element.getBoundingClientRect().width;
      const gap = parseFloat(getComputedStyle(controls).columnGap) || 0;
      // Measuring each control keeps the one-row threshold stable when the controls wrap.
      const controlsWidth = Array.from(controls.children).reduce((sum, child) => sum + width(child) + gap, width(back) + gap);
      const available = width(header);
      if (available > 0) setLayout(projectTitleRowLayout(available, controlsWidth));
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    observer.observe(back);
    for (const child of controls.children) observer.observe(child);
    return () => observer.disconnect();
  }, [hasContinue, hasPhotos]);

  return { row, title, actions, layout };
}
