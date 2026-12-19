import { useEffect, useState } from 'react';
import { Select } from '@/ui/primitives/Select';
import { Checkbox } from '@/ui/primitives/Checkbox';
import type { CollectionEdition, CollectionEditionSlot, CollectionEditionTaskLink, CollectionEditionSubsetLink } from '@/lib/automation/generalImage/collection/collectionEditionTypes';
import type { CollectionEditionDeliverySummary } from '@/lib/automation/generalImage/collection/collectionEditionDeliveryActions';
import type { CollectionEditionPixelRecovery } from '@/lib/automation/generalImage/collection/collectionEditionPixels';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { COLLECTION_EDITION_COPY as COPY } from './collectionEditionCopy';

interface Props {
  readonly taskLinks: readonly CollectionEditionTaskLink[]; readonly subsetLinks: readonly CollectionEditionSubsetLink[];
  readonly onCheckAdmission: (link: CollectionEditionSubsetLink) => void; readonly onOpenBatch: (link: CollectionEditionSubsetLink) => void;
  readonly editions: readonly CollectionEdition[]; readonly edition: CollectionEdition | null;
  readonly busy: boolean; readonly disabled: boolean; readonly canRepair: boolean; readonly workflowLocked: boolean;
  readonly destinationAccess: 'unsupported' | 'missing' | PermissionState | null; readonly destinationReady: boolean;
  readonly outcome: CollectionEditionDeliverySummary | null;
  readonly artifactDestinationAccess: 'unsupported' | 'missing' | PermissionState | null; readonly artifactDestinationReady: boolean;
  readonly artifactOutcome: Readonly<{ memberId: string; artifactId: string; status: 'written' | 'delivery-uncertain'; released: boolean }> | null;
  readonly onArtifactDestination: () => void; readonly onArtifactRenew: () => void;
  readonly onArtifactDeliver: (slot: CollectionEditionSlot) => void; readonly onArtifactReconcile: (slot: CollectionEditionSlot) => void;
  readonly recovery: readonly CollectionEditionPixelRecovery[]; readonly onCancelReservation: (reservationId: string) => void;
  readonly onSelect: (edition: CollectionEdition) => void; readonly onCreate: () => void; readonly onFreeze: () => void;
  readonly onAttach: (slot: CollectionEditionSlot, file: File) => void;
  readonly onRepair: (slot: CollectionEditionSlot) => void;
  readonly onSubset: (memberIds: readonly string[], correction: string) => void;
  readonly onDestination: () => void; readonly onRenew: () => void; readonly onExport: () => void; readonly onReconcile: () => void; readonly onStop: () => void;
}

/** Edition membership and recorded review evidence remain separate from checked file delivery. */
const NONE = '__none__';
export function CollectionEditionPanel(props: Readonly<Props>) {
  const { edition, busy, disabled } = props;
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [correction, setCorrection] = useState('');
  useEffect(() => { setPage(0); setSelected([]); setCorrection(''); }, [edition?.contentDigest]);
  const locked = disabled || busy;
  const pages = Math.max(1, Math.ceil((edition?.slots.length ?? 0) / 25));
  const button = `${ASK_CONTROL_CLASS}`;
  const unresolvedAdmission = props.subsetLinks.some(link => link.status === 'admission-pending' || link.status === 'admission-uncertain');
  return <section aria-label={COPY.title} aria-busy={busy} className="grid gap-2 rounded bg-panel-raised p-3">
    <h4 className="font-medium">{COPY.title}</h4><p className="text-secondary">{COPY.meaning}</p>
    <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={locked || props.workflowLocked} onClick={props.onCreate}>{COPY.create}</button>{busy ? <button type="button" className={button} disabled={disabled} onClick={props.onStop}>{COPY.stop}</button> : null}</div>
    {props.editions.length ? <div className="grid gap-1">{COPY.edition}<Select label={COPY.edition} className="min-h-7 [@media(pointer:coarse)]:min-h-11" disabled={locked || props.workflowLocked} value={edition?.contentDigest ?? NONE}
      options={[{ value: NONE, label: COPY.selectEdition }, ...props.editions.map(value => ({ value: value.contentDigest, label: COPY.editionOption(value.editionId, value.revision, value.state) }))]}
      onChange={digest => { const next = props.editions.find(value => value.contentDigest === digest); if (next) props.onSelect(next); }} /></div> : <p className="p-6 text-center text-secondary">{COPY.empty}</p>}
    {edition ? <>
      {props.recovery.length ? <section aria-label={COPY.recovery} className="grid gap-2"><h5>{COPY.recovery}</h5><p className="text-secondary">{COPY.recoveryMeaning}</p>{props.recovery.map(row => <div key={row.reservationId} className="grid gap-1 rounded bg-panel p-3"><p>{COPY.reservation(row.width, row.height, row.reservedBytes)}</p>{row.artifact ? <p className="text-secondary">{row.referenced ? COPY.retainedLinked : COPY.retainedUnlinked}</p> : row.recoverable ? <button type="button" className={`${button} w-fit`} disabled={locked} onClick={() => props.onCancelReservation(row.reservationId)}>{COPY.cancelReservation}</button> : <p className="text-secondary">{COPY.reservationActive}</p>}</div>)}</section> : null}
      {props.taskLinks.length || props.subsetLinks.length ? <section aria-label={COPY.links} className="grid gap-2"><h5>{COPY.links}</h5><p className="text-secondary">{COPY.linkMeaning}</p>{props.taskLinks.map(link => <p key={link.linkId}>{COPY.taskLink(link.status)}</p>)}{props.subsetLinks.map(link => <div key={link.linkId} className="grid gap-1"><p>{COPY.subsetLink(link.status)}</p>{link.status === 'admission-pending' || link.status === 'admission-uncertain' ? <button type="button" className={`${button} w-fit`} disabled={locked} onClick={() => props.onCheckAdmission(link)}>{COPY.checkAdmission}</button> : <button type="button" className={`${button} w-fit`} disabled={locked} onClick={() => props.onOpenBatch(link)}>{COPY.openBatch}</button>}</div>)}</section> : null}
      <p>{COPY.membership(edition.slots.length)}</p><p className="text-secondary">{COPY.qualityMeaning}</p><p className="text-secondary">{COPY.reviewMeaning}</p>
      <section aria-label={COPY.artifactDelivery} className="grid gap-2"><h5>{COPY.artifactDelivery}</h5><p className="text-secondary">{COPY.artifactDeliveryMeaning}</p>{props.artifactDestinationAccess === 'unsupported' ? <p>{COPY.destinationUnsupported}</p> : <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={locked || props.artifactDestinationAccess !== 'missing'} onClick={props.onArtifactDestination}>{COPY.artifactDestination}</button>{props.artifactDestinationAccess && props.artifactDestinationAccess !== 'missing' ? <button type="button" className={button} disabled={locked} onClick={props.onArtifactRenew}>{COPY.artifactRenew}</button> : null}</div>}</section>
      <ul className="grid gap-2">{edition.slots.slice(page * 25, (page + 1) * 25).map(slot => <li key={slot.memberId} className="grid gap-2 rounded bg-panel p-3">
        <p className="break-words font-medium">{slot.label}</p>
        <div className="grid gap-1 text-secondary">{slot.reviews.length ? slot.reviews.map(review => <p key={review.reviewId}>{COPY.review(COPY.scopes[review.scope], COPY.verdicts[review.verdict])}</p>) : <p>{COPY.noReviews}</p>}</div>
        {slot.artifact ? <>
          <p className="text-secondary">{COPY.artifact(slot.artifact.identity.width, slot.artifact.identity.height)}</p><label className="grid gap-1">{COPY.chooseExact}<input type="file" accept="image/png" disabled={locked} onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) props.onAttach(slot, file); }} /><span className="text-secondary">{COPY.exactMeaning}</span></label>
          <Checkbox rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" disabled={locked || edition.state !== 'frozen'} checked={selected.includes(slot.memberId)} onChange={event => setSelected(previous => event.target.checked ? [...previous, slot.memberId] : previous.filter(id => id !== slot.memberId))} label={COPY.select(slot.label)} />
          <button type="button" className={`${button} w-fit`} disabled={locked || props.workflowLocked || !props.canRepair} onClick={() => props.onRepair(slot)}>{COPY.repair}</button>
          <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={locked || !props.artifactDestinationReady} onClick={() => props.onArtifactDeliver(slot)}>{COPY.artifactDeliver}</button><button type="button" className={button} disabled={locked || !props.artifactDestinationReady} onClick={() => props.onArtifactReconcile(slot)}>{COPY.artifactReconcile}</button></div>
          {props.artifactOutcome?.memberId === slot.memberId && props.artifactOutcome.artifactId === slot.artifact.identity.artifactId ? <p role="status">{props.artifactOutcome.status === 'written' ? COPY.artifactWritten : COPY.artifactUncertain} {props.artifactOutcome.released ? COPY.pixelsReleased : COPY.pixelsRetained}</p> : null}
        </> : <p className="text-secondary">{COPY.missing}</p>}
        <details><summary className="focus-ring min-h-7 cursor-pointer rounded px-2 py-1 transition-colors duration-150 ease-pro hover:bg-button-fill [@media(pointer:coarse)]:min-h-11">{COPY.history}</summary><div className="grid gap-2 break-words text-secondary"><p>{slot.selectionReason}</p><p>{COPY.provenance}</p><pre className="max-h-40 overflow-auto whitespace-pre-wrap pb-2 text-[11px]">{JSON.stringify(slot.artifact, null, 2)}</pre><p>{COPY.reviews}</p>{slot.reviews.length ? slot.reviews.map(review => <div key={review.reviewId} className="grid gap-1"><p>{COPY.review(COPY.scopes[review.scope], COPY.verdicts[review.verdict])}</p><pre className="max-h-40 overflow-auto whitespace-pre-wrap pb-2 text-[11px]">{JSON.stringify(review, null, 2)}</pre></div>) : <p>{COPY.noReviews}</p>}</div></details>
      </li>)}</ul>
      <nav aria-label={COPY.members} className="flex flex-wrap items-center gap-2"><button type="button" className={button} disabled={page === 0} onClick={() => setPage(value => value - 1)}>{COPY.previous}</button><span className="tabular-nums text-secondary">{COPY.page(page + 1, pages)}</span><button type="button" className={button} disabled={page + 1 >= pages} onClick={() => setPage(value => value + 1)}>{COPY.next}</button></nav>
      {edition.state === 'draft' ? <><p className="text-secondary">{COPY.freezeMeaning}</p><button type="button" className={`${button} w-fit`} disabled={locked || props.workflowLocked} onClick={props.onFreeze}>{COPY.freeze}</button></> : <>
        <p className="text-secondary">{COPY.correctionMeaning}</p><p>{COPY.selection(selected.length)}</p>
        <label className="grid gap-1">{COPY.correction}<textarea className="control-field focus-ring min-h-20 rounded bg-control-fill p-2 text-[12px] text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover" disabled={locked} value={correction} maxLength={300} onChange={event => setCorrection(event.target.value)} /></label>
        <p className="text-secondary">{COPY.subsetMeaning}</p>{unresolvedAdmission ? <p role="status">{COPY.subsetUncertain}</p> : null}<button type="button" className={`${button} w-fit`} disabled={locked || props.workflowLocked || unresolvedAdmission || !selected.length || !correction.trim()} onClick={() => props.onSubset(selected, correction.trim())}>{COPY.subset}</button>
        <p className="text-secondary">{COPY.exportMeaning}</p>
        {props.destinationAccess === 'unsupported' ? <p>{COPY.destinationUnsupported}</p> : <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={locked || props.destinationAccess !== 'missing'} onClick={props.onDestination}>{COPY.destination}</button>{props.destinationAccess && props.destinationAccess !== 'missing' ? <button type="button" className={button} disabled={locked} onClick={props.onRenew}>{COPY.renew}</button> : null}<button type="button" className={button} disabled={locked || !props.destinationReady} onClick={props.onExport}>{COPY.export}</button><button type="button" className={button} disabled={locked || !props.destinationReady} onClick={props.onReconcile}>{COPY.reconcile}</button></div>}
      </>}
    </> : null}
    {props.outcome ? <div role="status" className="grid gap-1"><p>{COPY.deliveryStates[props.outcome.status]}</p><p>{COPY.fileCounts(props.outcome.written, props.outcome.uncertain, props.outcome.requested)}</p><p>{COPY.deliveryDetails(props.outcome)}</p></div> : null}
  </section>;
}
