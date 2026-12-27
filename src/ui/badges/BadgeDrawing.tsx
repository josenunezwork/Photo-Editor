import { useId } from 'react';

import { paragraphRunsRightToLeft } from '@/lib/text/text';
import type { VectorPath } from '@/model/VectorContent';
import { wordsBaseline } from '@/state/textInShape';

import type { LaidOutBadge } from './makeBadge';

function pathData({ subpaths }: VectorPath): string {
  const at = (x: number, y: number) => `${x.toFixed(2)} ${y.toFixed(2)}`;
  return subpaths.map(({ anchors }) => anchors.map((anchor, index) => {
    const before = anchors[(index + anchors.length - 1) % anchors.length]!;
    const curve = before.hOut || anchor.hIn;
    const from = before.hOut ?? before, to = anchor.hIn ?? anchor;
    return index === 0 ? `M${at(anchor.x, anchor.y)}` : `${curve ? `C${at(from.x, from.y)} ${at(to.x, to.y)} ` : 'L'}${at(anchor.x, anchor.y)}`;
  }).join('') + (() => {
    const last = anchors.at(-1)!, first = anchors[0]!;
    const from = last.hOut ?? last, to = first.hIn ?? first;
    return last.hOut || first.hIn ? `C${at(from.x, from.y)} ${at(to.x, to.y)} ${at(first.x, first.y)}Z` : 'Z';
  })()).join('');
}

/** A laid-out badge in SVG, as the photo will show it. */
export function BadgeDrawing({ badge: { seat, shape, text } }: { badge: LaidOutBadge }) {
  const clip = useId();
  const d = pathData(shape.path);
  return (
    <>
      {shape.stroke.enabled ? (
        // An outline lies inside its shape, which SVG only has as a clipped line of twice the width.
        <>
          <clipPath id={clip}><path d={d} /></clipPath>
          <path clipPath={`url(#${clip})`} d={d} fill="none" stroke={shape.stroke.color} strokeWidth={shape.stroke.width * 2} />
        </>
      ) : <path d={d} fill={shape.fill.color} />}
      <text
        direction={paragraphRunsRightToLeft(text.content) ? 'rtl' : undefined}
        fill={text.color} fontFamily={text.fontFamily} fontSize={text.fontSize} fontWeight={text.fontWeight} textAnchor="middle"
        transform={`rotate(${(seat.angle * 180 / Math.PI).toString()} ${seat.center.x.toString()} ${seat.center.y.toString()})`}
        x={text.x} y={wordsBaseline(text)}
      >
        {text.content}
      </text>
    </>
  );
}
