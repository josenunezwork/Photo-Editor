import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { PRINT_PAPER_PROFILES } from '@/lib/export/printPaperProof';
import {
  sheetOffsetToSourceOffset,
  sourceOffsetToSheetOffset,
  type PrintCropOffset,
  type PrintDocumentPlan,
  type PrintPaperStock,
  type PrintPlacedCell,
} from '@/lib/export/printPlan';

import { PRINT_COPY as COPY } from './printCopy';

const STAGE_W = 504;
const STAGE_H = 388;
const STAGE_PAD = 28;

interface PrintSheetStageProps {
  readonly plan: PrintDocumentPlan;
  readonly pageIndex: number;
  readonly onPageIndexChange: (next: number) => void;
  /** Preview image URLs keyed by `photoId` (already paper-proofed / shadow-lifted when active). */
  readonly previewUrls: Readonly<Record<string, string>>;
  /** Photo ids whose thumbnail could not be loaded passively without prompting. */
  readonly unavailablePreviewIds?: ReadonlySet<string>;
  readonly paperProof: boolean;
  readonly paperStock: PrintPaperStock;
  readonly onCropOffsetChange: (photoId: string, next: PrintCropOffset) => void;
}

interface DragState {
  readonly photoId: string;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startOffset: PrintCropOffset;
  readonly excessXMm: number;
  readonly excessYMm: number;
  readonly rotationDeg: 0 | 90;
}

function clamp1(v: number): number {
  return Math.max(-1, Math.min(1, v));
}

function rotatedImageStyle(
  cell: PrintPlacedCell,
  containerX: number,
  containerY: number,
  scale: number,
): React.CSSProperties {
  const relX = (cell.imgRect.x - containerX) * scale;
  const relY = (cell.imgRect.y - containerY) * scale;
  const wPx = cell.imgRect.w * scale;
  const hPx = cell.imgRect.h * scale;
  if (cell.rotationDeg === 90) {
    // Rotate 90deg CW around center so the unrotated bitmap fills the rotated wPx x hPx box.
    const cx = relX + wPx / 2;
    const cy = relY + hPx / 2;
    return {
      position: 'absolute',
      left: cx - hPx / 2,
      top: cy - wPx / 2,
      width: hPx,
      height: wPx,
      maxWidth: 'none',
      maxHeight: 'none',
      transform: 'rotate(90deg)',
      transformOrigin: 'center center',
    };
  }
  return {
    position: 'absolute',
    left: relX,
    top: relY,
    width: wPx,
    height: hPx,
    maxWidth: 'none',
    maxHeight: 'none',
  };
}

/**
 * Scaled true-proportion paper sheet preview: shows printer margins, 3 mm bleed & trim guides,
 * cutting marks, dimmed cut-off overhang, contact-sheet names, multi-sheet navigation, and
 * direct drag-to-reposition cropping right inside each cropped frame.
 */
export function PrintSheetStage({
  onCropOffsetChange,
  onPageIndexChange,
  pageIndex,
  paperProof,
  paperStock,
  plan,
  previewUrls,
  unavailablePreviewIds,
}: PrintSheetStageProps) {
  const safePageIndex = Math.max(0, Math.min(plan.pages.length - 1, pageIndex));
  const page = plan.pages[safePageIndex];
  const [draggingPhotoId, setDraggingPhotoId] = useState<string | null>(null);
  const dragRef = useRef<DragState | null>(null);

  if (!page) return null;

  const availW = STAGE_W - STAGE_PAD * 2;
  const availH = STAGE_H - STAGE_PAD * 2;
  const scale = Math.min(availW / page.mediaWidthMm, availH / page.mediaHeightMm);
  const sheetW = page.mediaWidthMm * scale;
  const sheetH = page.mediaHeightMm * scale;
  const sheetBg = paperProof ? PRINT_PAPER_PROFILES[paperStock].sheetColorHex : '#ffffff';

  const handlePointerDown = (cell: PrintPlacedCell, event: React.PointerEvent<HTMLDivElement>) => {
    if (!cell.isCropped) return;
    const excessXMm = Math.max(0, cell.imgRect.w - cell.trimRect.w);
    const excessYMm = Math.max(0, cell.imgRect.h - cell.trimRect.h);
    if (excessXMm < 0.05 && excessYMm < 0.05) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      photoId: cell.photoId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startOffset: cell.cropOffset,
      excessXMm,
      excessYMm,
      rotationDeg: cell.rotationDeg,
    };
    setDraggingPhotoId(cell.photoId);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dxMm = (event.clientX - drag.startClientX) / scale;
    const dyMm = (event.clientY - drag.startClientY) / scale;
    const startSheet = sourceOffsetToSheetOffset(drag.startOffset, drag.rotationDeg);
    const nextSheetX = drag.excessXMm > 0.05 ? clamp1(startSheet.x + dxMm / (drag.excessXMm / 2)) : startSheet.x;
    const nextSheetY = drag.excessYMm > 0.05 ? clamp1(startSheet.y + dyMm / (drag.excessYMm / 2)) : startSheet.y;
    onCropOffsetChange(
      drag.photoId,
      sheetOffsetToSourceOffset({ x: nextSheetX, y: nextSheetY }, drag.rotationDeg),
    );
  };

  const handlePointerUp = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDraggingPhotoId(null);
  };

  const handleKeyDown = (cell: PrintPlacedCell, event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!cell.isCropped) return;
    const excessXMm = Math.max(0, cell.imgRect.w - cell.trimRect.w);
    const excessYMm = Math.max(0, cell.imgRect.h - cell.trimRect.h);
    const step = event.shiftKey ? 0.15 : 0.05;
    const sheetOffset = sourceOffsetToSheetOffset(cell.cropOffset, cell.rotationDeg);
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      if (excessXMm < 0.05) return;
      onCropOffsetChange(
        cell.photoId,
        sheetOffsetToSourceOffset({ x: clamp1(sheetOffset.x - step), y: sheetOffset.y }, cell.rotationDeg),
      );
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      if (excessXMm < 0.05) return;
      onCropOffsetChange(
        cell.photoId,
        sheetOffsetToSourceOffset({ x: clamp1(sheetOffset.x + step), y: sheetOffset.y }, cell.rotationDeg),
      );
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (excessYMm < 0.05) return;
      onCropOffsetChange(
        cell.photoId,
        sheetOffsetToSourceOffset({ x: sheetOffset.x, y: clamp1(sheetOffset.y - step) }, cell.rotationDeg),
      );
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (excessYMm < 0.05) return;
      onCropOffsetChange(
        cell.photoId,
        sheetOffsetToSourceOffset({ x: sheetOffset.x, y: clamp1(sheetOffset.y + step) }, cell.rotationDeg),
      );
    } else if (event.key === 'Home' || event.key === '0') {
      event.preventDefault();
      onCropOffsetChange(cell.photoId, { x: 0, y: 0 });
    }
  };

  const showPrinterMarginGuide = page.printerMarginMm > 0.05 && !plan.isEdgeToEdgeBleedSheet;
  const showBleedGuide = plan.bleedMm > 0;

  return (
    <div className="flex flex-col gap-1.5">
      <div
        aria-label={COPY.previewLabel}
        className="relative grid w-full place-items-center overflow-hidden rounded-floating bg-canvas"
        data-print-preview=""
        role="region"
        style={{ height: STAGE_H }}
      >
        <div className="relative" style={{ width: sheetW, height: sheetH }}>
          <div
            className="absolute inset-0 transition-colors duration-[var(--motion-fast)]"
            style={{
              backgroundColor: sheetBg,
              boxShadow: '0 0 0 1px rgba(0, 0, 0, 0.16), 0 8px 24px -6px rgba(0, 0, 0, 0.42)',
            }}
          />

          {/* Dimmed overhang outside each cropped frame: shown while actively dragging, when a print
              overflows the sheet, or outside a borderless single-sheet Fill print — never staining
              white paper margins while resting. */}
          {page.cells.map((cell) => {
            const url = previewUrls[cell.photoId];
            const isDraggingCell = draggingPhotoId === cell.photoId;
            const isBorderlessSingleFill = !showBleedGuide
              && page.printerMarginMm <= 0.05
              && page.cells.length === 1
              && Math.abs(cell.trimRect.w - page.mediaWidthMm) < 0.25
              && Math.abs(cell.trimRect.h - page.mediaHeightMm) < 0.25;
            if (!cell.isCropped || !url || page.cells.length > 9) return null;
            if (!isDraggingCell && !plan.overflowsPaper && !isBorderlessSingleFill) return null;
            const boundLeft = Math.min(cell.bleedRect.x, cell.imgRect.x);
            const boundTop = Math.min(cell.bleedRect.y, cell.imgRect.y);
            const boundRight = Math.max(cell.bleedRect.x + cell.bleedRect.w, cell.imgRect.x + cell.imgRect.w);
            const boundBottom = Math.max(cell.bleedRect.y + cell.bleedRect.h, cell.imgRect.y + cell.imgRect.h);
            return (
              <div
                aria-hidden="true"
                className="pointer-events-none select-none overflow-hidden"
                data-print-cutoff-ghost=""
                key={`ghost-${cell.cellId}`}
                style={{
                  position: 'absolute',
                  left: boundLeft * scale,
                  top: boundTop * scale,
                  width: (boundRight - boundLeft) * scale,
                  height: (boundBottom - boundTop) * scale,
                }}
              >
                <img
                  alt=""
                  className="pointer-events-none block select-none opacity-25"
                  draggable={false}
                  src={url}
                  style={rotatedImageStyle(cell, boundLeft, boundTop, scale)}
                />
              </div>
            );
          })}

          {/* Sheet surface clipped to MediaBox */}
          <div
            className="relative overflow-hidden"
            data-print-paper-preview=""
            style={{ width: sheetW, height: sheetH }}
          >
            {/* Optional contact-sheet page header */}
            {page.header ? (
              <div
                className="pointer-events-none truncate font-medium"
                style={{
                  position: 'absolute',
                  left: page.header.x * scale,
                  top: page.header.y * scale,
                  width: page.header.w * scale,
                  fontSize: Math.max(8, Math.min(11, page.header.fontSizePt * scale * 0.42)),
                  lineHeight: 1.2,
                  color: '#3a3a3c',
                }}
              >
                {page.header.text}
              </div>
            ) : null}

            {/* Placed photo cells */}
            {page.cells.map((cell) => {
              const url = previewUrls[cell.photoId];
              const isDragging = draggingPhotoId === cell.photoId;
              const bleedLeft = cell.bleedRect.x * scale;
              const bleedTop = cell.bleedRect.y * scale;
              const bleedW = cell.bleedRect.w * scale;
              const bleedH = cell.bleedRect.h * scale;
              const hasBleedRing = cell.bleedRect.w > cell.trimRect.w + 0.05;

              return (
                <div key={cell.cellId}>
                  {/* Bleed backdrop (shows subtle edge extension around the trim frame when 3 mm bleed is on) */}
                  {hasBleedRing && url ? (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none overflow-hidden"
                      data-print-bleed-band=""
                      style={{
                        position: 'absolute',
                        left: bleedLeft,
                        top: bleedTop,
                        width: bleedW,
                        height: bleedH,
                      }}
                    >
                      <img
                        alt=""
                        className="pointer-events-none block select-none opacity-85"
                        draggable={false}
                        src={url}
                        style={(() => {
                          // Expand only the side(s) where the photo ends before the 3 mm bleed boundary,
                          // keeping real photo overhang aligned and handling 90° rotation in sheet axes.
                          const gapLeft = Math.max(0, cell.imgRect.x - cell.bleedRect.x);
                          const gapRight = Math.max(0, (cell.bleedRect.x + cell.bleedRect.w) - (cell.imgRect.x + cell.imgRect.w));
                          const gapTop = Math.max(0, cell.imgRect.y - cell.bleedRect.y);
                          const gapBottom = Math.max(0, (cell.bleedRect.y + cell.bleedRect.h) - (cell.imgRect.y + cell.imgRect.h));
                          const bleedCell: PrintPlacedCell = (gapLeft > 0.01 || gapRight > 0.01 || gapTop > 0.01 || gapBottom > 0.01)
                            ? {
                                ...cell,
                                imgRect: {
                                  x: cell.imgRect.x - gapLeft,
                                  y: cell.imgRect.y - gapTop,
                                  w: cell.imgRect.w + gapLeft + gapRight,
                                  h: cell.imgRect.h + gapTop + gapBottom,
                                },
                              }
                            : cell;
                          return rotatedImageStyle(bleedCell, cell.bleedRect.x, cell.bleedRect.y, scale);
                        })()}
                      />
                    </div>
                  ) : null}

                  {/* Main trim frame — directly draggable when cropped */}
                  <div
                    aria-label={cell.isCropped ? `${cell.photoName} — ${COPY.dragCropHint}` : cell.photoName}
                    className={cell.isCropped
                      ? (isDragging ? 'cursor-grabbing outline-none focus-visible:ring-1 focus-visible:ring-ask' : 'cursor-grab outline-none focus-visible:ring-1 focus-visible:ring-ask')
                      : undefined}
                    data-print-cell-preview={cell.cellId}
                    data-print-croppable={cell.isCropped ? 'true' : undefined}
                    onKeyDown={(e) => handleKeyDown(cell, e)}
                    onPointerCancel={handlePointerUp}
                    onPointerDown={(e) => handlePointerDown(cell, e)}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    role={cell.isCropped ? 'slider' : undefined}
                    aria-valuetext={cell.isCropped ? `Crop horizontal ${Math.round(cell.cropOffset.x * 100)}%, vertical ${Math.round(cell.cropOffset.y * 100)}%` : undefined}
                    style={{
                      position: 'absolute',
                      left: cell.trimRect.x * scale,
                      top: cell.trimRect.y * scale,
                      width: cell.trimRect.w * scale,
                      height: cell.trimRect.h * scale,
                      overflow: 'hidden',
                      touchAction: cell.isCropped ? 'none' : undefined,
                    }}
                    tabIndex={cell.isCropped ? 0 : undefined}
                  >
                    {url ? (
                      <img
                        alt=""
                        className="pointer-events-none block select-none"
                        draggable={false}
                        src={url}
                        style={rotatedImageStyle(cell, cell.trimRect.x, cell.trimRect.y, scale)}
                      />
                    ) : (
                      <div className="grid h-full w-full place-items-center bg-elevated px-1 text-center text-[10px] text-muted">
                        {unavailablePreviewIds?.has(cell.photoId) ? COPY.previewUnavailable : COPY.preparing}
                      </div>
                    )}
                  </div>

                  {/* Contact-sheet filename under the frame */}
                  {cell.caption ? (
                    <div
                      className="pointer-events-none truncate"
                      data-print-caption=""
                      style={{
                        position: 'absolute',
                        left: cell.caption.x * scale,
                        top: cell.caption.y * scale,
                        width: cell.caption.w * scale,
                        fontSize: Math.max(7, Math.min(10, cell.caption.fontSizePt * scale * 0.42)),
                        lineHeight: 1.25,
                        color: '#2c2c2e',
                      }}
                    >
                      {cell.caption.text}
                    </div>
                  ) : null}
                </div>
              );
            })}

            {/* Vector overlay: printer unprintable margin, bleed/trim guides, and cutting marks */}
            {(showPrinterMarginGuide || showBleedGuide || page.cutMarks.length > 0) ? (
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 block"
                height={sheetH}
                viewBox={`0 0 ${page.mediaWidthMm.toFixed(4)} ${page.mediaHeightMm.toFixed(4)}`}
                width={sheetW}
              >
                {showPrinterMarginGuide ? (
                  <rect
                    data-print-margin-guide=""
                    fill="none"
                    height={Math.max(0, page.trimBox.h - page.printerMarginMm * 2)}
                    stroke="rgba(28, 28, 30, 0.28)"
                    strokeDasharray="3 3"
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                    width={Math.max(0, page.trimBox.w - page.printerMarginMm * 2)}
                    x={page.trimBox.x + page.printerMarginMm}
                    y={page.trimBox.y + page.printerMarginMm}
                  />
                ) : null}

                {showBleedGuide ? (
                  <>
                    {plan.isEdgeToEdgeBleedSheet ? (
                      <>
                        <rect
                          data-print-bleed-guide=""
                          fill="none"
                          height={page.bleedBox.h}
                          stroke="var(--ask-action)"
                          strokeDasharray="2 2"
                          strokeOpacity={0.85}
                          strokeWidth={1}
                          vectorEffect="non-scaling-stroke"
                          width={page.bleedBox.w}
                          x={page.bleedBox.x}
                          y={page.bleedBox.y}
                        />
                        <rect
                          data-print-trim-guide=""
                          fill="none"
                          height={page.trimBox.h}
                          stroke="rgba(28, 28, 30, 0.72)"
                          strokeDasharray="4 2"
                          strokeWidth={1}
                          vectorEffect="non-scaling-stroke"
                          width={page.trimBox.w}
                          x={page.trimBox.x}
                          y={page.trimBox.y}
                        />
                      </>
                    ) : page.cells.map((cell) => (
                      <g key={`guides-${cell.cellId}`}>
                        {cell.bleedRect.w > cell.trimRect.w + 0.05 ? (
                          <rect
                            data-print-bleed-guide=""
                            fill="none"
                            height={cell.bleedRect.h}
                            stroke="var(--ask-action)"
                            strokeDasharray="2 2"
                            strokeOpacity={0.85}
                            strokeWidth={1}
                            vectorEffect="non-scaling-stroke"
                            width={cell.bleedRect.w}
                            x={cell.bleedRect.x}
                            y={cell.bleedRect.y}
                          />
                        ) : null}
                        <rect
                          data-print-trim-guide=""
                          fill="none"
                          height={cell.trimRect.h}
                          stroke="rgba(28, 28, 30, 0.68)"
                          strokeDasharray="3 2"
                          strokeWidth={1}
                          vectorEffect="non-scaling-stroke"
                          width={cell.trimRect.w}
                          x={cell.trimRect.x}
                          y={cell.trimRect.y}
                        />
                      </g>
                    ))}
                  </>
                ) : null}

                {page.cutMarks.map((mark, index) => (
                  <line
                    key={index}
                    stroke="#3a3a3c"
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
        </div>

        {/* Quiet bottom-left legend for active guides (high contrast on dark canvas in both themes) */}
        {(showPrinterMarginGuide || showBleedGuide) ? (
          <div className="pointer-events-none absolute bottom-2 left-2.5 flex items-center gap-3 rounded bg-canvas px-2 py-0.5 text-[10px] text-on-canvas">
            {showPrinterMarginGuide ? (
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="inline-block w-2.5 border-t border-dashed border-on-canvas opacity-60" />
                {COPY.marginLegend}
              </span>
            ) : null}
            {showBleedGuide ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="inline-block w-2.5 border-t border-dashed border-on-canvas" />
                  {COPY.trimLegend}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="inline-block w-2.5 border-t border-dashed" style={{ borderColor: 'var(--ask-action)' }} />
                  {COPY.bleedLegend}
                </span>
              </>
            ) : null}
          </div>
        ) : null}

        {/* Multi-sheet navigation pill */}
        {plan.pages.length > 1 ? (
          <div className="absolute bottom-2 right-2.5 flex items-center gap-1 rounded bg-canvas px-1.5 py-0.5 text-[11px] text-on-canvas">
            <button
              aria-label={COPY.previousSheet}
              className="grid h-5 w-5 place-items-center rounded hover:bg-hover disabled:opacity-40"
              disabled={safePageIndex <= 0}
              onClick={() => onPageIndexChange(safePageIndex - 1)}
              type="button"
            >
              <ChevronLeft size={13} />
            </button>
            <span className="numeric px-1" data-print-page-indicator="">
              {COPY.pageOf(safePageIndex + 1, plan.pages.length)}
            </span>
            <button
              aria-label={COPY.nextSheet}
              className="grid h-5 w-5 place-items-center rounded hover:bg-hover disabled:opacity-40"
              disabled={safePageIndex >= plan.pages.length - 1}
              onClick={() => onPageIndexChange(safePageIndex + 1)}
              type="button"
            >
              <ChevronRight size={13} />
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
