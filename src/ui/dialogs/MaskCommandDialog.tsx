import { Contrast, Copy, Feather } from 'lucide-react';
import { useRef, useState } from 'react';
import { shortenName } from '@/lib/shell/copyFormat';
import { useEditorStore } from '@/state/editorStore';
import { Dialog, DialogButtons, DraftNumberInput, Select, Slider } from '@/ui/primitives';
import { MASK_COMMAND_COPY as COPY } from './maskCommandCopy';
import { ClampNotice, clampNoticeText } from './SizeOnlyDialog';
import { closeMaskCommand, type MaskCommandRequest } from './maskCommandStore';

const FEATHER_MAX = 1000;
const DENSITY_MAX = 100;

export function MaskCommandDialog({ request }: { request: MaskCommandRequest }) {
  const document = useEditorStore(state => state.document);
  const layer = request.document.layers.find(layer => layer.id === request.layerId)!;
  const destinations = request.document.layers.filter(candidate => candidate.id !== layer.id && !candidate.locked);
  const density = request.kind === 'density';
  const max = density ? DENSITY_MAX : FEATHER_MAX;
  const [value, setValue] = useState(density ? Math.round((layer.maskProperties?.density ?? 1) * 1000) / 10 : layer.maskProperties?.feather ?? 0);
  const [notice, setNotice] = useState<string | null>(null);
  const [target, setTarget] = useState(destinations[0]?.id ?? '');
  const fieldRef = useRef<HTMLInputElement>(null);
  const selectRef = useRef<HTMLButtonElement>(null);
  const current = document === request.document;
  const inRange = Number.isFinite(value) && value >= 0 && value <= max;
  // One line saying why the action is unavailable, so a disabled button is never silent.
  const reason = !current ? COPY.unavailable
    : request.kind === 'copyTo' ? (destinations.some(layer => layer.id === target) ? null : COPY.noDestination)
      : inRange ? null : density ? COPY.densityRange : COPY.featherRange;
  const title = request.kind === 'copyTo' ? COPY.copyTo : density ? COPY.density : COPY.feather;
  const action = request.kind === 'copyTo' ? COPY.copyMask : density ? COPY.setDensity : COPY.setFeather;
  const label = density ? COPY.densityLabel : COPY.featherLabel;
  const submit = () => {
    if (reason !== null || useEditorStore.getState().document !== request.document) return;
    if (request.kind === 'copyTo') useEditorStore.getState().copyLayerMask(layer.id, target);
    else useEditorStore.getState().setLayerMaskProperties(layer.id, density ? { density: value / 100 } : { feather: value });
    closeMaskCommand();
  };
  return <Dialog open title={title} icon={request.kind === 'copyTo' ? Copy : density ? Contrast : Feather} initialFocusRef={request.kind === 'copyTo' ? selectRef : fieldRef} onOpenChange={open => { if (!open) closeMaskCommand(); }}>
    <form className="space-y-4"
      onKeyDownCapture={event => { if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) event.stopPropagation(); }}
      onSubmit={event => { event.preventDefault(); submit(); }}>
      {request.kind === 'copyTo' ? <div className="space-y-1.5">
        <p className="text-[12px] text-secondary">{COPY.destination}</p>
        <Select label={COPY.destination} triggerRef={selectRef} value={target} onChange={setTarget} className="min-h-9 w-full"
          disabled={destinations.length === 0}
          options={destinations.map(candidate => {
            const ordinal = request.document.layers.indexOf(candidate) + 1;
            return { value: candidate.id, label: `${ordinal}. ${shortenName(candidate.name)}`, title: candidate.name, ariaLabel: `${ordinal}. ${candidate.name}` };
          })} />
      </div> : <div className="space-y-1.5">
        <p className="text-[12px] text-secondary">{label}</p>
        <div className="grid grid-cols-[1fr_84px] items-center gap-3">
          <Slider label={label} max={max} min={0} onChange={next => { setNotice(null); setValue(next); }} step={1} value={Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 0} />
          <DraftNumberInput aria-label={label} inputRef={fieldRef} label="" min={0} max={max} step={1} value={value}
            onClamp={(typed, committed) => setNotice(clampNoticeText(label.split(' (')[0]!, typed, committed, density ? '%' : 'px'))}
            onCommit={next => { setNotice(null); setValue(next); }} />
        </div>
      </div>}
      {request.kind === 'copyTo' ? null : <ClampNotice text={notice} />}
      {reason !== null ? <p role="status" className="text-[12px] text-secondary">{reason}</p> : null}
      <DialogButtons actionLabel={action} disabled={reason !== null} disabledReason={reason ?? undefined} onCancel={closeMaskCommand} />
    </form>
  </Dialog>;
}
