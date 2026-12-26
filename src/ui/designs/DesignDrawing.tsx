import { useId, useMemo } from 'react';

import type { LaidOutDesign, LaidOutDesignFrame, LaidOutDesignText } from '@/lib/design/designCatalog';
import { measureTextEditingLayout } from '@/lib/text/textFrame';
import { svgPathData } from '@/lib/vector/svgPathData';

import { designSamplePhotoUrl } from './designSamplePhotos';

export interface DesignFramePhotoOverride {
  /** Preview URL when browser-renderable, or `null` when showing the filename fallback. */
  readonly url: string | null;
  readonly name: string;
}

function DesignTextSvg({ clipId, entry }: { readonly clipId: string; readonly entry: LaidOutDesignText }) {
  const { text } = entry;
  const layout = useMemo(() => measureTextEditingLayout(text), [text]);
  const lines = layout.editingLines.slice(0, layout.maxLines);
  const clip = Boolean(text.boxWidth && text.boxHeight && text.overflow !== 'visible');
  return (
    <g clipPath={clip ? `url(#${clipId})` : undefined}>
      {clip ? (
        <defs>
          <clipPath id={clipId}>
            <rect height={text.boxHeight} width={text.boxWidth} x={text.x} y={text.y} />
          </clipPath>
        </defs>
      ) : null}
      {lines.map((line, lineIndex) => {
        const baselineY = layout.anchorY + line.baseline;
        return line.fragments.map((fragment, fragIndex) => (
          <text
            fill={fragment.style.color}
            fontFamily={fragment.style.fontFamily}
            fontSize={fragment.style.fontSize}
            fontStyle={fragment.style.italic ? 'italic' : 'normal'}
            fontWeight={fragment.style.fontWeight}
            key={`${lineIndex.toString()}-${fragIndex.toString()}`}
            letterSpacing={fragment.style.letterSpacing || undefined}
            textAnchor="start"
            x={line.left + fragment.x}
            y={baselineY - fragment.style.baselineShift}
          >
            {fragment.text}
          </text>
        ));
      })}
    </g>
  );
}

export interface DesignDrawingProps {
  readonly className?: string;
  readonly design: LaidOutDesign;
  readonly frameGround?: string;
  readonly fallbackInk?: string;
  /** Optional photo overrides by frame index; `url: null` renders a clean filename fallback inside the frame. */
  readonly photoOverrides?: Readonly<Record<number, DesignFramePhotoOverride | undefined>>;
  /** Optional click handler on a photo frame in the interactive preview. */
  readonly onFrameClick?: (frame: LaidOutDesignFrame) => void;
  readonly highlightedFrame?: number | null;
}

function shortLabel(name: string): string {
  return name.length > 26 ? `${name.slice(0, 23)}…` : name;
}

/**
 * Pure device-drawn vector + photo + auto-fit text rendering of a design.
 * Driven from the exact same `LaidOutDesign`, `svgPathData` and `measureTextEditingLayout` engine as the live canvas.
 */
export function DesignDrawing({
  className,
  design,
  fallbackInk = '#5f5e5a',
  frameGround = '#e6e2dc',
  highlightedFrame = null,
  onFrameClick,
  photoOverrides,
}: DesignDrawingProps) {
  const uid = useId();
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '');

  return (
    <svg
      aria-hidden={onFrameClick ? undefined : true}
      className={className ?? 'block h-full w-full'}
      viewBox={`0 0 ${design.width.toString()} ${design.height.toString()}`}
    >
      {design.shapes.map((entry, index) => {
        const d = svgPathData(entry.shape.path);
        const clipId = `${safeUid}-s-${index.toString()}`;
        if (entry.shape.stroke.enabled && !entry.shape.fill.enabled) {
          return (
            <g key={`shape-${index.toString()}`}>
              <defs><clipPath id={clipId}><path d={d} /></clipPath></defs>
              <path
                clipPath={`url(#${clipId})`}
                d={d}
                fill="none"
                stroke={entry.shape.stroke.color}
                strokeWidth={entry.shape.stroke.width * 2}
              />
            </g>
          );
        }
        return (
          <path
            d={d}
            fill={entry.shape.fill.enabled ? entry.shape.fill.color : 'none'}
            key={`shape-${index.toString()}`}
            stroke={entry.shape.stroke.enabled ? entry.shape.stroke.color : 'none'}
            strokeWidth={entry.shape.stroke.enabled ? entry.shape.stroke.width : 0}
          />
        );
      })}

      {design.frames.map((frame) => {
        const d = svgPathData(frame.path);
        const clipId = `${safeUid}-f-${frame.index.toString()}`;
        const override = photoOverrides?.[frame.index];
        const url = override ? override.url : designSamplePhotoUrl(frame.sampleKey);
        const active = highlightedFrame === frame.index;
        const labelSize = Math.max(24, Math.round(Math.min(frame.box.w, frame.box.h) * 0.065));
        return (
          <g
            className={onFrameClick ? 'cursor-pointer' : undefined}
            data-design-frame={frame.index}
            key={`frame-${frame.index.toString()}`}
            onClick={onFrameClick ? () => onFrameClick(frame) : undefined}
          >
            <defs><clipPath id={clipId}><path d={d} /></clipPath></defs>
            <path d={d} fill={frameGround} />
            {url ? (
              <image
                clipPath={`url(#${clipId})`}
                height={frame.box.h}
                href={url}
                preserveAspectRatio="xMidYMid slice"
                width={frame.box.w}
                x={frame.box.x}
                y={frame.box.y}
              />
            ) : override ? (
              <text
                clipPath={`url(#${clipId})`}
                dominantBaseline="central"
                fill={fallbackInk}
                fontFamily="Inter, system-ui, sans-serif"
                fontSize={labelSize}
                fontWeight={500}
                textAnchor="middle"
                x={frame.box.x + frame.box.w / 2}
                y={frame.box.y + frame.box.h / 2}
              >
                {shortLabel(override.name)}
              </text>
            ) : null}
            {active ? (
              <path
                clipPath={`url(#${clipId})`}
                d={d}
                fill="none"
                stroke="var(--accent, #e05a3a)"
                strokeWidth={Math.max(8, Math.round(Math.min(design.width, design.height) * 0.012))}
              />
            ) : null}
          </g>
        );
      })}

      {design.texts.map((entry, index) => (
        <DesignTextSvg clipId={`${safeUid}-t-${index.toString()}`} entry={entry} key={`text-${index.toString()}`} />
      ))}
    </svg>
  );
}
