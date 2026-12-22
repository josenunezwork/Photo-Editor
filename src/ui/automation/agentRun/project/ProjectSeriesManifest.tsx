import { Checkbox } from '@/ui/primitives/Checkbox';
import { useEffect, useRef, useState } from 'react';
import type { CreativeSeriesAcceptanceV1, CreativeSeriesIntentV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { digestCreativeSeriesManifestV1, parseCreativeSeriesAcceptanceV1 } from '@/lib/automation/agent/creative/creativeSeriesManifest';
import type { ProjectSeriesPreparedViewV1 } from '@/lib/automation/agent/project/projectSeriesAdaptation';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { PROJECT_SERIES_MANIFEST_COPY as COPY, PROJECT_SERIES_EXCEPTION_COPY } from './projectSeriesManifestCopy';

export interface ProjectSeriesManifestProps {
  readonly prepared: ProjectSeriesPreparedViewV1;
  readonly intent: CreativeSeriesIntentV1;
  readonly titles?: ReadonlyMap<string, string>;
  /** Host binds this exact prepared instance and private artifacts to its separate one-use grant. */
  readonly onAccept: (acceptance: CreativeSeriesAcceptanceV1, signal: AbortSignal) => Promise<'submitted' | 'refused' | 'uncertain'>;
}

export function ProjectSeriesManifest({ prepared, intent, titles, onAccept }: ProjectSeriesManifestProps): JSX.Element {
  const [verified, setVerified] = useState<ProjectSeriesPreparedViewV1 | null>(null);
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const [inspected, setInspected] = useState<string | null>(null);
  const [status, setStatus] = useState<'checking' | 'ready' | 'invalid' | 'pending' | 'submitted' | 'refused' | 'uncertain'>('checking');
  const accepted = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const current = useRef(prepared); current.current = prepared;
  useEffect(() => {
    let alive = true;
    accepted.current = false;
    controller.current?.abort(); controller.current = new AbortController();
    setVerified(null); setStatus('checking'); setInspected(null);
    setSelectedIds(prepared.manifest.targets.filter((target) => target.disposition === 'candidate').map((target) => target.documentRefId));
    void digestCreativeSeriesManifestV1(prepared.manifest, intent).then((digest) => {
      if (!alive) return;
      const inspectable = prepared.manifest.targets.every((target) => target.disposition !== 'candidate'
        || Boolean(prepared.previewUrls.get(target.documentRefId) && prepared.artifacts.get(target.documentRefId)));
      if (digest !== prepared.manifestDigest || !inspectable) { setStatus('invalid'); return; }
      setVerified(prepared); setStatus('ready');
    });
    return () => { alive = false; controller.current?.abort(); };
  }, [prepared, intent]);
  const targets = prepared.manifest.targets;
  const selected = targets.find((target) => target.documentRefId === inspected) ?? targets[0];
  const candidateIds = targets.filter((target) => target.disposition === 'candidate').map((target) => target.documentRefId);
  const chosen = candidateIds.filter((id) => selectedIds.includes(id));
  const disabled = status !== 'ready' || verified !== prepared;
  const accept = async () => {
    if (disabled || accepted.current || !controller.current) return;
    const acceptance = parseCreativeSeriesAcceptanceV1({ manifestDigest: prepared.manifestDigest, selectedTargetIds: chosen, selectedCount: chosen.length }, prepared.manifest, prepared.manifestDigest);
    if (!acceptance) return;
    accepted.current = true; setStatus('pending');
    try {
      const result = await onAccept(acceptance, controller.current.signal);
      if (current.current === prepared && !controller.current.signal.aborted) setStatus(result);
    } catch {
      if (current.current === prepared && !controller.current.signal.aborted) setStatus('uncertain');
    }
  };
  return <section aria-label={COPY.heading} className="rounded border border-border bg-panel p-3" data-testid="project-series-manifest">
    <h3 className="text-[13px] font-medium text-primary">{COPY.heading}</h3>
    <p className="mt-1 text-[12px] leading-5 text-secondary">{COPY.introduction}</p>
    <p className="mt-2 text-[12px] text-primary">{COPY.count(chosen.length, candidateIds.length, targets.length)}</p>
    <ol aria-label={COPY.rows} className="mt-2 max-h-64 space-y-2 overflow-y-auto">
      {targets.map((target) => {
        const name = titles?.get(target.documentRefId) ?? target.documentRefId;
        const disposition = target.disposition === 'candidate' ? COPY.candidate : target.disposition === 'no-op' ? COPY.noop : target.disposition === 'excluded' ? COPY.excluded : COPY.exception;
        return <li className="rounded border border-border p-2" key={target.documentRefId}>
          <button aria-label={COPY.inspect(name)} aria-pressed={selected?.documentRefId === target.documentRefId} className="focus-ring min-h-7 w-full rounded px-1 text-left text-[12px] text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11" onClick={() => setInspected(target.documentRefId)} type="button"><span className="block break-words">{name}</span><span className="text-[11px] text-secondary">{disposition}</span></button>
          {target.disposition === 'candidate' ? <Checkbox rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" aria-label={COPY.choose(name)} checked={chosen.includes(target.documentRefId)} disabled={disabled} onChange={(event) => setSelectedIds((ids) => event.target.checked ? [...ids, target.documentRefId] : ids.filter((id) => id !== target.documentRefId))} label={COPY.choose(name)} /> : null}
          {target.disposition === 'candidate' ? <p className="mt-1 text-[11px] leading-5 text-secondary">{COPY.exposure(target.exposureMilliEv)}<br />{COPY.temperature(target.temperatureOffsetPermille)}</p> : null}
        </li>;
      })}
    </ol>
    {selected ? <div aria-label={COPY.selected} className="mt-3 border-t border-border pt-3" role="group">
      <h4 className="break-words text-[12px] font-medium text-primary">{titles?.get(selected.documentRefId) ?? selected.documentRefId}</h4>
      {prepared.previewUrls.get(selected.documentRefId) ? <img alt={selected.disposition === 'candidate' ? COPY.planned : COPY.before} className="mt-2 max-h-64 w-full rounded border border-border object-contain" src={prepared.previewUrls.get(selected.documentRefId)} /> : <p className="mt-2 text-[12px] text-secondary">{COPY.previewUnavailable}</p>}
      {selected.disposition === 'exception' ? <p className="mt-2 text-[12px] text-primary">{PROJECT_SERIES_EXCEPTION_COPY[selected.reason]}</p> : null}
      <details className="mt-2 text-[11px] leading-5 text-secondary"><summary className="focus-ring min-h-7 cursor-pointer rounded py-1 text-primary [@media(pointer:coarse)]:min-h-11">{COPY.source}</summary><p className="break-all">{COPY.sourceDetails(selected.headTileId, selected.snapshotRevision, selected.groupId, selected.anchorRefId)}</p><p className="break-all">{COPY.intent(intent.id, intent.revision)}</p></details>
    </div> : null}
    <p className="mt-2 text-[11px] leading-5 text-secondary">{COPY.caveat}</p>
    <p className="mt-2 text-[11px] text-secondary">{COPY.keepOpen}</p>
    {candidateIds.length === 0 ? <p className="mt-2 text-[12px] text-secondary">{COPY.empty}</p> : null}
    <button className="btn btn-solid focus-ring mo-press mt-3 min-h-8 w-full rounded border border-action-border bg-action px-3 text-[12px] font-medium text-on-action hover:bg-action-hover [@media(pointer:coarse)]:min-h-11" disabled={disabled || chosen.length === 0} onClick={() => void accept()} type="button"><SteadyLabel busy={status === 'pending'} rest={COPY.accept(chosen.length)} working={COPY.pending} /></button>
    {status !== 'ready' && status !== 'pending' ? <p className="mt-2 text-[12px] text-secondary" role="status">{COPY[status]}</p> : null}
  </section>;
}
