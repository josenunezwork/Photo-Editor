import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { PRINT_PAPER_PROFILES } from '@/lib/export/printPixels';
import {
  sheetOffsetToSourceOffset,
  sourceOffsetToSheetOffset,
  type PrintCropOffset,
  type PrintDocumentPlan,
  type PrintPaperStock,
  type PrintPlacedCell,
  type RectMm,
} from '@/lib/export/printPlan';

import { PRINT_COPY as COPY } from './printCopy';

const STAGE_W = 504, STAGE_H = 388, STAGE_PAD = 28;
const ARROW_DIRS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const clamp1 = (v: number): number => Math.max(-1, Math.min(1, v));

/** How far the photo can move under its frame; a print larger than the paper is measured by the size asked for. */
function cropRoom(cell: PrintPlacedCell): { readonly ex: number; readonly ey: number } {
  const frame = cell.requestedTrimRect ?? cell.trimRect;
  return { ex: Math.max(0, cell.imgRect.w - frame.w), ey: Math.max(0, cell.imgRect.h - frame.h) };
}

function imgStyle(imgRect: RectMm, rotationDeg: 0 | 90, ox: number, oy: number, scale: number): React.CSSProperties {
  const relX = (imgRect.x - ox) * scale, relY = (imgRect.y - oy) * scale, w = imgRect.w * scale, h = imgRect.h * scale;
  if (rotationDeg === 90) {
    return { position: 'absolute', left: relX + (w - h) / 2, top: relY + (h - w) / 2, width: h, height: w, maxWidth: 'none', maxHeight: 'none', transform: 'rotate(90deg)', transformOrigin: 'center center' };
  }
  return { position: 'absolute', left: relX, top: relY, width: w, height: h, maxWidth: 'none', maxHeight: 'none' };
}

function expandedBleedRect(cell: PrintPlacedCell): RectMm {
  const l = Math.max(0, cell.imgRect.x - cell.bleedRect.x), t = Math.max(0, cell.imgRect.y - cell.bleedRect.y);
  const r = Math.max(0, cell.bleedRect.x + cell.bleedRect.w - (cell.imgRect.x + cell.imgRect.w));
  const b = Math.max(0, cell.bleedRect.y + cell.bleedRect.h - (cell.imgRect.y + cell.imgRect.h));
  return l > 0.01 || r > 0.01 || t > 0.01 || b > 0.01 ? { x: cell.imgRect.x - l, y: cell.imgRect.y - t, w: cell.imgRect.w + l + r, h: cell.imgRect.h + t + b } : cell.imgRect;
}

function GuideRect({ dash, dataAttr, opacity, rect, stroke }: { readonly rect: RectMm; readonly stroke: string; readonly dash: string; readonly opacity?: number; readonly dataAttr: 'margin' | 'bleed' | 'trim' }) {
  return (
    <rect
      {...{ [`data-print-${dataAttr}-guide`]: '' }}
      fill="none"
      height={Math.max(0, rect.h)}
      stroke={stroke}
      strokeDasharray={dash}
      strokeOpacity={opacity}
      strokeWidth={1}
      vectorEffect="non-scaling-stroke"
      width={Math.max(0, rect.w)}
      x={rect.x}
      y={rect.y}
    />
  );
}

/** True-proportion sheet preview with printer margin, 3 mm bleed/trim guides, cut marks, paging, and drag-to-crop. */
export function PrintSheetStage({
  onCropOffsetChange, onPageIndexChange, pageIndex, paperProof, paperStock, plan, previewUrls, unavailablePreviewIds,
}: {
  readonly plan: PrintDocumentPlan;
  readonly pageIndex: number;
  readonly onPageIndexChange: (next: number) => void;
  readonly previewUrls: Readonly<Record<string, string>>;
  readonly unavailablePreviewIds?: ReadonlySet<string>;
  readonly paperProof: boolean;
  readonly paperStock: PrintPaperStock;
  readonly onCropOffsetChange: (photoId: string, next: PrintCropOffset) => void;
}) {
  const safePage = Math.max(0, Math.min(plan.pages.length - 1, pageIndex));
  const page = plan.pages[safePage];
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragRef = useRef<{ photoId: string; sx: number; sy: number; start: PrintCropOffset; ex: number; ey: number; rot: 0 | 90 } | null>(null);
  if (!page) return null;

  const scale = Math.min((STAGE_W - STAGE_PAD * 2) / page.mediaWidthMm, (STAGE_H - STAGE_PAD * 2) / page.mediaHeightMm);
  const sheetW = page.mediaWidthMm * scale, sheetH = page.mediaHeightMm * scale;
  const showMargin = page.printerMarginMm > 0.05 && !plan.isEdgeToEdgeBleedSheet;
  const showBleed = plan.bleedMm > 0;

  const onDown = (cell: PrintPlacedCell, e: React.PointerEvent<HTMLDivElement>) => {
    const { ex, ey } = cropRoom(cell);
    if (!cell.isCropped || (ex < 0.05 && ey < 0.05)) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { photoId: cell.photoId, sx: e.clientX, sy: e.clientY, start: cell.cropOffset, ex, ey, rot: cell.rotationDeg };
    setDraggingId(cell.photoId);
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const s = sourceOffsetToSheetOffset(d.start, d.rot);
    const nx = d.ex > 0.05 ? clamp1(s.x + ((e.clientX - d.sx) / scale) / (d.ex / 2)) : s.x;
    const ny = d.ey > 0.05 ? clamp1(s.y + ((e.clientY - d.sy) / scale) / (d.ey / 2)) : s.y;
    onCropOffsetChange(d.photoId, sheetOffsetToSourceOffset({ x: nx, y: ny }, d.rot));
  };
  const onUp = () => { if (dragRef.current) { dragRef.current = null; setDraggingId(null); } };
  const onKey = (cell: PrintPlacedCell, e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!cell.isCropped) return;
    if (e.key === 'Home' || e.key === '0') { e.preventDefault(); onCropOffsetChange(cell.photoId, { x: 0, y: 0 }); return; }
    const dir = ARROW_DIRS[e.key];
    if (!dir) return;
    e.preventDefault();
    const { ex, ey } = cropRoom(cell);
    const step = e.shiftKey ? 0.15 : 0.05, s = sourceOffsetToSheetOffset(cell.cropOffset, cell.rotationDeg);
    const nx = dir[0] && ex >= 0.05 ? clamp1(s.x + dir[0] * step) : s.x;
    const ny = dir[1] && ey >= 0.05 ? clamp1(s.y + dir[1] * step) : s.y;
    onCropOffsetChange(cell.photoId, sheetOffsetToSourceOffset({ x: nx, y: ny }, cell.rotationDeg));
  };

  return (
    <div aria-label={COPY.previewLabel} className="relative grid w-full place-items-center overflow-hidden rounded-floating bg-canvas" data-print-preview="" role="region" style={{ height: STAGE_H }}>
      <div className="relative" style={{ width: sheetW, height: sheetH }}>
        <div
          className="absolute inset-0 transition-colors duration-[var(--motion-fast)]"
          style={{ backgroundColor: paperProof ? PRINT_PAPER_PROFILES[paperStock].sheetColorHex : '#ffffff', boxShadow: '0 0 0 1px rgba(0,0,0,0.16), 0 8px 24px -6px rgba(0,0,0,0.42)' }}
        />

        {page.cells.map((cell) => {
          const url = previewUrls[cell.photoId];
          const borderlessFill = !showBleed && page.printerMarginMm <= 0.05 && page.cells.length === 1
            && Math.abs(cell.trimRect.w - page.mediaWidthMm) < 0.25 && Math.abs(cell.trimRect.h - page.mediaHeightMm) < 0.25;
          if (!cell.isCropped || !url || page.cells.length > 9 || (draggingId !== cell.photoId && !plan.overflowsPaper && !borderlessFill)) return null;
          const bl = Math.min(cell.bleedRect.x, cell.imgRect.x), bt = Math.min(cell.bleedRect.y, cell.imgRect.y);
          const br = Math.max(cell.bleedRect.x + cell.bleedRect.w, cell.imgRect.x + cell.imgRect.w);
          const bb = Math.max(cell.bleedRect.y + cell.bleedRect.h, cell.imgRect.y + cell.imgRect.h);
          return (
            <div aria-hidden="true" className="pointer-events-none select-none overflow-hidden" data-print-cutoff-ghost="" key={`g-${cell.cellId}`} style={{ position: 'absolute', left: bl * scale, top: bt * scale, width: (br - bl) * scale, height: (bb - bt) * scale }}>
              <img alt="" className="pointer-events-none block select-none opacity-25" draggable={false} src={url} style={imgStyle(cell.imgRect, cell.rotationDeg, bl, bt, scale)} />
            </div>
          );
        })}

        <div className="relative overflow-hidden" data-print-paper-preview="" style={{ width: sheetW, height: sheetH }}>
          {page.header ? (
            <div className="pointer-events-none truncate font-medium" style={{ position: 'absolute', left: page.header.x * scale, top: page.header.y * scale, width: page.header.w * scale, fontSize: Math.max(8, Math.min(11, page.header.fontSizePt * scale * 0.42)), lineHeight: 1.2, color: '#3a3a3c' }}>
              {page.header.text}
            </div>
          ) : null}

          {page.cells.map((cell) => {
            const url = previewUrls[cell.photoId];
            return (
              <div key={cell.cellId}>
                {cell.bleedRect.w > cell.trimRect.w + 0.05 && url ? (
                  <div aria-hidden="true" className="pointer-events-none overflow-hidden" data-print-bleed-band="" style={{ position: 'absolute', left: cell.bleedRect.x * scale, top: cell.bleedRect.y * scale, width: cell.bleedRect.w * scale, height: cell.bleedRect.h * scale }}>
                    <img alt="" className="pointer-events-none block select-none opacity-85" draggable={false} src={url} style={imgStyle(expandedBleedRect(cell), cell.rotationDeg, cell.bleedRect.x, cell.bleedRect.y, scale)} />
                  </div>
                ) : null}

                <div
                  aria-label={cell.isCropped ? `${cell.photoName} — ${COPY.dragCropHint}` : cell.photoName}
                  aria-valuetext={cell.isCropped ? `Crop horizontal ${Math.round(cell.cropOffset.x * 100)}%, vertical ${Math.round(cell.cropOffset.y * 100)}%` : undefined}
                  className={cell.isCropped ? `${draggingId === cell.photoId ? 'cursor-grabbing' : 'cursor-grab'} outline-none focus-visible:ring-1 focus-visible:ring-ask` : undefined}
                  data-print-cell-preview={cell.cellId}
                  data-print-croppable={cell.isCropped ? 'true' : undefined}
                  onKeyDown={(e) => onKey(cell, e)}
                  onPointerCancel={onUp}
                  onPointerDown={(e) => onDown(cell, e)}
                  onPointerMove={onMove}
                  onPointerUp={onUp}
                  role={cell.isCropped ? 'slider' : undefined}
                  style={{ position: 'absolute', left: cell.trimRect.x * scale, top: cell.trimRect.y * scale, width: cell.trimRect.w * scale, height: cell.trimRect.h * scale, overflow: 'hidden', touchAction: cell.isCropped ? 'none' : undefined }}
                  tabIndex={cell.isCropped ? 0 : undefined}
                >
                  {url ? (
                    <img alt="" className="pointer-events-none block select-none" draggable={false} src={url} style={imgStyle(cell.imgRect, cell.rotationDeg, cell.trimRect.x, cell.trimRect.y, scale)} />
                  ) : (
                    <div className="grid h-full w-full place-items-center bg-elevated px-1 text-center text-[10px] text-muted">
                      {unavailablePreviewIds?.has(cell.photoId) ? COPY.previewUnavailable : COPY.preparing}
                    </div>
                  )}
                </div>

                {cell.caption ? (
                  <div className="pointer-events-none truncate" data-print-caption="" style={{ position: 'absolute', left: cell.caption.x * scale, top: cell.caption.y * scale, width: cell.caption.w * scale, fontSize: Math.max(5.5, Math.min(10, cell.caption.fontSizePt * scale * 0.42)), lineHeight: 1.05, color: '#2c2c2e' }}>
                    {cell.caption.text}
                  </div>
                ) : null}
              </div>
            );
          })}

          {(showMargin || showBleed || page.cutMarks.length > 0) ? (
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0 block" height={sheetH} viewBox={`0 0 ${page.mediaWidthMm.toFixed(4)} ${page.mediaHeightMm.toFixed(4)}`} width={sheetW}>
              {showMargin ? <GuideRect dash="3 3" dataAttr="margin" rect={{ x: page.trimBox.x + page.printerMarginMm, y: page.trimBox.y + page.printerMarginMm, w: page.trimBox.w - page.printerMarginMm * 2, h: page.trimBox.h - page.printerMarginMm * 2 }} stroke="rgba(28, 28, 30, 0.28)" /> : null}
              {showBleed ? (plan.isEdgeToEdgeBleedSheet ? (
                <>
                  <GuideRect dash="2 2" dataAttr="bleed" opacity={0.85} rect={page.bleedBox} stroke="var(--ask-action)" />
                  <GuideRect dash="4 2" dataAttr="trim" rect={page.trimBox} stroke="rgba(28, 28, 30, 0.72)" />
                </>
              ) : page.cells.map((cell) => (
                <g key={`gd-${cell.cellId}`}>
                  {cell.bleedRect.w > cell.trimRect.w + 0.05 ? <GuideRect dash="2 2" dataAttr="bleed" opacity={0.85} rect={cell.bleedRect} stroke="var(--ask-action)" /> : null}
                  <GuideRect dash="3 2" dataAttr="trim" rect={cell.trimRect} stroke="rgba(28, 28, 30, 0.68)" />
                </g>
              ))) : null}
              {page.cutMarks.map((m, i) => <line key={i} stroke="#3a3a3c" strokeWidth={1} vectorEffect="non-scaling-stroke" x1={m.x1} x2={m.x2} y1={m.y1} y2={m.y2} />)}
            </svg>
          ) : null}
        </div>
      </div>

      {(showMargin || showBleed) ? (
        <div className="pointer-events-none absolute bottom-2 left-2.5 flex items-center gap-3 rounded bg-canvas px-2 py-0.5 text-[10px] text-on-canvas">
          {showMargin ? <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="inline-block w-2.5 border-t border-dashed border-on-canvas opacity-60" />{COPY.marginLegend}</span> : null}
          {showBleed ? (
            <>
              <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="inline-block w-2.5 border-t border-dashed border-on-canvas" />{COPY.trimLegend}</span>
              <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="inline-block w-2.5 border-t border-dashed" style={{ borderColor: 'var(--ask-action)' }} />{COPY.bleedLegend}</span>
            </>
          ) : null}
        </div>
      ) : null}

      {plan.pages.length > 1 ? (
        <div className="absolute bottom-2 right-2.5 flex items-center gap-1 rounded bg-canvas px-1.5 py-0.5 text-[11px] text-on-canvas">
          <button aria-label={COPY.previousSheet} className="grid h-5 w-5 place-items-center rounded hover:bg-hover disabled:opacity-40" disabled={safePage <= 0} onClick={() => onPageIndexChange(safePage - 1)} type="button"><ChevronLeft size={13} /></button>
          <span className="numeric px-1" data-print-page-indicator="">{COPY.pageOf(safePage + 1, plan.pages.length)}</span>
          <button aria-label={COPY.nextSheet} className="grid h-5 w-5 place-items-center rounded hover:bg-hover disabled:opacity-40" disabled={safePage >= plan.pages.length - 1} onClick={() => onPageIndexChange(safePage + 1)} type="button"><ChevronRight size={13} /></button>
        </div>
      ) : null}
    </div>
  );
}
