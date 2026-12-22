import type { CreativeReferenceProvenanceV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { CREATIVE_REFERENCE_COPY as copy } from './referenceCopy';

export function ReferenceProvenance({ provenance, available, sourceLabel, onInspect }: {
  readonly provenance: CreativeReferenceProvenanceV1;
  readonly available: boolean;
  readonly sourceLabel?: string;
  readonly onInspect?: () => void;
}) {
  return <div data-creative-reference-provenance={provenance.kind}>
    <p className="text-[12px] leading-4 text-secondary">{!available ? copy.unavailable : provenance.kind === 'local-image' ? copy.localSource : copy.versionSource}</p>
    {sourceLabel ? <p className="text-[12px] leading-4 text-primary">{sourceLabel}</p> : null}
    {onInspect ? <button type="button" disabled={!available} onClick={onInspect} className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 text-[12px] leading-4 font-medium text-primary hover:bg-button-fill-hover">{copy.inspect}</button> : null}
  </div>;
}
