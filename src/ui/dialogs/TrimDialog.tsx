import { useEffect, useId, useRef, useState } from 'react';
import { Scissors } from 'lucide-react';

import type { FrameSide } from '@/lib/document/canvasFrame';
import { scanForTrim, startingTrimBasis, trimResult, type TrimBasis, type TrimScan, type TrimSettings } from '@/lib/document/trimScan';
import { arrowText, dimensionText } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TRIM_COPY } from '@/ui/canvas/trimCopy';
import { Checkbox, Dialog, DraftNumberInput, Slider, ToggleGroup } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';

import { FrameDialogFooter } from './FrameDialogFooter';
import { FrameMiniature, usePhotoThumbnail } from './FrameMiniature';
import { useDialogVisit } from './useDialogVisit';

const BASIS_ITEMS: Array<{ label: string; value: TrimBasis }> = [
  { label: 'Transparent pixels', value: 'transparent' },
  { label: 'Top-left color', value: 'top-left' },
  { label: 'Bottom-right color', value: 'bottom-right' },
];
const SIDE_ITEMS: ReadonlyArray<{ label: string; side: FrameSide }> = [
  { label: 'Top', side: 'top' }, { label: 'Bottom', side: 'bottom' }, { label: 'Left', side: 'left' }, { label: 'Right', side: 'right' },
];

/** A null basis means nobody has chosen: the photo's own border decides once it is read. */
type Draft = Omit<TrimSettings, 'basis'> & { readonly basis: TrimBasis | null };
/** The starting tolerance forgives JPEG noise in a plain border. */
const START: Draft = { basis: null, margin: 0, sides: { bottom: true, left: true, right: true, top: true }, tolerance: 8 };

/** Every row and column of the photo, read on this device. `undefined` while reading, null when it could not be read. */
function useTrimScan(document: Document, open: boolean): TrimScan | null | undefined {
  const read = useCanvasActions()?.readExportPreviewPixels;
  const [scan, setScan] = useState<TrimScan | null | undefined>(undefined);
  const { height, layers, width } = document;
  useEffect(() => {
    if (!open) return;
    const live = useEditorStore.getState().document;
    if (!read || !live) { setScan(null); return; }
    const controller = new AbortController();
    setScan(undefined);
    void scanForTrim({ height, width }, async (rect) => (
      await read({ document: live, rect, revision: live.revision, scope: 'document', signal: controller.signal })
    )?.data ?? null)
      .catch(() => null)
      .then((result) => { if (!controller.signal.aborted) setScan(result); });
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
  const scan = useTrimScan(document, open);
  const thumbnail = usePhotoThumbnail(open);
  const [draft, setDraft] = useState(START);
  /** The margin as typed so far, shown on the photo before it is committed. */
  const [typedMargin, setTypedMargin] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const change = (next: Partial<Draft>) => setDraft((current) => ({ ...current, ...next }));

  const basis = draft.basis ?? (scan ? startingTrimBasis(scan) : 'transparent');
  const result = scan ? trimResult(scan, { ...draft, basis, margin: typedMargin ?? draft.margin }) : null;
  const rect = result?.kind === 'trim' ? result.rect : null;
  const refusal = scan === null ? TRIM_COPY.failed
    : result === null ? TRIM_COPY.reading
      : !Object.values(draft.sides).includes(true) ? TRIM_COPY.sides
        : result.kind === 'trim' ? null : TRIM_COPY[result.kind];

  const submit = () => {
    if (!rect || refusal) return;
    actions?.trimCanvas?.(rect);
    onOpenChange(false);
  };

  return (
    <Dialog
      footer={(
        <FrameDialogFooter
          actionLabel={TRIM_COPY.action}
          atStart={draft === START}
          disabledReason={refusal}
          formId={formId}
          onCancel={() => onOpenChange(false)}
          onReset={() => { setDraft(START); setTypedMargin(null); setNotice(null); }}
        />
      )}
      icon={Scissors}
      initialFocusRef={marginField}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={`${document.name.trim() || 'Untitled'} · ${dimensionText(document.width, document.height)}`}
      surfaceWidthClass="w-[min(520px,calc(100vw-24px))]"
      title={TRIM_COPY.title}
      tone="tool"
    >
      <form className="space-y-4" id={formId} onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <div className="space-y-2">
          <div className="grid place-items-center">
            <FrameMiniature
              cuts={false}
              frame={rect ?? { height: document.height, width: document.width, x: 0, y: 0 }}
              height={190}
              photo={document}
              thumbnail={thumbnail}
              width={420}
            />
          </div>
          <div aria-live="polite" className="min-h-4 text-center text-[12px] leading-4 text-secondary">
            {refusal ?? (rect ? (
              <span className="numeric font-medium text-primary">
                {arrowText(dimensionText(document.width, document.height, ''), dimensionText(rect.width, rect.height))}
              </span>
            ) : null)}
          </div>
        </div>
        <div className="grid grid-cols-[76px_minmax(0,1fr)] items-center gap-x-2 gap-y-3">
          <span className="text-[12px] text-secondary">Based on</span>
          <ToggleGroup items={BASIS_ITEMS} label="Based on" onValueChange={(value) => change({ basis: value as TrimBasis })} value={basis} />
          <span className="text-[12px] text-secondary">Sides</span>
          <div aria-label="Sides to trim" className="flex flex-wrap gap-x-5" role="group">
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
              <Slider label="Tolerance" max={100} min={0} onChange={(tolerance) => change({ tolerance })} value={draft.tolerance} />
            </div>
            <span aria-hidden="true" className="numeric w-7 text-right text-[12px] text-primary">{draft.tolerance}</span>
          </div>
          <span className="text-[12px] text-secondary">Leave margin</span>
          <div className="w-24">
            <DraftNumberInput
              aria-label="Leave margin in pixels"
              inputRef={marginField}
              label=""
              math
              max={Math.max(document.width, document.height)}
              min={0}
              onClamp={(typed, kept) => setNotice(clampNoticeText('Leave margin', typed, kept, 'px'))}
              onCommit={(margin) => { setNotice(null); setTypedMargin(null); change({ margin: Math.round(margin) }); }}
              onDraftValue={(margin) => { setNotice(null); setTypedMargin(margin === null ? null : Math.round(margin)); }}
              unit="px"
              value={draft.margin}
            />
          </div>
        </div>
        <ClampNotice text={notice} />
        {/* Lets Enter in the margin field submit while the visible action sits in the pinned footer. */}
        <button aria-hidden="true" className="sr-only" data-dialog-form-submit tabIndex={-1} type="submit" />
      </form>
    </Dialog>
  );
}
