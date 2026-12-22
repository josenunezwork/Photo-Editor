import type { FrameSize } from '@/lib/document/canvasFrame';

import { sizeResultFacts, type SizeSource, type SizeUnit } from './sizeDialogModel';

/** What the new size weighs and prints at, under Image Size, Content-Aware Scale and Canvas Size. */
export function SizeFacts({ dpi, size, source, unit }: {
  /** The resolution the size will print at, when the dialog changes it. */
  dpi?: number;
  size: FrameSize;
  source: SizeSource;
  unit?: SizeUnit;
}) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[11px] leading-4">
      {sizeResultFacts(source, size, unit, dpi).map((fact) => (
        <div className="contents" key={fact.label}>
          <dt className="text-secondary">{fact.label}</dt>
          <dd className="numeric text-primary">{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}
