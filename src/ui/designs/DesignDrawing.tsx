import { useId, useMemo } from 'react';
import type { LaidOutDesign, LaidOutDesignFrame, LaidOutDesignText } from '@/lib/design/designCatalog';
import { measureTextEditingLayout } from '@/lib/text/textFrame';
import { svgPathData } from '@/lib/vector/svgPathData';
import { designSamplePhotoUrl } from './designSamplePhotos';

export interface DesignFramePhotoOverride { readonly url: string | null; readonly name: string }

function DesignTextSvg({ clipId, entry: { text } }: { readonly clipId: string; readonly entry: LaidOutDesignText }) {
  const layout = useMemo(() => measureTextEditingLayout(text), [text]), clip = Boolean(text.boxWidth && text.boxHeight && text.overflow !== 'visible');
  return (
    <g clipPath={clip ? `url(#${clipId})` : undefined}>
      {clip ? <defs><clipPath id={clipId}><rect height={text.boxHeight} width={text.boxWidth} x={text.x} y={text.y} /></clipPath></defs> : null}
      {layout.editingLines.slice(0, layout.maxLines).map((line, li) => line.fragments.map((frag, fi) => (
        <text direction={line.rightToLeft ? 'rtl' : undefined} fill={frag.style.color} fontFamily={frag.style.fontFamily} fontSize={frag.style.fontSize} fontStyle={frag.style.italic ? 'italic' : 'normal'} fontWeight={frag.style.fontWeight} key={`${li.toString()}-${fi.toString()}`} letterSpacing={frag.style.letterSpacing || undefined} textAnchor={line.rightToLeft ? 'end' : 'start'} x={line.left + frag.x} xmlSpace="preserve" y={layout.anchorY + line.baseline - frag.style.baselineShift}>{frag.text}</text>
      )))}
    </g>
  );
}

/** Device-drawn SVG preview driven from the same `LaidOutDesign`, `svgPathData` and text layout engine as the canvas. */
export function DesignDrawing({ className, design, fallbackInk = '#5f5e5a', frameGround = '#e6e2dc', highlightedFrame = null, onFrameClick, photoOverrides }: {
  readonly className?: string; readonly design: LaidOutDesign; readonly frameGround?: string; readonly fallbackInk?: string;
  readonly photoOverrides?: Readonly<Record<number, DesignFramePhotoOverride | undefined>>;
  readonly onFrameClick?: (frame: LaidOutDesignFrame) => void; readonly highlightedFrame?: number | null;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return (
    <svg aria-hidden={onFrameClick ? undefined : true} className={className ?? 'block h-full w-full'} viewBox={`0 0 ${design.width.toString()} ${design.height.toString()}`}>
      {design.shapes.map(({ shape }, index) => {
        const d = svgPathData(shape.path), clipId = `${uid}-s-${index.toString()}`;
        return shape.stroke.enabled && !shape.fill.enabled
          ? <g key={clipId}><defs><clipPath id={clipId}><path d={d} /></clipPath></defs><path clipPath={`url(#${clipId})`} d={d} fill="none" stroke={shape.stroke.color} strokeWidth={shape.stroke.width * 2} /></g>
          : <path d={d} fill={shape.fill.enabled ? shape.fill.color : 'none'} key={clipId} stroke={shape.stroke.enabled ? shape.stroke.color : 'none'} strokeWidth={shape.stroke.enabled ? shape.stroke.width : 0} />;
      })}
      {design.frames.map((frame) => {
        const d = svgPathData(frame.path), clipId = `${uid}-f-${frame.index.toString()}`, override = photoOverrides?.[frame.index];
        const url = override ? override.url : designSamplePhotoUrl(frame.sampleKey);
        const label = override && override.name.length > 26 ? `${override.name.slice(0, 23)}…` : override?.name;
        return (
          <g className={onFrameClick ? 'cursor-pointer' : undefined} data-design-frame={frame.index} key={clipId} onClick={onFrameClick ? () => onFrameClick(frame) : undefined}>
            <defs><clipPath id={clipId}><path d={d} /></clipPath></defs>
            <path d={d} fill={frameGround} />
            {url ? <image clipPath={`url(#${clipId})`} height={frame.box.h} href={url} preserveAspectRatio="xMidYMid slice" width={frame.box.w} x={frame.box.x} y={frame.box.y} />
              : label ? <text clipPath={`url(#${clipId})`} dominantBaseline="central" fill={fallbackInk} fontFamily="Inter, system-ui, sans-serif" fontSize={Math.max(24, Math.round(Math.min(frame.box.w, frame.box.h) * 0.065))} fontWeight={500} textAnchor="middle" x={frame.box.x + frame.box.w / 2} y={frame.box.y + frame.box.h / 2}>{label}</text> : null}
            {highlightedFrame === frame.index ? (() => {
              const sw = Math.max(8, Math.round(Math.min(design.width, design.height) * 0.012));
              return (
                <>
                  <path clipPath={`url(#${clipId})`} d={d} fill="none" stroke="rgba(0,0,0,0.6)" strokeWidth={sw + Math.max(4, Math.round(sw * 0.35))} />
                  <path clipPath={`url(#${clipId})`} d={d} fill="none" stroke="#ffffff" strokeWidth={sw} />
                </>
              );
            })() : null}
          </g>
        );
      })}
      {design.texts.map((entry, index) => <DesignTextSvg clipId={`${uid}-t-${index.toString()}`} entry={entry} key={index} />)}
    </svg>
  );
}
