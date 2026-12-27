import { useEffect, useId, useRef, useState } from 'react';
import { Scissors } from 'lucide-react';

import type { FrameSide } from '@/lib/document/canvasFrame';
import { TRIM_TOLERANCE, type TrimBasis } from '@/lib/document/canvasWindowChoices';
import { scanForTrim, startingTrimBasis, trimResult, type TrimScan, type TrimSettings } from '@/lib/document/trimScan';
import { arrowText, dimensionText } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TRIM_COPY } from '@/ui/canvas/trimCopy';
import { Checkbox, Dialog, DraftNumberInput, Slider, ToggleGroup, type ToggleGroupItem } from '@/ui/primitives';
import { ClampNotice, clampNoticeText, draftProblemText } from '@/ui/primitives/clampNotice';

import { FrameDialogFooter } from './FrameDialogFooter';
import { FrameMiniature } from './FrameMiniature';
import { FillSwatch, TRANSPARENT_SWATCH } from './LayerFillChoice';
import { FrameOnPhoto } from './PhotoFramePreview';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from './photoSheet';
import { FRAME_SHEET_WIDTH_CLASS, usePhotoThumbnail } from './SizeMiniature';
import { useDialogVisit } from './useDialogVisit';

/** Each corner shows the color it was read as, so the choice is made by eye. */
function basisItems(scan: TrimScan | null | undefined): ToggleGroupItem[] {
  const corner = (value: 'bottom-right' | 'top-left') => {
    const [red, green, blue, alpha] = scan?.corners[value] ?? [0, 0, 0, 0];
    return <FillSwatch style={alpha === 0 ? TRANSPARENT_SWATCH : { background: `rgb(${String(red)} ${String(green)} ${String(blue)})` }} />;
  };
  return [
    { ariaLabel: 'Transparent pixels', icon: <FillSwatch style={TRANSPARENT_SWATCH} />, label: 'Transparent', tooltip: 'Transparent pixels', value: 'transparent' },
    { ariaLabel: 'Top-left color', icon: corner('top-left'), label: 'Top left', tooltip: 'The color in the top-left corner', value: 'top-left' },
    { ariaLabel: 'Bottom-right color', icon: corner('bottom-right'), label: 'Bottom right', tooltip: 'The color in the bottom-right corner', value: 'bottom-right' },
  ];
}
const SIDE_ITEMS: ReadonlyArray<{ label: string; side: FrameSide }> = [
  { label: 'Top', side: 'top' }, { label: 'Bottom', side: 'bottom' }, { label: 'Left', side: 'left' }, { label: 'Right', side: 'right' },
];

/** A null basis means nobody has chosen: the photo's own border decides once it is read. */
type Draft = Omit<TrimSettings, 'basis'> & { readonly basis: TrimBasis | null };
/** The starting tolerance forgives JPEG noise in a plain border. */
const START: Draft = { basis: null, margin: 0, sides: { bottom: true, left: true, right: true, top: true }, tolerance: 8 };

/** Every row and column of the photo, read on this device. `undefined` while reading, the reason when it could not be read. */
function useTrimScan(document: Document, open: boolean): TrimScan | string | undefined {
  const read = useCanvasActions()?.readExportPreviewPixels;
  const [scan, setScan] = useState<TrimScan | string | undefined>(undefined);
  const { height, layers, width } = document;
  useEffect(() => {
    if (!open) return;
    const live = useEditorStore.getState().document;
    if (!read || !live) { setScan(TRIM_COPY.failed); return; }
    const controller = new AbortController();
    setScan(undefined);
    void scanForTrim({ height, width }, async (rect) => (
      await read({ document: live, rect, revision: live.revision, scope: 'document', signal: controller.signal })
    )?.data ?? null)
      .catch(() => null)
      .then((result) => { if (!controller.signal.aborted) setScan(result ?? pixelFailureReason(TRIM_COPY.failed, 'other')); });
    return () => controller.abort();
  }, [height, layers, open, read, width]);
  return scan;
}

export function TrimDialog({ onOpenChange, open }: { onOpenChange: (open: boolean) => void; open: boolean }) {
  const document = useEditorStore((state) => state.document);
  const visit = useDialogVisit(open);
  if (!document) return null;
  return <TrimBody document={document} key={[visit, document.id, document.width, document.height].join(':')} onOpenChange={onOpenChange} open={open} />;
}

function TrimBody({ document, onOpenChange, open }: { document: Document; onOpenChange: (open: boolean) => void; open: boolean }) {
  const formId = useId();
  const marginField = useRef<HTMLInputElement>(null);
  const actions = useCanvasActions();
  const read = useTrimScan(document, open);
  const scan = typeof read === 'string' ? undefined : read;
  const thumbnail = usePhotoThumbnail(open);
  const sheetStyle = usePhotoSheetOverPanels(open);
  const [draft, setDraft] = useState(START);
  /** The margin as typed so far, shown on the photo before it is committed. */
  const [typedMargin, setTypedMargin] = useState<number | null>(null);
  const [draftProblem, setDraftProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resets, setResets] = useState(0);
  const change = (next: Partial<Draft>) => setDraft((current) => ({ ...current, ...next }));

  const basis = draft.basis ?? (scan ? startingTrimBasis(scan) : 'transparent');
  const result = scan ? trimResult(scan, { ...draft, basis, margin: draftProblem ? draft.margin : (typedMargin ?? draft.margin) }) : null;
  const rect = result?.kind === 'trim' ? result.rect : null;
  const nothingMessage = basis === 'top-left' ? TRIM_COPY.nothingTopLeft : basis === 'bottom-right' ? TRIM_COPY.nothingBottomRight : TRIM_COPY.nothing;
  const scanRefusal = typeof read === 'string' ? read
    : result === null ? TRIM_COPY.reading
      : !Object.values(draft.sides).includes(true) ? TRIM_COPY.sides
        : result.kind === 'trim' ? null : result.kind === 'nothing' ? nothingMessage : TRIM_COPY[result.kind];
  const refusal = draftProblem ?? scanRefusal;

  const submit = () => {
    if (!rect || refusal) return;
    actions?.trimCanvas?.(rect);
    onOpenChange(false);
  };

  return (
    <>
    {open && rect && !scanRefusal ? <FrameOnPhoto cuts={false} frame={rect} photo={document} /> : null}
    <Dialog
      dismissable={false}
      escapeDismissable
      footer={(
        <FrameDialogFooter
          actionLabel={rect && !refusal ? `Trim to ${dimensionText(rect.width, rect.height, '')}` : TRIM_COPY.action}
          atStart={!draftProblem && draft === START && (typedMargin === null || typedMargin === START.margin)}
          disabledReason={refusal}
          formId={formId}
          onCancel={() => onOpenChange(false)}
          onReset={() => { setDraft(START); setTypedMargin(null); setDraftProblem(null); setNotice(null); setResets((count) => count + 1); }}
        />
      )}
      icon={Scissors}
      initialFocusRef={marginField}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={`${document.name.trim() || 'Untitled'} · ${dimensionText(document.width, document.height)}`}
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceStyle={sheetStyle}
      surfaceWidthClass={FRAME_SHEET_WIDTH_CLASS}
      title={TRIM_COPY.title}
      tone="tool"
    >
      <form className="space-y-4" id={formId} onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <div className="space-y-2">
          <div className="grid place-items-center rounded-floating bg-control-fill p-3">
            <FrameMiniature
              cuts={false}
              frame={rect ?? { height: document.height, width: document.width, x: 0, y: 0 }}
              height={140}
              photo={document}
              thumbnail={thumbnail}
              width={344}
            />
          </div>
          <div aria-live="polite" className="min-h-4 text-center text-[12px] leading-4 text-secondary">
            {scanRefusal ?? (rect ? (
              <span className="numeric font-medium text-primary">
                {arrowText(dimensionText(document.width, document.height, ''), dimensionText(rect.width, rect.height))}
              </span>
            ) : null)}
          </div>
        </div>
        <div className="grid grid-cols-[76px_minmax(0,1fr)] items-center gap-x-2 gap-y-3">
          <span className="col-span-2 -mb-1.5 text-[12px] text-secondary">Trim away</span>
          <div className="col-span-2 grid"><ToggleGroup items={basisItems(scan)} label="Based on" onValueChange={(value) => change({ basis: value as TrimBasis })} value={basis} /></div>
          <span className="text-[12px] text-secondary">Sides</span>
          <div aria-label="Sides to trim" className="flex justify-between" role="group">
            {SIDE_ITEMS.map(({ label, side }) => (
              <Checkbox
                checked={draft.sides[side]}
                key={side}
                label={label}
                onChange={(event) => change({ sides: { ...draft.sides, [side]: event.currentTarget.checked } })}
              />
            ))}
          </div>
          <span className="text-[12px] text-secondary">Tolerance</span>
          <div className="flex min-w-0 items-center gap-3">
            <div className="min-w-0 flex-1">
              <Slider defaultValue={START.tolerance} label="Tolerance" {...TRIM_TOLERANCE} onChange={(tolerance) => change({ tolerance })} value={draft.tolerance} valueText={`${String(draft.tolerance)} of 255`} />
            </div>
            <span aria-hidden="true" className="numeric w-7 text-right text-[12px] text-primary">{draft.tolerance}</span>
          </div>
          <span className="text-[12px] text-secondary">Leave margin</span>
          <div className="w-24">
            <DraftNumberInput
              aria-label="Leave margin in pixels"
              inputRef={marginField}
              key={resets}
              label=""
              math
              max={Math.max(document.width, document.height)}
              min={0}
              onClamp={(typed, kept) => setNotice(clampNoticeText('Leave margin', typed, kept, 'px'))}
              onCommit={(margin) => { setNotice(null); setDraftProblem(null); setTypedMargin(null); change({ margin: Math.round(margin) }); }}
              onDraftProblem={(problem) => {
                setNotice(null);
                setDraftProblem(problem ? draftProblemText('Leave margin', problem, 'px') : null);
              }}
              onDraftValue={(margin) => { setNotice(null); setTypedMargin(margin === null ? null : Math.round(margin)); }}
              unit="px"
              value={draft.margin}
            />
          </div>
        </div>
        <ClampNotice text={draftProblem ?? notice} tone={draftProblem ? 'error' : 'info'} />
        {/* Lets Enter in the margin field submit while the visible action sits in the pinned footer. */}
        <button aria-hidden="true" className="sr-only" data-dialog-form-submit tabIndex={-1} type="submit" />
      </form>
    </Dialog>
    </>
  );
}
