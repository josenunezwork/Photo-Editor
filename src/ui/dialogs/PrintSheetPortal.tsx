import { useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';

import { buildPrintPageCss } from '@/lib/export/printLayout';
import type { PrintPagePlan, PrintPlacedCell } from '@/lib/export/printPlan';

/** What a page needs to be printed; Print and the passport sheet both hand in these. */
export interface PrintablePage extends Pick<PrintPagePlan, 'pageIndex' | 'mediaWidthMm' | 'mediaHeightMm' | 'cutMarks' | 'header'> {
  readonly cells: readonly Pick<PrintPlacedCell, 'cellId' | 'bleedRect' | 'caption'>[];
}

const mm = (v: number): string => `${v.toFixed(4)}mm`;
const labelStyle = (x: number, y: number, w: number, fontSizePt: number, color: string): React.CSSProperties => ({
  position: 'absolute', left: mm(x), top: mm(y), width: mm(w), fontFamily: 'Helvetica, Arial, sans-serif',
  fontSize: `${fontSizePt.toString()}pt`, lineHeight: 1.2, color, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
});

/** Millimetre-accurate multi-page print surface on `document.body`, sole visible layer under `@media print`. */
export function PrintSheetPortal({ cellImageUrls, imagePixels, pages }: {
  readonly pages: readonly PrintablePage[]; readonly cellImageUrls: Readonly<Record<string, string>>;
  readonly imagePixels?: { readonly width: number; readonly height: number };
}) {
  const w = pages[0]?.mediaWidthMm ?? 0, h = pages[0]?.mediaHeightMm ?? 0;

  useLayoutEffect(() => {
    const style = document.createElement('style');
    style.setAttribute('data-print-page-style', '');
    style.textContent = buildPrintPageCss(w, h);
    document.head.appendChild(style);
    return () => { style.remove(); };
  }, [h, w]);

  if (typeof document === 'undefined' || pages.length === 0) return null;

  return createPortal(
    <div aria-hidden="true" data-print-height={imagePixels?.height} data-print-pages={pages.length} data-print-ready="full" data-print-sheet="true" data-print-width={imagePixels?.width}>
      {pages.map((page) => (
        <div
          data-print-page={page.pageIndex}
          key={page.pageIndex}
          style={{ position: 'relative', width: mm(page.mediaWidthMm), height: mm(page.mediaHeightMm), background: '#ffffff', overflow: 'hidden' }}
        >
          {page.header ? <div style={labelStyle(page.header.x, page.header.y, page.header.w, page.header.fontSizePt, '#333333')}>{page.header.text}</div> : null}
          {page.cells.map((cell, index) => {
            const url = cellImageUrls[cell.cellId];
            if (!url) return null;
            return (
              <div key={cell.cellId}>
                <div data-print-cell={index} style={{ position: 'absolute', left: mm(cell.bleedRect.x), top: mm(cell.bleedRect.y), width: mm(cell.bleedRect.w), height: mm(cell.bleedRect.h), overflow: 'hidden' }}>
                  <img alt="" decoding="sync" src={url} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'fill' }} />
                </div>
                {cell.caption ? <div style={labelStyle(cell.caption.x, cell.caption.y, cell.caption.w, cell.caption.fontSizePt, '#222222')}>{cell.caption.text}</div> : null}
              </div>
            );
          })}
          {page.cutMarks.length > 0 ? (
            <svg height={mm(page.mediaHeightMm)} style={{ position: 'absolute', inset: 0, pointerEvents: 'none', display: 'block' }} viewBox={`0 0 ${page.mediaWidthMm.toFixed(4)} ${page.mediaHeightMm.toFixed(4)}`} width={mm(page.mediaWidthMm)}>
              {page.cutMarks.map((m, i) => <line key={i} stroke="#333333" strokeWidth={0.2} x1={m.x1} x2={m.x2} y1={m.y1} y2={m.y2} />)}
            </svg>
          ) : null}
        </div>
      ))}
    </div>,
    document.body,
  );
}
