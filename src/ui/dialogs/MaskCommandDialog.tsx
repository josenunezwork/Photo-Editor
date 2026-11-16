import { useState } from 'react';
import { useEditorStore } from '@/state/editorStore';
import { Dialog } from '@/ui/primitives';
import { MASK_COMMAND_COPY as COPY } from './maskCommandCopy';
import { closeMaskCommand, type MaskCommandRequest } from './maskCommandStore';

export function MaskCommandDialog({ request }: { request: MaskCommandRequest }) {
  const document = useEditorStore(state => state.document);
  const layer = request.document.layers.find(layer => layer.id === request.layerId)!;
  const destinations = request.document.layers.filter(candidate => candidate.id !== layer.id && !candidate.locked);
  const [value, setValue] = useState(String(request.kind === 'density' ? (layer.maskProperties?.density ?? 1) * 100 : layer.maskProperties?.feather ?? 0));
  const [target, setTarget] = useState(destinations[0]?.id ?? '');
  const current = document === request.document;
  const valid = current && (request.kind === 'copyTo' ? destinations.some(layer => layer.id === target) : value.trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= (request.kind === 'density' ? 100 : 1000));
  const title = request.kind === 'copyTo' ? COPY.copyTo : request.kind === 'density' ? COPY.density : COPY.feather;
  const label = request.kind === 'density' ? COPY.densityLabel : COPY.featherLabel;
  const keep = () => {
    if (!valid || useEditorStore.getState().document !== request.document) return;
    if (request.kind === 'copyTo') useEditorStore.getState().copyLayerMask(layer.id, target);
    else useEditorStore.getState().setLayerMaskProperties(layer.id, request.kind === 'density' ? { density: Number(value) / 100 } : { feather: Number(value) });
    closeMaskCommand();
  };
  return <Dialog open title={title} onOpenChange={open => { if (!open) closeMaskCommand(); }} footer={<div className="flex justify-end gap-2">
    <button className="focus-ring rounded border border-control px-3 py-2" onClick={closeMaskCommand} type="button">{COPY.cancel}</button>
    <button className="focus-ring rounded bg-accent px-3 py-2 text-on-accent disabled:opacity-50" disabled={!valid} onClick={keep} type="button">{COPY.keep}</button>
  </div>}>
    {!current ? <p role="status">{COPY.unavailable}</p> : null}
    {request.kind === 'copyTo' ? <label>{COPY.destination}<select aria-label={COPY.destination} value={target} onChange={event => setTarget(event.target.value)} className="ml-2 rounded border border-control bg-input p-2">
      {destinations.map(candidate => <option key={candidate.id} value={candidate.id}>{request.document.layers.indexOf(candidate) + 1}. {candidate.name}</option>)}
    </select></label> : <label>{label}<input aria-label={label} type="number" min={0} max={request.kind === 'density' ? 100 : 1000} value={value} onChange={event => setValue(event.target.value)} className="ml-2 w-24 rounded border border-control bg-input p-2" /></label>}
  </Dialog>;
}
