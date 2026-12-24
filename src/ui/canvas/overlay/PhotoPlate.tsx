import type { CSSProperties, Ref } from 'react';

import { readoutParts } from '@/ui/canvas/canvasHudText';
import { READOUT } from '@/ui/canvas/overlay/markPainters';

/** `drawReadout`'s plate as an element, for a readout that is not painted with the overlay. */
export function PhotoPlate({ className = '', hint, plateRef, style, text, ...data }: {
  className?: string;
  /** What a hand could do here, said more quietly than the measurement. */
  hint?: string;
  plateRef?: Ref<HTMLDivElement>;
  style?: CSSProperties;
  text: string;
  [data: `data-${string}`]: string | undefined;
}) {
  return (
    <div
      aria-hidden="true"
      className={'numeric pointer-events-none absolute select-none whitespace-pre ' + className}
      ref={plateRef}
      style={{
        background: READOUT.fill, borderRadius: READOUT.radius, boxShadow: `inset 0 0 0 1px ${READOUT.edge}`, color: READOUT.text,
        font: READOUT.font, height: READOUT.height, lineHeight: `${READOUT.height.toString()}px`, padding: `0 ${READOUT.padX.toString()}px`, ...style,
      }}
      {...data}
    >
      {readoutParts(text).map((part, index) => <span key={index} style={part.quiet ? { color: READOUT.quietText } : undefined}>{part.text}</span>)}
      {hint ? <span style={{ color: READOUT.quietText }}>{'  ' + hint}</span> : null}
    </div>
  );
}
