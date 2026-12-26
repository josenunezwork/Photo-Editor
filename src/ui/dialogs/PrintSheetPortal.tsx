import { useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';

import { buildPrintPageCss, type PrintLayout } from '@/lib/export/printLayout';

interface PrintSheetPortalProps {
  readonly imageUrl: string;
  readonly layout: PrintLayout;
  readonly imagePixels: { readonly width: number; readonly height: number };
}

const mm = (value: number): string => `${value.toFixed(4)}mm`;

/**
 * Renders the physical millimetre-accurate print sheet on `document.body`, hidden on screen and sole visible surface
 * under `@media print`. Mounted only once the full-size print bitmap for the current layout is ready, and cleans up
 * both the `@page` stylesheet and DOM node on layout change or dialog close so an outside print never picks up a
 * low-resolution preview.
 */
export function PrintSheetPortal({ imagePixels, imageUrl, layout }: PrintSheetPortalProps) {
  useLayoutEffect(() => {
    const style = document.createElement('style');
    style.setAttribute('data-print-page-style', '');
    style.textContent = buildPrintPageCss(layout.sheetWidthMm, layout.sheetHeightMm);
    document.head.appendChild(style);
    return () => {
      style.remove();
    };
  }, [layout.sheetHeightMm, layout.sheetWidthMm]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      aria-hidden="true"
      data-print-height={imagePixels.height}
      data-print-ready="full"
      data-print-sheet="true"
      data-print-width={imagePixels.width}
      style={{
        position: 'fixed',
        left: 0,
        top: 0,
        width: mm(layout.sheetWidthMm),
        height: mm(layout.sheetHeightMm),
        background: '#ffffff',
        overflow: 'hidden',
      }}
    >
      {layout.cells.map((cell, index) => (
        <div
          data-print-cell={index}
          key={index}
          style={{
            position: 'absolute',
            left: mm(cell.clipX),
            top: mm(cell.clipY),
            width: mm(cell.clipW),
            height: mm(cell.clipH),
            overflow: 'hidden',
          }}
        >
          <img
            alt=""
            decoding="sync"
            src={imageUrl}
            style={{
              position: 'absolute',
              left: mm(cell.imgX - cell.clipX),
              top: mm(cell.imgY - cell.clipY),
              width: mm(cell.imgW),
              height: mm(cell.imgH),
              maxWidth: 'none',
              maxHeight: 'none',
              display: 'block',
            }}
          />
        </div>
      ))}
      {layout.cutMarks.length > 0 ? (
        <svg
          height={mm(layout.sheetHeightMm)}
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none', display: 'block' }}
          viewBox={`0 0 ${layout.sheetWidthMm.toFixed(4)} ${layout.sheetHeightMm.toFixed(4)}`}
          width={mm(layout.sheetWidthMm)}
        >
          {layout.cutMarks.map((mark, index) => (
            <line
              key={index}
              stroke="#555555"
              strokeWidth={0.2}
              x1={mark.x1}
              x2={mark.x2}
              y1={mark.y1}
              y2={mark.y2}
            />
          ))}
        </svg>
      ) : null}
    </div>,
    document.body,
  );
}
