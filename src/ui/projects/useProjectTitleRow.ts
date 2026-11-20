import { useLayoutEffect, useRef, useState } from 'react';

type TitleRowLayout = 'full' | 'continue-in-options' | 'icon-import';

export function projectTitleRowLayout(
  available: number, withAddLabel: number, continueWithGap: number,
): TitleRowLayout {
  if (available >= withAddLabel + continueWithGap) return 'full';
  return available >= withAddLabel ? 'continue-in-options' : 'icon-import';
}

export function useProjectTitleRow(hasPhotos: boolean, hasContinue = hasPhotos) {
  const row = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const addLabel = useRef<HTMLSpanElement>(null);
  const continueButton = useRef<HTMLButtonElement>(null);
  const [layout, setLayout] = useState<TitleRowLayout>('full');

  useLayoutEffect(() => {
    const header = row.current;
    const name = title.current;
    const label = addLabel.current;
    const add = label?.parentElement;
    const continueControl = continueButton.current;
    if (!header || !name || !label || !add) return;

    const measure = () => {
      const width = (element: Element) => element.getBoundingClientRect().width;
      const gap = parseFloat(getComputedStyle(header).columnGap);
      const fixedControls = Array.from(header.children).filter(child => child !== name && child !== continueControl);
      // Reserve the title's minimum and all label widths even when the optional controls are out of flow.
      const addLabelWidth = getComputedStyle(label).position === 'absolute'
        ? width(label) + parseFloat(getComputedStyle(add).columnGap) : 0;
      const withAddLabel = fixedControls.reduce((sum, child) => sum + width(child), addLabelWidth)
        + parseFloat(getComputedStyle(name).minWidth) + fixedControls.length * gap;
      const available = width(header);
      if (available > 0 && Number.isFinite(withAddLabel)) {
        setLayout(projectTitleRowLayout(available, withAddLabel, continueControl ? width(continueControl) + gap : 0));
      }
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    for (const child of header.children) observer.observe(child);
    observer.observe(label);
    return () => observer.disconnect();
  }, [hasContinue, hasPhotos]);

  return { row, title, addLabel, continueButton, layout };
}
