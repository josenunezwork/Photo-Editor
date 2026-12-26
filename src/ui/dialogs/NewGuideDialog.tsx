import { useId, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Grid3x3, Ruler, SeparatorHorizontal, SeparatorVertical, TriangleAlert } from 'lucide-react';

import { dimensionText, percentText } from '@/lib/shell/copyFormat';
import { GUIDE_LAYOUT_MAX_PARTS, guideLayoutLines, type GuideLayout, type GuideLine } from '@/lib/shell/guideLayout';
import { evaluateNumberExpression } from '@/lib/shell/numberMath';
import { DialogButtons, Dialog, DraftNumberInput, ToggleGroup } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { Margins } from '@/ui/icons/glyphs/place';
import type { GuideOrientation } from '@/model/Guide';
import { useEditorStore } from '@/state/editorStore';

import { NEW_GUIDE_DIALOG_COPY, NEW_GUIDE_ERROR_COPY, axisClampedNoticeText } from './newGuideDialogCopy';
import { PHOTO_RULER_LEFT, PHOTO_RULER_TOP, PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetStyle } from './photoSheet';

const PREVIEW_BOX_W = 56;
const PREVIEW_BOX_H = 40;
const PREVIEW_PAD = 3;

function GuidePreviewSchematic({
  documentHeight,
  documentWidth,
  lines,
}: {
  documentHeight: number | null;
  documentWidth: number | null;
  lines: readonly GuideLine[];
}) {
  const safeW = documentWidth && documentWidth > 0 ? documentWidth : 4;
  const safeH = documentHeight && documentHeight > 0 ? documentHeight : 3;
  const maxW = PREVIEW_BOX_W - PREVIEW_PAD * 2;
  const maxH = PREVIEW_BOX_H - PREVIEW_PAD * 2;
  const scale = Math.min(maxW / safeW, maxH / safeH);
  const w = Math.max(12, Math.round(safeW * scale));
  const h = Math.max(12, Math.round(safeH * scale));
  const x = Math.round((PREVIEW_BOX_W - w) / 2);
  const y = Math.round((PREVIEW_BOX_H - h) / 2);

  return (
    <svg
      aria-hidden="true"
      className="h-10 w-14 shrink-0"
      data-new-guide-preview="true"
      viewBox={`0 0 ${PREVIEW_BOX_W.toString()} ${PREVIEW_BOX_H.toString()}`}
    >
      <rect
        fill="var(--bg-elevated)"
        height={h}
        rx={2}
        stroke="var(--hairline)"
        strokeWidth={1}
        width={w}
        x={x}
        y={y}
      />
      {lines.map((line) => {
        const vertical = line.orientation === 'vertical';
        const along = Math.min(1, Math.max(0, line.position / (vertical ? safeW : safeH)));
        const [x1, y1] = vertical ? [x + along * w, y] : [x, y + along * h];
        return (
          <line
            key={line.orientation + line.position.toString()}
            stroke="var(--accent)"
            strokeWidth={lines.length > 1 ? 1 : 1.5}
            x1={x1}
            x2={vertical ? x1 : x + w}
            y1={y1}
            y2={vertical ? y + h : y1}
          />
        );
      })}
    </svg>
  );
}

const STARTING_LAYOUT: GuideLayout = { columns: 3, gutter: 0, margin: 0, rows: 3 };
const LAYOUT_FIELDS = [
  { key: 'columns', label: 'Columns', max: GUIDE_LAYOUT_MAX_PARTS, min: 1 },
  { key: 'rows', label: 'Rows', max: GUIDE_LAYOUT_MAX_PARTS, min: 1 },
  { key: 'margin', label: 'Margin', max: 16_384, min: 0, unit: 'px' },
  { key: 'gutter', label: 'Gutter', max: 16_384, min: 0, unit: 'px' },
] as const;
const MARGIN_FIELD = LAYOUT_FIELDS.filter(({ key }) => key === 'margin');
/** One line along each side of the page; until a figure is typed they stand a twentieth of the shorter side in. */
const marginsOf = (margin: number): GuideLayout => ({ columns: 1, gutter: 0, margin, rows: 1 });
const STARTING_MARGIN = 1 / 20;

/** The guides being set, on the photo itself, where and as the canvas will draw them once added. */
function GuidesOnPhoto({ documentHeight, documentWidth, lines }: { documentHeight: number; documentWidth: number; lines: readonly GuideLine[] }) {
  const viewport = useEditorStore((state) => state.viewport);
  const showRulers = useEditorStore((state) => state.showRulers);
  const workspace = globalThis.document.getElementById('canvas-workspace');
  if (!workspace) return null;
  const left = showRulers ? PHOTO_RULER_LEFT : 0;
  const top = showRulers ? PHOTO_RULER_TOP : 0;
  return createPortal(
    <div aria-hidden="true" className="pointer-events-none absolute z-[6] overflow-hidden" data-new-guide-on-photo="" style={{ bottom: 0, left, right: 0, top }}>
      <div
        className="absolute overflow-hidden"
        style={{ height: documentHeight * viewport.zoom, left: viewport.panX - left, top: viewport.panY - top, width: documentWidth * viewport.zoom }}
      >
        {lines.map(({ orientation, position }) => {
          const vertical = orientation === 'vertical';
          return (
            <div
              className="absolute"
              key={orientation + position.toString()}
              style={{
                background: vertical
                  ? 'repeating-linear-gradient(180deg, var(--canvas-ink) 0 8px, transparent 8px 12px) center / 1px 100% no-repeat, repeating-linear-gradient(180deg, var(--canvas-ink-casing) 0 9px, transparent 9px 12px) center / 3px 100% no-repeat'
                  : 'repeating-linear-gradient(90deg, var(--canvas-ink) 0 8px, transparent 8px 12px) center / 100% 1px no-repeat, repeating-linear-gradient(90deg, var(--canvas-ink-casing) 0 9px, transparent 9px 12px) center / 100% 3px no-repeat',
                ...(vertical
                  ? { height: '100%', left: Math.round(position * viewport.zoom) - 1, top: 0, width: 3 }
                  : { height: 3, left: 0, top: Math.round(position * viewport.zoom) - 1, width: '100%' }),
              }}
            />
          );
        })}
      </div>
    </div>,
    workspace,
  );
}

const guideCountText = (count: number) => count.toLocaleString('en-US') + (count === 1 ? ' guide' : ' guides');

/** "50%" is halfway across; anything else is sums in pixels. */
function readGuidePosition(text: string, current: number, length: number | null): number | null {
  const percent = /^(.+)%$/.exec(text.trim())?.[1];
  if (percent === undefined || length === null) return evaluateNumberExpression(text, current);
  const share = evaluateNumberExpression(percent, (current / length) * 100);
  return share === null ? null : (share / 100) * length;
}

function GuideLayoutFields({ fields = LAYOUT_FIELDS, layout, onChange }: {
  fields?: readonly (typeof LAYOUT_FIELDS)[number][]; layout: GuideLayout; onChange: (layout: GuideLayout) => void;
}) {
  /** The field being typed in keeps its committed figure; the picture already shows the new one. */
  const [held, setHeld] = useState<{ key: keyof GuideLayout; value: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-2">
      {fields.map(({ key, label, max, min, ...rest }) => (
        <DraftNumberInput
          aria-label={label}
          key={key}
          label={label}
          math
          max={max}
          min={min}
          onClamp={(typed, kept) => setNotice(clampNoticeText(label, typed, kept, 'unit' in rest ? rest.unit : ''))}
          onCommit={(value) => { setNotice(null); setHeld(null); onChange({ ...layout, [key]: Math.round(value) }); }}
          onDraftValue={(value) => {
            setNotice(null);
            const start = held?.key === key ? held.value : layout[key];
            setHeld(value === null ? null : { key, value: start });
            onChange({ ...layout, [key]: value === null ? start : Math.round(value) });
          }}
          value={held?.key === key ? held.value : layout[key]}
          {...rest}
        />
      ))}
      {notice ? <div className="col-span-2"><ClampNotice text={notice} /></div> : null}
    </div>
  );
}

export function NewGuideDialog({
  documentHeight,
  documentWidth,
  onOpenChange,
  onOrientationChange,
  onPositionChange,
  onSubmit,
  onSubmitLayout,
  open,
  orientation,
  position,
}: {
  documentHeight: number | null;
  documentWidth: number | null;
  onOpenChange: (open: boolean) => void;
  onOrientationChange: (orientation: GuideOrientation) => void;
  onPositionChange: (position: number) => void;
  onSubmit: (position: number) => string | void;
  /** Adds the four margins or a whole grid of guides. Without it the dialog offers one guide only. */
  onSubmitLayout?: (lines: readonly GuideLine[]) => string | void;
  open: boolean;
  orientation: GuideOrientation;
  position: number;
}) {
  const positionId = useId();
  const sheetStyle = usePhotoSheetStyle(open);
  const maximum = orientation === 'vertical' ? documentWidth : documentHeight;
  const axisLabel = orientation === 'vertical' ? 'X position' : 'Y position';
  const positionInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const clampedByEnterRef = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** The position as typed so far, so the picture and its line move before Enter. */
  const [typed, setTyped] = useState<number | null>(null);
  const [several, setSeveral] = useState<'margins' | 'layout' | null>(null);
  const [grid, setGrid] = useState<GuideLayout>(STARTING_LAYOUT);
  const [margin, setMargin] = useState<number | null>(null);
  const layoutOpen = several !== null;
  const layout = several === 'margins' ? marginsOf(margin ?? Math.round(Math.min(documentWidth ?? 0, documentHeight ?? 0) * STARTING_MARGIN)) : grid;

  useEffect(() => {
    if (!open) {
      setError(null);
      setNotice(null);
      setTyped(null);
      setSeveral(null);
      setMargin(null);
    }
  }, [open]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setError(null);
      setNotice(null);
    }
    onOpenChange(nextOpen);
  };
  const lines = layoutOpen && documentWidth !== null && documentHeight !== null
    ? guideLayoutLines({ height: documentHeight, width: documentWidth }, layout)
    : null;
  const submit = (coordinate: number) => {
    const result = layoutOpen ? (lines && lines.length > 0 ? onSubmitLayout?.(lines) : undefined) : onSubmit(coordinate);
    setError(typeof result === 'string' ? result : null);
  };

  const subtitle = documentWidth !== null && documentHeight !== null
    ? dimensionText(documentWidth, documentHeight)
    : undefined;
  const shown = typed ?? position;
  const ratio = maximum !== null && maximum > 0 ? Math.min(1, Math.max(0, shown / maximum)) : null;
  const disabledReason = maximum === null ? NEW_GUIDE_DIALOG_COPY.noDocumentReason
    : !layoutOpen ? null : lines === null ? NEW_GUIDE_ERROR_COPY.layoutRoom : lines.length === 0 ? NEW_GUIDE_DIALOG_COPY.layoutEmpty : null;

  const shownLines = layoutOpen ? lines ?? [] : [{ orientation, position: shown }];

  return (
    <>
    <Dialog
      icon={Ruler}
      initialFocusRef={positionInputRef}
      onOpenChange={handleOpenChange}
      open={open}
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      subtitle={subtitle}
      surfaceStyle={sheetStyle}
      surfaceWidthClass="w-[min(340px,calc(100vw-24px))]"
      title="New Guide"
      tone="tool"
    >
      <form
        className="-mt-2 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (disabledReason !== null) return;
          submit(position);
        }}
      >
        <div className="flex flex-col" data-new-guide-row="orientation">
            <ToggleGroup
              coarse="floor"
              items={[
                {
                  icon: <SeparatorVertical aria-hidden="true" className="h-3.5 w-3.5" />,
                  iconOnly: true,
                  label: 'Vertical',
                  value: 'vertical',
                },
                {
                  icon: <SeparatorHorizontal aria-hidden="true" className="h-3.5 w-3.5" />,
                  iconOnly: true,
                  label: 'Horizontal',
                  value: 'horizontal',
                },
                ...(onSubmitLayout ? [{
                  icon: <Margins aria-hidden="true" className="h-3.5 w-3.5" />,
                  iconOnly: true,
                  label: 'Margins',
                  value: 'margins',
                }, {
                  icon: <Grid3x3 aria-hidden="true" className="h-3.5 w-3.5" />,
                  iconOnly: true,
                  label: 'Grid',
                  value: 'layout',
                }] : []),
              ]}
              label="Guide orientation"
              onValueChange={(value) => {
                setError(null);
                setTyped(null);
                const next = value === 'layout' || value === 'margins' ? value : null;
                setSeveral(next);
                if (next) {
                  setNotice(null);
                  return;
                }
                const axis = value === 'horizontal' ? 'horizontal' : 'vertical';
                const nextMaximum = axis === 'vertical' ? documentWidth : documentHeight;
                // A tall document switched to the short axis used to strand a
                // position the dialog would then refuse to submit.
                // The clamp says why, like a typed value that clamps.
                if (nextMaximum !== null && position > nextMaximum) {
                  onPositionChange(nextMaximum);
                  setNotice(axisClampedNoticeText(
                    axis === 'vertical' ? 'X position' : 'Y position',
                    position,
                    nextMaximum,
                    axis === 'vertical' ? 'width' : 'height',
                  ));
                } else {
                  setNotice(null);
                }
                onOrientationChange(axis);
              }}
              value={several ?? orientation}
            />
        </div>
        {several ? (
          <GuideLayoutFields
            fields={several === 'margins' ? MARGIN_FIELD : LAYOUT_FIELDS} key={several} layout={layout}
            onChange={(next) => { setError(null); if (several === 'margins') setMargin(next.margin); else setGrid(next); }}
          />
        ) : (
        <div className="space-y-1.5">
          <div className="grid grid-cols-[84px_1fr] items-center gap-2" data-new-guide-row="position">
            <label className="text-[12px] text-secondary" htmlFor={positionId}>{axisLabel}</label>
            <div className="flex min-w-0 items-center gap-2">
              <div className="min-w-0 flex-1">
                <DraftNumberInput
                  aria-label={axisLabel}
                  className="h-8 px-2.5 text-[13px]"
                  id={positionId}
                  inputRef={positionInputRef}
                  label=""
                  math
                  max={maximum ?? 16384}
                  onDraftValue={setTyped}
                  readEntry={(text, current) => readGuidePosition(text, current, maximum)}
                  min={0}
                  onClamp={(typed, committed) => {
                    // Read by onEnterCommit in the same keystroke, then dropped, so a clamp on blur never holds a later Enter.
                    clampedByEnterRef.current = true;
                    queueMicrotask(() => { clampedByEnterRef.current = false; });
                    setNotice(clampNoticeText(axisLabel, typed, committed, 'px'));
                  }}
                  onCommit={(value) => {
                    setError(null);
                    setNotice(null);
                    setTyped(null);
                    onPositionChange(value);
                  }}
                  // The first Enter on an out-of-range entry only shows the reason; the next one adds the guide.
                  onEnterCommit={maximum === null ? undefined : (value) => {
                    const held = clampedByEnterRef.current;
                    clampedByEnterRef.current = false;
                    if (!held) submit(value);
                  }}
                  onInput={() => setError(null)}
                  unit="px"
                  value={position}
                />
              </div>
            </div>
          </div>
          {notice ? (
            <div className="pl-[92px]">
              <ClampNotice text={notice} />
            </div>
          ) : null}
        </div>
        )}
        <div className="flex items-center gap-3 rounded-floating bg-control-fill px-3 py-2.5">
          <GuidePreviewSchematic
            documentHeight={documentHeight}
            documentWidth={documentWidth}
            lines={shownLines}
          />
          <div className="min-w-0 flex-1">
            <div className="numeric text-[12px] font-medium tabular-nums text-primary">
              {layoutOpen ? guideCountText(lines?.length ?? 0)
                : (orientation === 'vertical' ? 'Vertical at x = ' : 'Horizontal at y = ') + Math.round(shown).toString() + ' px'}
            </div>
            {layoutOpen ? (
              <div className="text-[11px] leading-4 text-muted">{disabledReason ?? NEW_GUIDE_DIALOG_COPY.layoutStep}</div>
            ) : ratio !== null && maximum !== null ? (
              <div className="numeric text-[11px] leading-4 tabular-nums text-muted">
                {percentText(ratio)} of {maximum.toLocaleString('en-US')} px {orientation === 'vertical' ? 'width' : 'height'}
              </div>
            ) : null}
          </div>
        </div>
        {error ? (
          <div className="flex items-start gap-2 rounded-floating bg-danger-surface px-3 py-2 text-[12px] leading-5 text-primary" role="alert">
            <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" strokeWidth={2} />
            <span className="min-w-0 flex-1">{error}</span>
          </div>
        ) : null}
        <DialogButtons
          actionLabel={layoutOpen ? 'Add Guides' : 'Add Guide'}
          disabled={disabledReason !== null}
          disabledReason={disabledReason ?? undefined}
          onCancel={() => handleOpenChange(false)}
        />
      </form>
    </Dialog>
    {open && documentWidth !== null && documentHeight !== null
      ? <GuidesOnPhoto documentHeight={documentHeight} documentWidth={documentWidth} lines={shownLines} /> : null}
    </>
  );
}
