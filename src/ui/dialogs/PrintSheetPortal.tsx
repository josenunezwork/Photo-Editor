import { useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';

import { buildPrintPageCss } from '@/lib/export/printLayout';
import type { PrintDocumentPlan } from '@/lib/export/printPlan';

interface PrintSheetPortalProps {
  readonly plan: PrintDocumentPlan;
  /** Prepared full-resolution object URLs keyed by `cell.cellId` (already cropped, rotated, bled, and shadow-lifted). */
  readonly cellImageUrls: Readonly<Record<string, string>>;
}

const mm = (value: number): string => `${value.toFixed(4)}mm`;

/**
 * Renders the physical millimetre-accurate multi-page print sheet(s) on `document.body`, hidden on
 * screen and sole visible surface under `@media print`. Mounted only once every cell's full-size
 * print bitmap for the current plan is ready, and cleans up on change or dialog close.
 */
export function PrintSheetPortal({ cellImageUrls, plan }: PrintSheetPortalProps) {
  const firstPage = plan.pages[0];
  const pageWidthMm = firstPage?.mediaWidthMm ?? plan.sheetWidthMm;
  const pageHeightMm = firstPage?.mediaHeightMm ?? plan.sheetHeightMm;

  useLayoutEffect(() => {
    const style = document.createElement('style');
    style.setAttribute('data-print-page-style', '');
    style.textContent = buildPrintPageCss(pageWidthMm, pageHeightMm);
    document.head.appendChild(style);
    return () => {
      style.remove();
    };
  }, [pageHeightMm, pageWidthMm]);

  if (typeof document === 'undefined' || plan.pages.length === 0) return null;

  return createPortal(
    <div aria-hidden="true" data-print-pages={plan.pages.length} data-print-ready="full" data-print-sheet="true">
      {plan.pages.map((page) => (
        <div
          data-print-page={page.pageIndex}
          key={page.pageIndex}
          style={{
            position: 'relative',
            width: mm(page.mediaWidthMm),
            height: mm(page.mediaHeightMm),
            background: '#ffffff',
            overflow: 'hidden',
          }}
        >
          {page.header ? (
            <div
              style={{
                position: 'absolute',
                left: mm(page.header.x),
                top: mm(page.header.y),
                width: mm(page.header.w),
                fontFamily: 'Helvetica, Arial, sans-serif',
                fontSize: `${page.header.fontSizePt.toString()}pt`,
                lineHeight: 1.2,
                color: '#333333',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {page.header.text}
            </div>
          ) : null}

          {page.cells.map((cell, index) => {
            const url = cellImageUrls[cell.cellId];
            if (!url) return null;
            return (
              <div key={cell.cellId}>
                <div
                  data-print-cell={index}
                  style={{
                    position: 'absolute',
                    left: mm(cell.bleedRect.x),
                    top: mm(cell.bleedRect.y),
                    width: mm(cell.bleedRect.w),
                    height: mm(cell.bleedRect.h),
                    overflow: 'hidden',
                  }}
                >
                  <img
                    alt=""
                    decoding="sync"
                    src={url}
                    style={{
                      display: 'block',
                      width: '100%',
                      height: '100%',
                      objectFit: 'fill',
                    }}
                  />
                </div>
                {cell.caption ? (
                  <div
                    style={{
                      position: 'absolute',
                      left: mm(cell.caption.x),
                      top: mm(cell.caption.y),
                      width: mm(cell.caption.w),
                      fontFamily: 'Helvetica, Arial, sans-serif',
                      fontSize: `${cell.caption.fontSizePt.toString()}pt`,
                      lineHeight: 1.2,
                      color: '#222222',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {cell.caption.text}
                  </div>
                ) : null}
              </div>
            );
          })}

          {page.cutMarks.length > 0 ? (
            <svg
              height={mm(page.mediaHeightMm)}
              style={{ position: 'absolute', inset: 0, pointerEvents: 'none', display: 'block' }}
              viewBox={`0 0 ${page.mediaWidthMm.toFixed(4)} ${page.mediaHeightMm.toFixed(4)}`}
              width={mm(page.mediaWidthMm)}
            >
              {page.cutMarks.map((mark, index) => (
                <line
                  key={index}
                  stroke="#333333"
                  strokeWidth={0.2}
                  x1={mark.x1}
                  x2={mark.x2}
                  y1={mark.y1}
                  y2={mark.y2}
                />
              ))}
            </svg>
          ) : null}
        </div>
      ))}
    </div>,
    document.body,
  );
}
