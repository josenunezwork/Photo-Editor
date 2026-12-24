import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { inlineTextEditorKeyHint, inlineTextStripCopy } from '@/ui/canvas/textEditCopy';
import { BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';

/** Clear of the handles on the frame's bottom edge. */
const FRAME_GAP_PX = 14;
const EDGE_GAP_PX = 6;

interface Props {
  /** The frame round the text, in canvas pixels. */
  readonly bounds: { readonly bottom: number; readonly left: number; readonly top: number } | null;
  readonly boxControlsRef: RefObject<HTMLSpanElement>;
  readonly canvas: { readonly height: number; readonly width: number };
  readonly onApply: () => void;
  readonly onCancel: () => void;
}

/** What ends a text edit, beside the text. It steps aside while the frame is dragged. */
export function InlineTextStrip({ bounds, boxControlsRef, canvas, onApply, onCancel }: Props) {
  const stripRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ height: 36, width: 230 });
  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip) return undefined;
    const measure = () => {
      const { offsetHeight: height, offsetWidth: width } = strip;
      if (width > 0 && height > 0) setSize(current => (current.width === width && current.height === height ? current : { height, width }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, []);
  const within = (value: number, room: number) => Math.max(EDGE_GAP_PX, Math.min(Math.max(EDGE_GAP_PX, room - EDGE_GAP_PX), value));
  const below = bounds ? bounds.bottom + FRAME_GAP_PX : 0;
  const top = bounds && below + size.height > canvas.height - EDGE_GAP_PX ? bounds.top - size.height - FRAME_GAP_PX : below;
  return <div className="absolute [[data-frame-held]_&]:pointer-events-none [[data-frame-held]_&]:opacity-0" ref={stripRef}
    style={{ left: Math.round(within(bounds?.left ?? 0, canvas.width - size.width)), top: Math.round(within(top, canvas.height - size.height)) }}>
    <div aria-label={inlineTextStripCopy.label} role="group"
      className="floating-material flex w-max animate-slide-up-fade items-center gap-3 whitespace-nowrap p-1 pl-2.5 shadow-xl shadow-black/25 ring-1 ring-inset ring-border motion-reduce:animate-none">
      <span className="text-[11px] text-secondary">{inlineTextEditorKeyHint}</span>
      {/* The box controls sit before Cancel, so Apply is always the last thing in the strip. */}
      <span className="flex items-center gap-1.5">
        <span className="contents" ref={boxControlsRef} />
        <button className={BUTTON_SECONDARY + ' [@media(pointer:coarse)]:min-h-11'} onClick={onCancel} type="button">{inlineTextStripCopy.cancel}</button>
        <button className={BUTTON_PRIMARY + ' [@media(pointer:coarse)]:min-h-11'} onClick={onApply} type="button">{inlineTextStripCopy.apply}</button>
      </span>
    </div>
  </div>;
}
