import { useLayoutEffect, useRef } from 'react';

import { colorContrast, readableTextFilter } from '@/lib/text/readableText';
import { paintText } from '@/lib/text/text';
import type { SetPart } from '@/lib/text/wordsOnPhoto/setWords';

/** Room for what hangs out of the box round a line, in letter sizes: tails, accents and slanted ends. */
const OVERHANG = 0.6;

/** Letters at least this light stand out more from their ground in the photo than on a page, as WCAG contrast against black. */
const LIGHT_LETTERS = 9;

function PartDrawing({ part, scale }: { readonly part: SetPart; readonly scale: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { box, readable, text } = part;
  const room = text.fontSize * OVERHANG;
  const left = box.x - room, top = box.y - room, width = box.w + room * 2, height = box.h + room * 2;
  useLayoutEffect(() => {
    const canvas = canvasRef.current, context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    // Never finer than the photo, and bounded so a 24 MP photo never allocates huge preview canvases on every drag tick.
    const rawFine = Math.min(1, scale * window.devicePixelRatio);
    const fine = Math.min(rawFine, 2048 / Math.max(1, width, height));
    canvas.width = Math.max(1, Math.round(width * fine));
    canvas.height = Math.max(1, Math.round(height * fine));
    context.scale(canvas.width / width, canvas.height / height);
    context.translate(-left, -top);
    paintText(context, text);
    // A photo is mixed in linear light, where the edges of light letters come out fuller: once more gives them that weight here.
    if (colorContrast(text.color, '#000000') >= LIGHT_LETTERS) paintText(context, text);
  }, [height, left, scale, text, top, width]);
  return (
    <canvas
      className="pointer-events-none absolute max-w-none"
      ref={canvasRef}
      style={{ filter: readableTextFilter(text, readable, scale), height: height * scale, left: left * scale, top: top * scale, width: width * scale }}
    />
  );
}

/** The words as their text layers will draw them, on whatever holds them: `scale` of its pixels to one of the photo's. */
export function WordsDrawing({ parts, scale }: { readonly parts: readonly SetPart[]; readonly scale: number }) {
  return <>{parts.map((part) => <PartDrawing key={part.part} part={part} scale={scale} />)}</>;
}
