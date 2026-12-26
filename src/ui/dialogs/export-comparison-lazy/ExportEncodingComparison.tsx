import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check } from 'lucide-react';

import type { ExportFormat } from '@/lib/export/exportFormats';
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { Slider } from '@/ui/primitives/Slider';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { EXPORT_PREVIEW_SEAT_CLASS, type ComparedEncoding, type ComparedFile, type ExportEncodingComparisonProps } from '@/ui/dialogs/exportEncodingComparisonOwner';
import { exportFormatUsesQuality } from '@/ui/dialogs/exportFormatSetModel';
import { ExportPreviewToolbar } from '@/ui/dialogs/ExportPreviewToolbar';
import { createExportPreviewView } from '@/ui/dialogs/exportPreviewView';
import { PREVIEW_PLATE_CLASS, PreviewBusy, exportSizeText } from '@/ui/dialogs/exportPreviewStatus';
import { ExportPreviewViewport } from '@/ui/dialogs/ExportPreviewViewport';
import { EXPORT_ENCODING_COMPARISON_COPY as COPY } from './exportEncodingComparisonCopy';

type Side = 0 | 1;
type Pair = readonly [ComparedEncoding, ComparedEncoding];
const other = (side: Side): Side => side === 0 ? 1 : 0;
const usesQuality = (format: ExportFormat) => exportFormatUsesQuality(format, 'white');
const sameEncoding = (a: ComparedEncoding, b: ComparedEncoding) => a.format === b.format && (a.quality === b.quality || !usesQuality(a.format));

/** How long a quality must hold before it is encoded. */
const ENCODE_SETTLE_MS = 120;
/** A press that moves further than this drags the picture instead of choosing it. */
const CLICK_SLOP = 4;

/** The file for one side. The last one stays, marked old, until the next is ready. */
function useComparedFile(encoding: ComparedEncoding, settings: string, encode: ExportEncodingComparisonProps['encode']) {
  const [made, setMade] = useState<{ key: string; file: ComparedFile | null; url: string | null } | null>(null);
  const encodeRef = useRef(encode);
  encodeRef.current = encode;
  const { format } = encoding;
  const quality = usesQuality(format) ? encoding.quality : 1;
  const key = JSON.stringify([settings, format, quality]);
  const first = made === null;
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void encodeRef.current({ format, quality }, controller.signal).catch(() => null).then((file) => {
        if (!controller.signal.aborted) setMade({ key, file, url: file && URL.createObjectURL(file.blob) });
      });
    }, first ? 0 : ENCODE_SETTLE_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `first` only sets the wait of the encode that `key` starts.
  }, [format, key, quality]);
  useEffect(() => () => { if (made?.url) URL.revokeObjectURL(made.url); }, [made]);
  return { file: made?.file ?? null, url: made?.url ?? null, settled: made?.key === key };
}

/** Two pictures of the same place, each with its format, quality and size. The chosen one is what Export writes. */
export function ExportEncodingComparison({ current, formats, settings, startQuality, encode, onChoose, onClose, exporting, backdrop }: ExportEncodingComparisonProps) {
  const [view] = useState(() => {
    const created = createExportPreviewView();
    // Compression shows at the file's own pixels, not in a fitted picture.
    created.actual();
    return created;
  });
  const [chosen, setChosen] = useState<Side>(0);
  const [pair, setPair] = useState<Pair>(() => {
    const format: ExportFormat = current.format === 'jpeg' ? 'webp' : 'jpeg';
    return [current, { format, quality: startQuality(format) }];
  });
  const put = (side: Side, encoding: ComparedEncoding) => setPair((now) => side === 0 ? [encoding, now[1]] : [now[0], encoding]);
  // The settings beside the pictures can change the export too; the chosen picture follows them.
  const { format, quality } = current;
  useLayoutEffect(() => {
    if (!sameEncoding(pair[chosen], { format, quality })) put(chosen, { format, quality });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Only a change of the export itself moves the chosen picture.
  }, [format, quality]);
  const left = useComparedFile(pair[0], settings, encode);
  const right = useComparedFile(pair[1], settings, encode);
  const cards = useRef<(HTMLButtonElement | null)[]>([]);
  const pressRef = useRef<{ x: number; y: number } | null>(null);
  const choose = (side: Side) => {
    if (exporting || side === chosen) return;
    setChosen(side);
    onChoose(pair[side]);
  };
  const move = (event: KeyboardEvent) => {
    if (!event.key.startsWith('Arrow') || exporting) return;
    event.preventDefault();
    cards.current[other(chosen)]?.focus();
    choose(other(chosen));
  };
  const isPlainEnter = (event: KeyboardEvent) =>
    event.key === 'Enter' && !event.defaultPrevented && !event.repeat && !event.nativeEvent.isComposing
    && event.nativeEvent.keyCode !== 229 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
  const handleComparisonKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!isPlainEnter(event) || !(event.target instanceof Element)) return;
    const sideNode = event.target.closest<HTMLElement>('[data-export-compared-side]');
    if (!sideNode || !event.target.closest('button[role="radio"], [role="slider"]')) return;
    event.preventDefault();
    event.stopPropagation();
    if (exporting) return;
    choose(sideNode.dataset.exportComparedSide === '1' ? 1 : 0);
    onClose();
  };
  const handleToolbarKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!isPlainEnter(event) || !(event.target instanceof Element)) return;
    if (!event.target.closest('button[role="radio"][aria-checked="true"]')) return;
    event.preventDefault();
    event.stopPropagation();
    if (!exporting) onClose();
  };
  const rest = other(chosen);

  const picture = (side: Side) => {
    const encoding = pair[side];
    const { file, url, settled } = side === 0 ? left : right;
    const name = COPY.pictures[side]!;
    const label = EXPORT_IMAGE_COPY.formatNames[encoding.format];
    const lossy = usesQuality(encoding.format);
    const figure = `${Math.round(encoding.quality * 100).toString()}%`;
    return <div className="flex min-h-0 min-w-0 flex-col gap-1.5" data-export-compared={encoding.format} data-export-compared-side={side} key={side}>
      {/* The card under the picture is the control; pressing the picture itself is its larger target for a mouse. */}
      <div className="min-h-0 flex-1"
        onClick={(event) => {
          const from = pressRef.current;
          if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) <= CLICK_SLOP) choose(side);
        }}
        onPointerDownCapture={(event) => { pressRef.current = { x: event.clientX, y: event.clientY }; }}
        role="presentation" title={side === chosen ? undefined : COPY.choose}>
        <ExportPreviewViewport alt={`${name}, ${label}`} backdrop={backdrop} label={name} size={null} src={url} updating={!settled} view={view}>
          <PreviewBusy active={!settled} label={COPY.working} />
          {file?.part ? <div className={`${PREVIEW_PLATE_CLASS} bottom-3 left-3`}>{COPY.part}</div> : null}
          {settled && !file ? <p className="absolute inset-x-4 top-1/3 text-center text-[12px] leading-4 text-secondary" role="alert">{COPY.failed}</p> : null}
        </ExportPreviewViewport>
      </div>
      <button aria-checked={side === chosen} aria-disabled={exporting || undefined}
        className={`${choiceCard(side === chosen)} flex h-10 shrink-0 items-center gap-2 rounded px-3 text-left`}
        onClick={() => choose(side)} onKeyDown={move} ref={(node) => { cards.current[side] = node; }}
        role="radio" tabIndex={side === chosen ? 0 : -1} type="button">
        <span aria-hidden="true" className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${side === chosen ? 'bg-action text-on-action' : 'bg-control-fill-hover'}`}>
          {side === chosen ? <Check className="h-2.5 w-2.5" strokeWidth={3} /> : null}
        </span>
        <span className="text-[13px] font-medium text-primary">{label}</span>
        {lossy ? <span className="numeric text-[12px] tabular-nums text-secondary">{figure}</span> : null}
        <span className={`numeric ml-auto whitespace-nowrap text-[15px] font-semibold tabular-nums text-primary ${settled ? '' : 'opacity-50'}`}>{file ? exportSizeText(file.size) : '—'}</span>
      </button>
      <div className="flex h-6 shrink-0 items-center px-1">
        {lossy ? <div className="min-w-0 flex-1"><Slider disabled={exporting} label={COPY.quality(name)} max={100} min={1}
          onChange={(value) => {
            const next = { format: encoding.format, quality: value / 100 };
            put(side, next);
            if (side === chosen) onChoose(next);
          }} value={Math.round(encoding.quality * 100)} valueText={figure} /></div>
          : <span className="truncate text-[11px] leading-4 text-muted">{COPY.lossless}</span>}
      </div>
    </div>;
  };

  return <>
    <div aria-label={COPY.title} className={`${EXPORT_PREVIEW_SEAT_CLASS} grid grid-cols-2 grid-rows-[minmax(0,1fr)] gap-2`} data-export-comparison="" onKeyDown={handleComparisonKeyDown} role="radiogroup">
      {picture(0)}{picture(1)}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1" onKeyDown={handleToolbarKeyDown}>
      <ExportPreviewToolbar actualPixelsUnavailable={null} original={null} view={view}>
        <span className="flex items-center gap-2">
          <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.compareWith}</span>
          <ToggleGroup coarse="floor" label={COPY.otherFormat} value={pair[rest].format}
            items={formats.map((value) => ({ value, label: EXPORT_IMAGE_COPY.formatNames[value] }))}
            onValueChange={(value) => { put(rest, { format: value as ExportFormat, quality: startQuality(value as ExportFormat) }); }} />
        </span>
      </ExportPreviewToolbar>
      <button className={BUTTON_SECONDARY} onClick={onClose} type="button">{COPY.close}</button>
    </div>
  </>;
}
