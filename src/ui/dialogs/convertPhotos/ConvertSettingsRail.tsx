import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';

import { isAvifExportSupported } from '@/lib/export/exportFormats';
import { carriesCameraData, LONG_EDGE_RANGE, type ConvertFormat, type ConvertSettings } from '@/lib/export/convertPhotos/convertPhotosModel';
import { ExportByteLimitField } from '@/ui/dialogs/ExportByteLimitField';
import type { ExportByteLimitDraft } from '@/ui/dialogs/exportByteLimitModel';
import { DraftNumberInput, Slider, Switch, ToggleGroup } from '@/ui/primitives';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

import { CONVERT_PHOTOS_COPY as COPY } from './convertPhotosCopy';

const FORMATS: { value: ConvertFormat; label: string }[] = [
  { value: 'jpeg', label: 'JPEG' }, { value: 'png', label: 'PNG' }, { value: 'webp', label: 'WebP' }, { value: 'avif', label: 'AVIF' }, { value: 'pdf', label: 'PDF' },
];

/** Each control says its own name to a screen reader; this one is for the eye. */
function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return <div className="flex items-start gap-2">
    <span aria-hidden="true" className="w-[4.5rem] shrink-0 text-[12px] leading-7 text-secondary">{label}</span>
    <div className="grid min-h-7 min-w-0 flex-1 gap-2">{children}</div>
  </div>;
}

function NumberField({ label, unit, min, max, value, onCommit }: {
  readonly label: string; readonly unit: string; readonly min: number; readonly max: number; readonly value: number; readonly onCommit: (next: number) => void;
}) {
  const [notice, setNotice] = useState<string | null>(null);
  return <>
    <DraftNumberInput aria-label={label} label="" max={max} min={min} onClamp={(typed, kept) => setNotice(clampNoticeText(label, typed, kept, unit))}
      onCommit={(next) => { setNotice(null); onCommit(next); }} unit={unit} value={value} />
    <ClampNotice text={notice} />
  </>;
}

export function ConvertSettingsRail({ settings, onChange, limit, onLimitChange, limitInvalid, openTabsOnly = false }: {
  readonly settings: ConvertSettings;
  readonly onChange: (change: Partial<ConvertSettings>) => void;
  readonly limit: ExportByteLimitDraft;
  readonly onLimitChange: Dispatch<SetStateAction<ExportByteLimitDraft>>;
  readonly limitInvalid: boolean;
  readonly openTabsOnly?: boolean;
}) {
  const { format, size, names } = settings;
  // As in Export: most browsers read this format but cannot write it.
  const [avif, setAvif] = useState(false);
  useEffect(() => {
    let live = true;
    void isAvifExportSupported().then((supported) => { if (live) setAvif(supported); });
    return () => { live = false; };
  }, []);
  const onePdf = format === 'pdf' && settings.onePdf;
  const text = (value: string, label: string, change: (typed: string) => Partial<ConvertSettings>) =>
    <input aria-label={label} className={TEXT_FIELD_CLASS.panel} onChange={(event) => onChange(change(event.currentTarget.value))} spellCheck={false} type="text" value={value} />;
  return <div className="space-y-4">
    <div className="grid gap-2">
      <ToggleGroup label={COPY.format} onValueChange={(value) => onChange({ format: value as ConvertFormat })} value={format}
        items={FORMATS.filter((item) => item.value !== 'avif' || avif)} />
      {format === 'pdf' ? <ToggleGroup label={COPY.pdfFiles} onValueChange={(value) => onChange({ onePdf: value === 'one' })} value={onePdf ? 'one' : 'each'}
        items={[{ value: 'one', label: COPY.onePdf }, { value: 'each', label: COPY.eachPdf }]} /> : null}
    </div>
    <Row label={COPY.size}>
      <ToggleGroup label={COPY.size} onValueChange={(value) => onChange({ size: value as ConvertSettings['size'] })} value={size}
        items={[{ value: 'original', label: COPY.original }, { value: 'long-edge', label: COPY.longEdge }, { value: 'percent', label: COPY.percent }]} />
      {size === 'long-edge' ? <>
        <NumberField key={size} label={COPY.longEdge} max={LONG_EDGE_RANGE[1]} min={LONG_EDGE_RANGE[0]} onCommit={(longEdge) => onChange({ longEdge: Math.round(longEdge) })} unit="px" value={settings.longEdge} />
        <p className="text-[11px] leading-4 text-secondary">{COPY.longEdgeHint}</p>
      </> : null}
      {size === 'percent' ? <NumberField key={size} label={COPY.percent} max={100} min={1} onCommit={(percent) => onChange({ percent })} unit="%" value={settings.percent} /> : null}
    </Row>
    {format === 'png' ? null : <Row label={COPY.quality}>
      <div className="flex min-h-7 items-center gap-2">
        <div className="min-w-0 flex-1"><Slider label={COPY.quality} max={100} min={10} onChange={(quality) => onChange({ quality })} value={settings.quality} valueText={`${settings.quality.toString()}%`} /></div>
        <span aria-hidden="true" className="numeric w-9 text-right text-[12px] tabular-nums text-primary">{settings.quality}%</span>
      </div>
    </Row>}
    <div className="flex items-center gap-2">
      <ExportByteLimitField disabled={false} draft={limit} hint={COPY.limitHint} invalid={limitInvalid} onDraftChange={onLimitChange} />
    </div>
    {onePdf ? <Row label={COPY.name}>{text(settings.pdfName, COPY.name, (pdfName) => ({ pdfName }))}</Row> : <Row label={COPY.names}>
      <ToggleGroup label={COPY.names} onValueChange={(value) => onChange({ names: value as ConvertSettings['names'] })} value={names}
        items={[{ value: 'original', label: COPY.original }, { value: 'ending', label: COPY.ending }, { value: 'numbered', label: COPY.numbered }]} />
      {names === 'ending' ? text(settings.ending, COPY.ending, (ending) => ({ ending })) : null}
      {names === 'numbered' ? text(settings.numbered, COPY.numbered, (numbered) => ({ numbered })) : null}
    </Row>}
    <Switch checked={settings.keepCameraData && carriesCameraData(format) && !openTabsOnly} disabled={!carriesCameraData(format) || openTabsOnly}
      disabledReason={carriesCameraData(format) ? COPY.noCameraDataOpenTabs : COPY.noCameraData}
      label={COPY.cameraData} onChange={(event) => onChange({ keepCameraData: event.target.checked })} />
  </div>;
}
