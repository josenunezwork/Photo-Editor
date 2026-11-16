import { useState } from 'react';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { MASK_PROPERTIES_COPY as COPY } from './maskPropertiesCopy';
import { useMaskViewStore } from '@/lib/layer/maskViewStore';

function MaskNumber({ label, value, max, onCommit }: { label: string; value: number; max: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return <label className="flex items-center justify-between gap-2 text-[12px] text-secondary">
    {label}<input aria-label={label} className="focus-ring w-20 rounded border border-control bg-input px-2 py-1 text-primary"
      type="number" min={0} max={max} step={1} value={draft ?? value} onChange={event => setDraft(event.target.value)}
      onBlur={() => { if (draft !== null && draft.trim() && Number.isFinite(Number(draft))) onCommit(Number(draft)); setDraft(null); }}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setDraft(null); } }} />
  </label>;
}

export function MaskProperties({ layer, documentId, maskActive }: { layer: Layer; documentId: string; maskActive: boolean }) {
  const setProperties = useEditorStore(state => state.setLayerMaskProperties);
  const toggleLinked = useEditorStore(state => state.toggleLayerMaskLinked);
  const view = useMaskViewStore();
  const document = useEditorStore(state => state.document);
  const [copyTarget, setCopyTarget] = useState('');
  const destinations = document?.layers.filter(candidate => candidate.id !== layer.id && !candidate.locked) ?? [];
  const destinationId = destinations.some(candidate => candidate.id === copyTarget) ? copyTarget : destinations[0]?.id ?? '';
  const button = 'focus-ring rounded border border-control bg-input px-2 py-1 text-[12px] text-primary hover:bg-hover';
  return <section aria-label="Mask properties" className="space-y-2 rounded border border-border p-2">
    <p role="status" className="text-[12px] font-semibold text-primary">{maskActive ? COPY.maskTarget : COPY.pixelTarget}</p>
    <div className="flex flex-wrap gap-1">
      <button className={button} type="button" aria-pressed={layer.maskProperties?.inverted ?? false}
        onClick={() => setProperties(layer.id, { inverted: !layer.maskProperties?.inverted })}>{COPY.invert}</button>
      <button className={button} type="button" aria-pressed={layer.maskLinked}
        onClick={() => toggleLinked(layer.id)}>{layer.maskLinked ? COPY.linked : COPY.unlinked}</button>
      {(['alone', 'overlay'] as const).map(mode => <button key={mode} className={button} type="button"
        aria-pressed={view.documentId === documentId && view.layerId === layer.id && view.mode === mode}
        onClick={() => view.toggle(documentId, layer.id, mode)}>{mode === 'alone' ? COPY.alone : COPY.overlay}</button>)}
    </div>
    <MaskNumber key={layer.id + ':feather'} label={COPY.feather} max={1000} value={layer.maskProperties?.feather ?? 0} onCommit={feather => setProperties(layer.id, { feather })} />
    <MaskNumber key={layer.id + ':density'} label={COPY.density} max={100} value={(layer.maskProperties?.density ?? 1) * 100} onCommit={density => setProperties(layer.id, { density: density / 100 })} />
    {destinations.length > 0 ? <details className="text-[12px] text-secondary">
      <summary className="focus-ring cursor-pointer rounded">{COPY.copyOpen}</summary>
      <div className="mt-2 flex gap-1">
        <select aria-label={COPY.copyTo} value={destinationId} onChange={event => setCopyTarget(event.target.value)}
          className="focus-ring min-w-0 flex-1 rounded border border-control bg-input p-1 text-primary">
          {destinations.map((candidate, index) => <option key={candidate.id} value={candidate.id}>{index + 1}. {candidate.name}</option>)}
        </select>
        <button className={button} type="button" onClick={() => useEditorStore.getState().copyLayerMask(layer.id, destinationId)}>{COPY.copy}</button>
      </div>
      <p className="mt-1">{COPY.copyHint}</p>
    </details> : null}
    <p className="text-[11px] text-secondary">{COPY.hint}</p>
    <p className="text-[11px] text-secondary">{COPY.selectionHint}</p>
  </section>;
}
