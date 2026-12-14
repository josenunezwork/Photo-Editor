import * as Popover from '@radix-ui/react-popover';
import { Link2, Unlink2, X } from 'lucide-react';
import { useState } from 'react';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { MASK_PROPERTIES_COPY as COPY } from './maskPropertiesCopy';
import { useMaskViewStore } from '@/lib/layer/maskViewStore';
import { shortenName } from '@/lib/shell/copyFormat';
import { DraftNumberInput } from '@/ui/primitives/DraftNumberInput';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';

/**
 * A typed value outside [0, max] is held to the bound, and the line under the field says so, naming the number typed.
 * When the bound is already the shown value DraftNumberInput skips the commit; it is sent anyway (the store drops a
 * no-op without a History entry) so a clamped entry always reaches the mask the same way.
 */
function MaskNumber({ label, unit, value, max, onCommit }: { label: string; unit: string; value: number; max: number; onCommit: (value: number) => void }) {
  const [notice, setNotice] = useState<string | null>(null);
  const name = label.split(' (')[0]!;
  return <div className="space-y-1">
    <DraftNumberInput aria-label={label} label={label} min={0} max={max} step={1} value={value}
      onCommit={next => { setNotice(null); onCommit(next); }}
      onClamp={(typed, committed) => {
        if (committed === value) onCommit(committed);
        setNotice(clampNoticeText(name, typed, committed, unit) + ' You typed ' + typed.toLocaleString('en-US') + '.');
      }} />
    <ClampNotice text={notice} />
  </div>;
}

export function MaskProperties({ layer, documentId, maskActive }: { layer: Layer; documentId: string; maskActive: boolean }) {
  const setProperties = useEditorStore(state => state.setLayerMaskProperties);
  const toggleLinked = useEditorStore(state => state.toggleLayerMaskLinked);
  const view = useMaskViewStore();
  const document = useEditorStore(state => state.document);
  const [copyTarget, setCopyTarget] = useState('');
  const [copyResult, setCopyResult] = useState<string | null>(null);
  const destinations = document?.layers.filter(candidate => candidate.id !== layer.id && !candidate.locked) ?? [];
  const destinationId = destinations.some(candidate => candidate.id === copyTarget) ? copyTarget : destinations[0]?.id ?? '';
  const button = 'focus-ring rounded border border-control bg-input px-2 py-1 text-[12px] text-primary hover:bg-hover';
  const iconButton = 'focus-ring inline-flex items-center justify-center rounded border border-control bg-input p-1.5 text-primary hover:bg-hover';
  /** copyLayerMask returns nothing: a published document means it copied; a throw means the upload failed and was rolled back. */
  const copyMask = () => {
    const before = useEditorStore.getState().document;
    const name = destinations.find(candidate => candidate.id === destinationId)?.name ?? '';
    try {
      useEditorStore.getState().copyLayerMask(layer.id, destinationId);
      setCopyResult(useEditorStore.getState().document !== before ? COPY.copied(shortenName(name)) : COPY.notCopied);
    } catch {
      setCopyResult(COPY.copyFailed);
    }
  };
  return <Popover.Root onOpenChange={() => setCopyResult(null)}>
    <Popover.Trigger asChild>
    <button type="button" className="focus-ring shrink-0 rounded border border-border bg-input px-2 py-1 text-left text-[12px] text-primary hover:bg-hover">
      <span className="font-semibold">{COPY.properties}</span>
      <span role="status" className="block text-[11px] text-secondary">{maskActive ? COPY.maskTarget : COPY.pixelTarget}</span>
    </button>
    </Popover.Trigger>
    <Popover.Portal>
    <Popover.Content aria-label={COPY.properties} side="left" align="start" sideOffset={8} collisionPadding={12}
      className="z-50 max-h-[var(--radix-popover-content-available-height)] w-[272px] space-y-2 overflow-y-auto rounded border border-border bg-panel p-2 shadow-xl">
    <div className="flex items-center justify-between gap-2 text-[12px] text-primary">
      <span className="font-semibold">{COPY.properties}</span>
      <Popover.Close className={iconButton} aria-label={COPY.close} title={COPY.close}><X size={14} aria-hidden /></Popover.Close>
    </div>
    <div className="flex flex-wrap gap-1">
      <button className={button} type="button" aria-pressed={layer.maskProperties?.inverted ?? false}
        onClick={() => setProperties(layer.id, { inverted: !layer.maskProperties?.inverted })}>{COPY.invert}</button>
      <button className={iconButton} type="button" aria-pressed={layer.maskLinked}
        aria-label={layer.maskLinked ? COPY.linked : COPY.unlinked} title={layer.maskLinked ? COPY.linked : COPY.unlinked}
        onClick={() => toggleLinked(layer.id)}>{layer.maskLinked ? <Link2 size={14} aria-hidden /> : <Unlink2 size={14} aria-hidden />}</button>
      {(['alone', 'overlay'] as const).map(mode => <button key={mode} className={button} type="button"
        aria-pressed={view.documentId === documentId && view.layerId === layer.id && view.mode === mode}
        onClick={() => view.toggle(documentId, layer.id, mode)}>{mode === 'alone' ? COPY.alone : COPY.overlay}</button>)}
    </div>
    <MaskNumber key={layer.id + ':feather'} label={COPY.feather} unit="px" max={1000} value={layer.maskProperties?.feather ?? 0} onCommit={feather => setProperties(layer.id, { feather })} />
    <MaskNumber key={layer.id + ':density'} label={COPY.density} unit="%" max={100} value={Math.round((layer.maskProperties?.density ?? 1) * 1000) / 10} onCommit={density => setProperties(layer.id, { density: density / 100 })} />
    {destinations.length > 0 ? <details className="text-[12px] text-secondary">
      <summary className="focus-ring cursor-pointer rounded">{COPY.copyOpen}</summary>
      <div className="mt-2 flex gap-1">
        <select aria-label={COPY.copyTo} value={destinationId} onChange={event => { setCopyTarget(event.target.value); setCopyResult(null); }}
          className="focus-ring min-w-0 flex-1 rounded border border-control bg-input p-1 text-primary">
          {destinations.map((candidate, index) => (
            <option key={candidate.id} value={candidate.id} aria-label={`${index + 1}. ${candidate.name}`} title={candidate.name}>
              {index + 1}. {shortenName(candidate.name)}
            </option>
          ))}
        </select>
        <button className={button} type="button" onClick={copyMask}>{COPY.copy}</button>
      </div>
      {copyResult ? <p role="status" data-mask-copy-result="" className="mt-1 text-primary">{copyResult}</p> : null}
      <p className="mt-1">{COPY.copyHint}</p>
    </details> : null}
    <p className="text-[11px] text-secondary">{COPY.hint}</p>
    <p className="text-[11px] text-secondary">{COPY.selectionHint}</p>
    </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
