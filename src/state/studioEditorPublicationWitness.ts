/** State-owned proof for Creative Studio's new-document-only publication. */
import { documentFileHandleBindingIdentity, documentFileHandleBindingMatches } from '@/lib/documentFileHandleRegistry';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore, type DocumentTabsState } from './documentTabsStore';
import { useEditorStore, type EditorDocumentSession } from './editorStore';
import type { StudioDigest, StudioPublicationCommitTokenV1, StudioSourceBindingV1 } from '@/lib/automation/studio/contracts';

export interface StudioEditorPublicationWitnessTokenV1 { readonly __studioEditorPublicationWitness: unique symbol; }
export interface StudioEditorPublicationReservationTokenV1 { readonly __studioEditorPublicationReservation: unique symbol; }
export interface StudioEditorPublicationBindingV1 {
  readonly commit: StudioPublicationCommitTokenV1;
  readonly sourceObject: object;
  readonly source: StudioSourceBindingV1;
  readonly generation: number;
  readonly sourceHistoryObject: object;
  readonly activationDigest: StudioDigest;
  readonly briefDigest: StudioDigest;
  readonly candidateDigest: StudioDigest;
  readonly previewDigest: StudioDigest;
  readonly decisionDigest: StudioDigest;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
}
interface TabBaseline { readonly id: string; readonly document: Document | null; readonly history: object; readonly dirty: boolean; readonly savedProjectName: string | null; readonly savedDocument: Document | undefined; readonly handleBinding: object | null; readonly title: string; readonly kind: string; readonly memoryBytes: number; readonly sessionEntries: readonly (readonly [string, unknown])[] | null; }
interface Reservation { readonly binding: StudioEditorPublicationBindingV1; readonly tabs: readonly TabBaseline[]; readonly activeTabId: string | null; readonly sourceDocument: Document; readonly sourceRevision: number; readonly sourceHistory: object; associationIssued: boolean; registrationAttempted: boolean; settled: boolean; revoked: boolean; }
interface Materializer { readonly reservation: Reservation; readonly tabId: string; readonly document: Document; readonly documentId: string; readonly history: object; }
interface Witness { readonly reservation: Reservation; readonly materializer: Materializer; consumed: boolean; }
const reservations = new WeakMap<object, Reservation>();
const reservationByCommit = new WeakMap<object, object>();
const witnesses = new WeakMap<object, Witness>();
function transitionIdle(): boolean { try { useEditorStore.getState().assertDocumentTransitionIdle(); return true; } catch { return false; } }

function sessionEntries(value: EditorDocumentSession | null | undefined): readonly (readonly [string, unknown])[] | null { return value ? Object.freeze(Object.keys(value).sort().map((key) => Object.freeze([key, (value as unknown as Record<string, unknown>)[key]] as const))) : null; }
function baseline(state: DocumentTabsState): readonly TabBaseline[] { return state.tabs.map((tab) => ({ id: tab.id, document: tab.session?.document ?? null, history: tab.session?.history ?? null as unknown as object, dirty: tab.dirty, savedProjectName: tab.session?.savedProjectName ?? null, savedDocument: state.savedDocumentByTabId.get(tab.id), handleBinding: tab.session?.document ? documentFileHandleBindingIdentity(tab.id, tab.session.document) : null, title: tab.title, kind: tab.kind, memoryBytes: tab.memoryBytes, sessionEntries: sessionEntries(tab.session) })); }
function sameSessionSnapshot(left: readonly (readonly [string, unknown])[] | null, right: EditorDocumentSession | null | undefined): boolean { const entries = sessionEntries(right); if (left === null || entries === null) return left === entries; return left.length === entries.length && left.every(([key, value], index) => entries[index]?.[0] === key && entries[index]?.[1] === value); }
function matchesBaseline(reservation: Reservation, tabs: DocumentTabsState): boolean {
  if (tabs.activeTabId === null || reservation.tabs.some((tab) => !tabs.tabs.some((current) => current.id === tab.id))) return false;
  for (const expected of reservation.tabs) {
    const actual = tabs.tabs.find((tab) => tab.id === expected.id);
    if (!actual || actual.title !== expected.title || actual.kind !== expected.kind || actual.memoryBytes !== expected.memoryBytes || !sameSessionSnapshot(expected.sessionEntries, actual.session) || actual.session?.document !== expected.document || actual.session?.history !== expected.history || actual.dirty !== expected.dirty || (actual.session?.savedProjectName ?? null) !== expected.savedProjectName || tabs.savedDocumentByTabId.get(actual.id) !== expected.savedDocument || (actual.session?.document ? documentFileHandleBindingIdentity(actual.id, actual.session.document) : null) !== expected.handleBinding) return false;
  }
  return true;
}
/** Called before materialization. It is intentionally useless without the core's private commit. */
export function reserveStudioEditorPublicationV1(binding: StudioEditorPublicationBindingV1): StudioEditorPublicationReservationTokenV1 | null {
  const editor = useEditorStore.getState(); const tabs = useDocumentTabsStore.getState();
  if (!Number.isSafeInteger(binding.canvasWidth) || !Number.isSafeInteger(binding.canvasHeight) || binding.canvasWidth < 1 || binding.canvasHeight < 1 || !transitionIdle() || !editor.document || editor.document !== binding.sourceObject || editor.document.revision !== binding.source.sourceRevision || editor.history !== binding.sourceHistoryObject || !tabs.activeTabId || tabs.activeTabId === null || tabs.busy || tabs.transitioning || tabs.automationLease !== null || tabs.automationIsolation !== null) return null;
  const active = tabs.tabs.find((tab) => tab.id === tabs.activeTabId);
  if (!active || active.session?.document !== editor.document || active.session.history !== editor.history || active.dirty !== editor.dirty || active.session.savedProjectName !== editor.savedProjectName) return null;
  if (reservationByCommit.has(binding.commit)) return null;
  const token = Object.freeze({}) as StudioEditorPublicationReservationTokenV1;
  reservations.set(token, { binding: Object.freeze({ ...binding, source: Object.freeze({ ...binding.source }) }), tabs: baseline(tabs), activeTabId: tabs.activeTabId, sourceDocument: editor.document, sourceRevision: editor.document.revision, sourceHistory: editor.history, associationIssued: false, registrationAttempted: false, settled: false, revoked: false });
  reservationByCommit.set(binding.commit, token);
  return token;
}
function savedDestination(value: unknown): unknown { return value && typeof value === 'object' ? (value as Record<string, unknown>).savedProjectDestination ?? null : null; }
function resultStillExact(reservation: Reservation, materializer: Materializer, editor: ReturnType<typeof useEditorStore.getState>, tabs: DocumentTabsState): boolean {
  const active = tabs.activeTabId ? tabs.tabs.find((tab) => tab.id === tabs.activeTabId) : null;
  return transitionIdle() && materializer.document.id === materializer.documentId && materializer.document.width === reservation.binding.canvasWidth && materializer.document.height === reservation.binding.canvasHeight && !tabs.busy && !tabs.transitioning && tabs.automationLease === null && tabs.automationIsolation === null && !!active && active.id === materializer.tabId && active.kind === 'document' && active.dirty === true && active.session?.document === materializer.document && active.session.history === materializer.history && active.session.dirty === true && active.session.savedProjectName === null && savedDestination(active.session) === null && !tabs.savedDocumentByTabId.has(active.id) && editor.document === materializer.document && editor.history === materializer.history && editor.dirty === true && editor.savedProjectName === null && savedDestination(editor) === null && !documentFileHandleBindingMatches(active.id, materializer.document) && matchesBaseline(reservation, tabs);
}
/** Called synchronously after the host's normal new-tab transition. It discovers, never trusts, the result. */
export function settleStudioEditorPublicationV1(token: StudioEditorPublicationReservationTokenV1): StudioEditorPublicationWitnessTokenV1 | null {
  const reservation = reservations.get(token); if (!reservation || reservation.settled || reservation.revoked || reservation.associationIssued || reservation.registrationAttempted) return null; reservation.associationIssued = true; reservation.registrationAttempted = true; reservation.settled = true;
  const editor = useEditorStore.getState(); const tabs = useDocumentTabsStore.getState();
  const additions = tabs.tabs.filter((tab) => !reservation.tabs.some((baselineTab) => baselineTab.id === tab.id));
  const active = tabs.activeTabId ? tabs.tabs.find((tab) => tab.id === tabs.activeTabId) : null;
  if (additions.length !== 1 || !active || additions[0] !== active || !active.session?.document || !active.session.history) return null;
  const materializer: Materializer = { reservation, tabId: active.id, document: active.session.document, documentId: active.session.document.id, history: active.session.history };
  if (!editor.document || editor.document === reservation.sourceDocument || !tabs.activeTabId || tabs.activeTabId === reservation.activeTabId || tabs.tabs.length !== reservation.tabs.length + 1 || !resultStillExact(reservation, materializer, editor, tabs)) return null;
  const sourceTab = tabs.tabs.find((tab) => tab.id === reservation.activeTabId);
  if (!sourceTab || sourceTab.session?.document !== reservation.sourceDocument || sourceTab.session.history !== reservation.sourceHistory || sourceTab.session.document.revision !== reservation.sourceRevision) return null;
  const witness = Object.freeze({}) as StudioEditorPublicationWitnessTokenV1; witnesses.set(witness, { reservation, materializer, consumed: false }); return witness;
}
/** Private core consumption: a cast/clone never resolves in this WeakMap. */
export function consumeStudioEditorPublicationWitnessV1(token: StudioEditorPublicationWitnessTokenV1, reservationToken: StudioEditorPublicationReservationTokenV1, binding: StudioEditorPublicationBindingV1): boolean {
  const witness = witnesses.get(token); if (!witness || witness.consumed || reservations.get(reservationToken) !== witness.reservation || reservationByCommit.get(binding.commit) !== reservationToken || witness.reservation.binding.commit !== binding.commit || witness.reservation.revoked) return false; witness.consumed = true;
  const editor = useEditorStore.getState(); const tabs = useDocumentTabsStore.getState(); const materialized = tabs.activeTabId && tabs.tabs.find((tab) => tab.id === tabs.activeTabId);
  return !!materialized && materialized.id === witness.materializer.tabId && resultStillExact(witness.reservation, witness.materializer, editor, tabs);
}
export function revokeStudioEditorPublicationReservationV1(token: StudioEditorPublicationReservationTokenV1): void { const reservation = reservations.get(token); if (reservation) reservation.revoked = true; }
