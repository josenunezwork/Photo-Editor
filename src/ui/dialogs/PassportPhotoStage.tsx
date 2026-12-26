import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { GripHorizontal } from 'lucide-react';

import {
  orientedDimensions,
  type PassportFramingResult,
  type PassportRule,
  type PassportSheetLayout,
} from '@/lib/export/passportRules';

import { PASSPORT_COPY as COPY } from './passportCopy';

export type PassportStageMode = 'single' | 'sheet';

interface PassportPhotoStageProps {
  readonly mode: PassportStageMode;
  readonly previewUrl: string | null;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly quarterTurns: number;
  readonly straightenDeg: number;
  readonly rule: PassportRule;
  readonly framing: PassportFramingResult;
  readonly sheetLayout: PassportSheetLayout;
  readonly onCommitLine: (line: 'top' | 'chin', cropFrac: number) => void;
  readonly onPanDelta: (deltaUprightPxX: number, deltaUprightPxY: number) => void;
  readonly onNudgeLine: (line: 'top' | 'chin', deltaCropFrac: number) => void;
}

const STAGE_HEIGHT = 384;
const FRAME_MAX_H = 316;
const FRAME_MAX_W = 248;
const SHEET_STAGE_W = 448;
const SHEET_STAGE_H = 340;
const SHEET_PAD = 24;

interface DraggingLine {
  readonly line: 'top' | 'chin';
  readonly frac: number;
}

/** Computes CSS positioning of the rotated source preview inside a `frameW`-wide clipped passport frame. */
function photoTransformStyle(
  sourceWidth: number,
  sourceHeight: number,
  quarterTurns: number,
  straightenDeg: number,
  crop: PassportFramingResult['crop'],
  frameW: number,
): CSSProperties {
  const { width: uprightW, height: uprightH } = orientedDimensions(sourceWidth, sourceHeight, quarterTurns);
  const scale = frameW / Math.max(1, crop.width);
  const centerFrameX = (uprightW / 2 - crop.x) * scale;
  const centerFrameY = (uprightH / 2 - crop.y) * scale;
  const imgW = sourceWidth * scale;
  const imgH = sourceHeight * scale;
  const totalDeg = quarterTurns * 90 + straightenDeg;
  return {
    position: 'absolute',
    left: centerFrameX - imgW / 2,
    top: centerFrameY - imgH / 2,
    width: imgW,
    height: imgH,
    maxWidth: 'none',
    maxHeight: 'none',
    transform: Math.abs(totalDeg) > 1e-4 ? `rotate(${totalDeg.toFixed(3)}deg)` : undefined,
    transformOrigin: 'center center',
    willChange: 'transform',
  };
}

/** Interactive cropped passport preview (with draggable top-of-head & chin lines) and scaled print sheet preview. */
export function PassportPhotoStage({
  framing,
  mode,
  onCommitLine,
  onNudgeLine,
  onPanDelta,
  previewUrl,
  quarterTurns,
  rule,
  sheetLayout,
  sourceHeight,
  sourceWidth,
  straightenDeg,
}: PassportPhotoStageProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [draggingLine, setDraggingLine] = useState<DraggingLine | null>(null);
  const [hoveredLine, setHoveredLine] = useState<'top' | 'chin' | null>(null);
  const [panning, setPanning] = useState(false);
  const panStartRef = useRef<{ readonly clientX: number; readonly clientY: number } | null>(null);

  const aspect = rule.widthMm / rule.heightMm;
  let frameH = FRAME_MAX_H;
  let frameW = frameH * aspect;
  if (frameW > FRAME_MAX_W) {
    frameW = FRAME_MAX_W;
    frameH = frameW / aspect;
  }

  // Cancel any live drag cleanly if the user switches mode or rule mid-gesture.
  useEffect(() => {
    setDraggingLine(null);
    setPanning(false);
    panStartRef.current = null;
  }, [mode, rule.id]);

  const clampLineFrac = useCallback((line: 'top' | 'chin', rawFrac: number) => {
    if (line === 'top') {
      return Math.max(0.02, Math.min(framing.chinLineFrac - 0.08, rawFrac));
    }
    return Math.max(framing.topLineFrac + 0.08, Math.min(0.98, rawFrac));
  }, [framing.chinLineFrac, framing.topLineFrac]);

  const startLineDrag = (line: 'top' | 'chin', event: ReactPointerEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const initial = line === 'top' ? framing.topLineFrac : framing.chinLineFrac;
    setDraggingLine({ line, frac: Math.max(0.02, Math.min(0.98, initial)) });
  };

  const moveLineDrag = (line: 'top' | 'chin', event: ReactPointerEvent<HTMLElement>) => {
    if (!draggingLine || draggingLine.line !== line) return;
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    const rawFrac = (event.clientY - rect.top) / rect.height;
    setDraggingLine({ line, frac: clampLineFrac(line, rawFrac) });
  };

  const endLineDrag = (line: 'top' | 'chin', event: ReactPointerEvent<HTMLElement>) => {
    if (!draggingLine || draggingLine.line !== line) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const finalFrac = draggingLine.frac;
    setDraggingLine(null);
    onCommitLine(line, finalFrac);
  };

  const handleLineKeyDown = (line: 'top' | 'chin', event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const step = event.shiftKey ? 0.02 : 0.005;
    onNudgeLine(line, event.key === 'ArrowUp' ? -step : step);
  };

  const startPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || draggingLine) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    panStartRef.current = { clientX: event.clientX, clientY: event.clientY };
    setPanning(true);
  };

  const movePan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = panStartRef.current;
    if (!start) return;
    const dxScreen = event.clientX - start.clientX;
    const dyScreen = event.clientY - start.clientY;
    panStartRef.current = { clientX: event.clientX, clientY: event.clientY };
    // Moving the photo right shifts the crop window left in photo coordinates.
    const uprightPerScreenPx = framing.crop.width / Math.max(1, frameW);
    onPanDelta(-dxScreen * uprightPerScreenPx, -dyScreen * uprightPerScreenPx);
  };

  const endPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panStartRef.current) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    panStartRef.current = null;
    setPanning(false);
  };

  if (mode === 'sheet') {
    const availW = SHEET_STAGE_W - SHEET_PAD * 2;
    const availH = SHEET_STAGE_H - SHEET_PAD * 2;
    const sheetScale = Math.min(availW / sheetLayout.sheetWidthMm, availH / sheetLayout.sheetHeightMm);
    const sheetW = sheetLayout.sheetWidthMm * sheetScale;
    const sheetH = sheetLayout.sheetHeightMm * sheetScale;

    return (
      <div
        aria-label={COPY.sheetPreviewLabel}
        className="relative grid w-full place-items-center overflow-hidden rounded-floating bg-canvas"
        data-passport-sheet-preview=""
        role="img"
        style={{ height: STAGE_HEIGHT }}
      >
        {sheetLayout.count === 0 ? (
          <div
            className="mx-6 max-w-xs rounded-floating border border-hairline bg-elevated px-4 py-3 text-center text-[12px] leading-5 text-secondary"
            data-passport-sheet-empty=""
          >
            {COPY.sheetTooLarge(sheetLayout.paperName)}
          </div>
        ) : (
          <div
            className="relative overflow-hidden bg-white shadow-floating"
            style={{ width: sheetW, height: sheetH }}
          >
            {previewUrl ? sheetLayout.cells.map((cell, index) => {
              const cellW = cell.widthMm * sheetScale;
              const cellH = cell.heightMm * sheetScale;
              const imgStyle = photoTransformStyle(
                sourceWidth,
                sourceHeight,
                quarterTurns,
                straightenDeg,
                framing.crop,
                cellW,
              );
              return (
                <div
                  data-passport-sheet-cell={index}
                  key={index}
                  style={{
                    position: 'absolute',
                    left: cell.xMm * sheetScale,
                    top: cell.yMm * sheetScale,
                    width: cellW,
                    height: cellH,
                    overflow: 'hidden',
                  }}
                >
                  <img
                    alt=""
                    className="pointer-events-none block select-none"
                    draggable={false}
                    src={previewUrl}
                    style={imgStyle}
                  />
                </div>
              );
            }) : (
              <div className="grid h-full w-full place-items-center bg-elevated text-[11px] text-muted">
                {COPY.preparingPreview}
              </div>
            )}
            {sheetLayout.cutMarks.length > 0 ? (
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 block"
                height={sheetH}
                viewBox={`0 0 ${sheetLayout.sheetWidthMm.toFixed(4)} ${sheetLayout.sheetHeightMm.toFixed(4)}`}
                width={sheetW}
              >
                {sheetLayout.cutMarks.map((mark, index) => (
                  <line
                    key={index}
                    stroke="#6e6e73"
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                    x1={mark.x1}
                    x2={mark.x2}
                    y1={mark.y1}
                    y2={mark.y2}
                  />
                ))}
              </svg>
            ) : null}
          </div>
        )}
      </div>
    );
  }

  const shownTopFrac = draggingLine?.line === 'top' ? draggingLine.frac : framing.topLineFrac;
  const shownChinFrac = draggingLine?.line === 'chin' ? draggingLine.frac : framing.chinLineFrac;
  const clampedTopPx = Math.max(0, Math.min(frameH, shownTopFrac * frameH));
  const clampedChinPx = Math.max(0, Math.min(frameH, shownChinFrac * frameH));
  const shownHeadMm = Math.max(0, (shownChinFrac - shownTopFrac) * rule.heightMm);
  const headInRange = shownHeadMm >= rule.headMinMm - 0.1 && shownHeadMm <= rule.headMaxMm + 0.1;

  const imgStyle = photoTransformStyle(
    sourceWidth,
    sourceHeight,
    quarterTurns,
    straightenDeg,
    framing.crop,
    frameW,
  );

  // Keep both right-side drag pills separated cleanly even on very tight or wide custom crops.
  const minPillGapPx = 28;
  let topPillY = clampedTopPx;
  let chinPillY = clampedChinPx;
  if (chinPillY - topPillY < minPillGapPx) {
    const mid = (topPillY + chinPillY) / 2;
    topPillY = mid - minPillGapPx / 2;
    chinPillY = mid + minPillGapPx / 2;
  }

  const renderFrameLine = (line: 'top' | 'chin', lineY: number) => {
    const active = draggingLine?.line === line || hoveredLine === line;
    const strokeColor = active ? 'var(--door)' : 'var(--canvas-ink)';
    return (
      <div
        aria-hidden="true"
        className="pointer-events-auto absolute inset-x-0 flex cursor-ns-resize items-center"
        data-passport-guide={line}
        onPointerCancel={(event) => endLineDrag(line, event)}
        onPointerDown={(event) => startLineDrag(line, event)}
        onPointerEnter={() => setHoveredLine(line)}
        onPointerLeave={() => setHoveredLine((prev) => (prev === line ? null : prev))}
        onPointerMove={(event) => moveLineDrag(line, event)}
        onPointerUp={(event) => endLineDrag(line, event)}
        style={{ top: lineY - 9, height: 18 }}
      >
        <span
          className="block w-full transition-colors duration-[var(--motion-fast)] motion-reduce:transition-none"
          style={{
            height: active ? 2 : 1.5,
            backgroundColor: strokeColor,
            boxShadow: '0 0 0 1px var(--canvas-ink-casing)',
            opacity: active ? 1 : 0.92,
          }}
        />
      </div>
    );
  };

  const renderPill = (line: 'top' | 'chin', pillY: number, label: string, frac: number) => {
    const active = draggingLine?.line === line || hoveredLine === line;
    return (
      <button
        aria-label={`${label} guide line`}
        aria-valuemax={98}
        aria-valuemin={2}
        aria-valuenow={Math.round(frac * 100)}
        aria-valuetext={`${Math.round(frac * 100)}% from top`}
        className="pointer-events-auto absolute left-0 flex cursor-ns-resize items-center gap-1 whitespace-nowrap rounded-mark border px-2 py-0.5 text-[11px] leading-4 transition-colors duration-[var(--motion-fast)] motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-ask"
        data-passport-handle={line}
        onKeyDown={(event) => handleLineKeyDown(line, event)}
        onPointerCancel={(event) => endLineDrag(line, event)}
        onPointerDown={(event) => startLineDrag(line, event)}
        onPointerEnter={() => setHoveredLine(line)}
        onPointerLeave={() => setHoveredLine((prev) => (prev === line ? null : prev))}
        onPointerMove={(event) => moveLineDrag(line, event)}
        onPointerUp={(event) => endLineDrag(line, event)}
        role="slider"
        style={{
          top: pillY - 12,
          backgroundColor: 'var(--bg-elevated)',
          borderColor: active ? 'var(--door)' : 'var(--hairline-fine)',
          color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
        }}
        type="button"
      >
        <GripHorizontal aria-hidden size={11} style={{ color: active ? 'var(--door)' : 'var(--text-muted)' }} />
        <span>{label}</span>
      </button>
    );
  };

  return (
    <div
      aria-label={COPY.previewLabel}
      className="relative flex w-full items-center justify-center overflow-hidden rounded-floating bg-canvas px-3"
      data-passport-preview=""
      role="group"
      style={{ height: STAGE_HEIGHT }}
    >
      {/* Left-edge millimetre head-height bracket */}
      <div
        aria-hidden="true"
        className="pointer-events-none relative mr-1.5 w-8 shrink-0"
        style={{ height: frameH }}
      >
        <div
          className="absolute right-0 w-2 border-y border-l"
          style={{
            top: clampedTopPx,
            height: Math.max(4, clampedChinPx - clampedTopPx),
            borderColor: headInRange ? 'rgba(255,255,255,0.5)' : 'var(--door)',
          }}
        />
        <span
          className="numeric absolute right-3 -translate-y-1/2 whitespace-nowrap text-[10px] font-medium"
          data-passport-head-mm={shownHeadMm.toFixed(1)}
          style={{
            top: (clampedTopPx + clampedChinPx) / 2,
            color: headInRange ? 'var(--text-on-canvas)' : 'var(--door)',
          }}
        >
          {shownHeadMm.toFixed(1)}
        </span>
      </div>

      {/* Clipped passport photo frame — white matte matches what export writes for transparent portraits */}
      <div className="relative shrink-0" style={{ width: frameW, height: frameH }}>
        <div
          className={`relative overflow-hidden bg-white shadow-floating ${panning ? 'cursor-grabbing' : 'cursor-grab'}`}
          data-passport-frame=""
          onPointerCancel={endPan}
          onPointerDown={startPan}
          onPointerMove={movePan}
          onPointerUp={endPan}
          ref={frameRef}
          style={{
            width: frameW,
            height: frameH,
            boxShadow: 'var(--elevation-floating), 0 0 0 1px rgba(255,255,255,0.16)',
          }}
        >
          {previewUrl ? (
            <img
              alt=""
              className="pointer-events-none block select-none"
              draggable={false}
              src={previewUrl}
              style={imgStyle}
            />
          ) : (
            <div className="grid h-full w-full place-items-center bg-elevated text-[11px] text-muted">
              {COPY.preparingPreview}
            </div>
          )}

          {/* Faint vertical center reference line */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 border-l border-dashed"
            style={{ borderColor: 'rgba(255,255,255,0.28)' }}
          />
        </div>

        {/* Full-width draggable soft guide lines across the photo */}
        {renderFrameLine('top', clampedTopPx)}
        {renderFrameLine('chin', clampedChinPx)}
      </div>

      {/* Right-side keyboard-focusable guide pills, sized to the active labels so the stage stays visually centered */}
      <div className="relative ml-2 shrink-0" style={{ height: frameH }}>
        <div aria-hidden="true" className="invisible pointer-events-none flex select-none flex-col gap-1">
          {[rule.topLineLabel, rule.chinLineLabel].map((label) => (
            <span
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-mark border px-2 py-0.5 text-[11px] leading-4"
              key={label}
            >
              <GripHorizontal size={11} />
              <span>{label}</span>
            </span>
          ))}
        </div>
        {renderPill('top', topPillY, rule.topLineLabel, shownTopFrac)}
        {renderPill('chin', chinPillY, rule.chinLineLabel, shownChinFrac)}
      </div>
    </div>
  );
}
