import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { assertLocalSpatialReviewSourceCurrent, type LocalSpatialReviewMaterialization } from '@/lib/automation/spatial/localSpatialReview';
import {
  buildRegionSuggestionRequestBindingV1,
  buildCurrentRegionSuggestionArtifactBindingV1,
  localSpatialReviewSourceDigest,
  regionSuggestionRequestBindingIsCurrentV1,
  type RegionSuggestionRequestBindingV1,
} from '@/lib/automation/spatial/regionSuggestionProvenance';
import { LocalPlanningFailureError, type LocalPlanningFailureCode } from '@/lib/automation/provider/localPlanningFailure';
import { buildRegionSuggestionPreview, type RegionSuggestionPreview } from '@/lib/automation/spatial/regionSuggestionPreview';
import { downloadBlob } from '@/lib/export/encode';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import type { LocalRegionCleanupRect } from './localRegionCleanupModel';
import { nextDistinctRegionSuggestionProposalIndex, nextRegionSuggestionProposalIndex, nextSuggestionLocalRegionId, regionSuggestionProposalMetrics, validRegionSuggestionQuery } from './regionSuggestionUiModel';

const MAX_ARTIFACT_AGE_MS = 10 * 60 * 1000;
const CLOSED_ERROR = 'Region suggestions could not be completed. Keep working with local regions or prepare a new suggestion preview.';
export const REGION_SUGGESTION_CONSENT_LABEL = 'Send one displayed preview-and-query request to Google.';
export const REGION_SUGGESTION_CONSENT_POLICY = 'The only user content sent to Google is exactly the displayed low-resolution PNG and exact query. It does not include a Before/After pair, full-resolution source, result, local file names or paths, project IDs, source hashes, or Library history. The browser never receives the API key; the local companion authenticates separately. Do not send sensitive imagery: on unpaid quota, content may be used to improve Google products; paid-service terms, charges, and abuse monitoring may apply.';

function regionSuggestionConsentDescribedBy(): string {
  return 'region-suggestion-consent-policy';
}

/**
 * Only closed, typed local-planning failures may receive a more specific
 * explanation. This intentionally never incorporates provider or transport
 * data, and every recovery still requires a new preview and fresh consent.
 */
export const REGION_SUGGESTION_FAILURE_MESSAGES: Readonly<Partial<Record<LocalPlanningFailureCode, string>>> = Object.freeze({
  busy: 'Optional region suggestions are busy right now. Keep working with local regions or prepare a new suggestion preview.',
  'invalid-plan': 'Optional region suggestions returned an unusable response. Keep working with local regions or prepare a new suggestion preview.',
  'malformed-ndjson': 'Optional region suggestions returned an unusable response. Keep working with local regions or prepare a new suggestion preview.',
  'provider-unavailable': 'Optional region suggestions are unavailable right now. Keep working with local regions or prepare a new suggestion preview.',
  'rate-limited': 'Optional region suggestions are temporarily rate-limited. Keep working with local regions or prepare a new suggestion preview.',
  timeout: 'The optional region suggestion request timed out. Keep working with local regions or prepare a new suggestion preview.',
});

export function regionSuggestionFailureMessage(error: unknown): string {
  if (!(error instanceof LocalPlanningFailureError)) return CLOSED_ERROR;
  return REGION_SUGGESTION_FAILURE_MESSAGES[error.code] ?? CLOSED_ERROR;
}

type PreparedRequest = {
  binding: RegionSuggestionRequestBindingV1;
  preview: { dataUrl: string; height: number; width: number };
  query: string;
  requestId: string;
  version: 1;
};
type SentRequest = PreparedRequest & { allowRemoteContent: true };
type SuggestionPhase = 'idle' | 'preparing' | 'requesting' | 'accepting';
type SuggestionAvailability = 'checking' | 'available' | 'unavailable';

type SuggestionArtifact = { binding: { model: string; providerFunctionCall: { id: string; responseId: string | null; transport: 'gemini-interactions-v1'; idOrigin: 'provider' } }; createdAt: string; outcome: { outcome: 'suggestions'; suggestions: readonly { label: string; confidenceBps: number; leftBp: number; topBp: number; rightBp: number; bottomBp: number }[] } | { outcome: 'no-match' | 'ambiguous' } };
type RegionSuggestionRequestReceiptExport = { filename: string; mimeType: 'application/json'; text: string };
type RegionSuggestionRenderAuthority = Readonly<{
  materialization: LocalSpatialReviewMaterialization;
  project: LibraryProject;
  sourceHeight: number;
  sourceWidth: number;
  target: LibraryDocumentRef;
}>;
type LatestRegionSuggestionAuthority = Readonly<{ fingerprint: string; generation: number; input: RegionSuggestionRenderAuthority }>;

export interface LocalRegionSuggestionPanelProps {
  /** Lane-owned editable draft. It remains inert until preview and consent. */
  query: string;
  /** True only while the draft remains the untouched reviewed-goal carryover. */
  queryCarriedFromReviewedGoal: boolean;
  materialization: LocalSpatialReviewMaterialization;
  project: LibraryProject;
  regions: readonly LocalRegionCleanupRect[];
  sourceHeight: number;
  sourceWidth: number;
  target: LibraryDocumentRef;
  /** Returns false when the parent coverage/count authority rejects it. */
  onAddRegion: (region: LocalRegionCleanupRect) => boolean;
  onBusyChange: (busy: boolean) => void;
  onAvailabilityChange: (available: boolean) => void;
  onRemoteRequestBusyChange: (busy: boolean) => void;
  onSuggestionDraftDirtyChange: (dirty: boolean) => void;
  onQueryChange: (value: string) => void;
}

function requestId(): string {
  if (typeof crypto.randomUUID !== 'function') throw new Error('A secure local request ID is unavailable.');
  return crypto.randomUUID();
}

/** A render-time identity fence, so a passive reset effect is never the only stale-work guard. */
function regionSuggestionRenderAuthorityFingerprint(input: RegionSuggestionRenderAuthority): string {
  return [
    input.project.id, input.project.updatedAt, input.target.id, input.materialization.documentRefId,
    input.materialization.source.kind, localSpatialReviewSourceDigest(input.materialization), input.sourceWidth, input.sourceHeight,
  ].join('\u0000');
}

/**
 * Development-only proposal UI. It cannot make a mask, call an executor, or
 * add more than one ordinary local region per explicit button press.
 */
export function LocalRegionSuggestionPanel({ materialization, project, query, queryCarriedFromReviewedGoal, regions, sourceHeight, sourceWidth, target, onAddRegion, onAvailabilityChange, onBusyChange, onQueryChange, onRemoteRequestBusyChange, onSuggestionDraftDirtyChange }: LocalRegionSuggestionPanelProps) {
  const [availability, setAvailability] = useState<SuggestionAvailability>('checking');
  const [prepared, setPrepared] = useState<{ preview: RegionSuggestionPreview; request: PreparedRequest } | null>(null);
  const [previewRendered, setPreviewRendered] = useState(false);
  const [sentRequest, setSentRequest] = useState<SentRequest | null>(null);
  const [consent, setConsent] = useState(false);
  const [attemptUsed, setAttemptUsed] = useState(false);
  const [artifact, setArtifact] = useState<SuggestionArtifact | null>(null);
  const [accepted, setAccepted] = useState<ReadonlyMap<number, string>>(() => new Map());
  const [dismissed, setDismissed] = useState<ReadonlySet<number>>(() => new Set());
  const [currentProposalIndex, setCurrentProposalIndex] = useState<number | null>(null);
  const [acceptedAnnouncement, setAcceptedAnnouncement] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<SuggestionPhase>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [pendingAcceptedRegionId, setPendingAcceptedRegionId] = useState<string | null>(null);
  const [availabilityCheckRequest, setAvailabilityCheckRequest] = useState(0);
  const [requestReceiptExport, setRequestReceiptExport] = useState<RegionSuggestionRequestReceiptExport | null>(null);
  const [requestReceiptFeedback, setRequestReceiptFeedback] = useState<string | null>(null);
  const [requestReceiptCopyBusy, setRequestReceiptCopyBusy] = useState(false);
  const operationRef = useRef(0);
  const availabilityOperationRef = useRef(0);
  const requestReceiptOperationRef = useRef(0);
  const initialAvailabilityCheckStartedRef = useRef(false);
  const controllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const cancelRequestRef = useRef<HTMLButtonElement>(null);
  const attemptStatusRef = useRef<HTMLParagraphElement>(null);
  const queryInputRef = useRef<HTMLTextAreaElement>(null);
  const availabilityStatusRef = useRef<HTMLParagraphElement>(null);
  const checkAgainRef = useRef<HTMLButtonElement>(null);
  const focusAvailableQueryRef = useRef(false);
  const acceptedRegionFocusRef = useRef(false);
  const requestReceiptFeedbackRef = useRef<HTMLParagraphElement>(null);
  const completionRef = useRef<HTMLParagraphElement>(null);
  const pendingCompletionFocusRef = useRef(false);
  const currentReviewHeadingRef = useRef<HTMLHeadingElement>(null);
  const pendingReopenedFocusRef = useRef(false);
  const pendingProposalReviewFocusRef = useRef(false);
  const latestAuthorityRef = useRef<LatestRegionSuggestionAuthority | null>(null);
  const latestPreparedRef = useRef<typeof prepared>(null);
  const latestSentRequestRef = useRef<typeof sentRequest>(null);
  const latestArtifactRef = useRef<typeof artifact>(null);

  // This intentionally updates during render: an async handler must see a new
  // target/source/project before the following effect has a chance to reset UI.
  const renderAuthority: RegionSuggestionRenderAuthority = { materialization, project, sourceHeight, sourceWidth, target };
  const authorityFingerprint = regionSuggestionRenderAuthorityFingerprint(renderAuthority);
  const previousAuthority = latestAuthorityRef.current;
  latestAuthorityRef.current = {
    fingerprint: authorityFingerprint,
    generation: previousAuthority?.fingerprint === authorityFingerprint ? previousAuthority.generation : (previousAuthority?.generation ?? 0) + 1,
    input: renderAuthority,
  };
  latestPreparedRef.current = prepared;
  latestSentRequestRef.current = sentRequest;
  latestArtifactRef.current = artifact;

  const preparedRequestIsCurrent = (expected: NonNullable<typeof prepared>, generation: number): boolean => {
    const latest = latestAuthorityRef.current;
    return latest?.generation === generation && latestPreparedRef.current === expected && regionSuggestionRequestBindingIsCurrentV1(expected.request.binding, latest.input);
  };
  const acceptedRequestIsCurrent = (expectedRequest: SentRequest, expectedArtifact: SuggestionArtifact, generation: number): boolean => {
    const latest = latestAuthorityRef.current;
    return latest?.generation === generation && latestSentRequestRef.current === expectedRequest && latestArtifactRef.current === expectedArtifact && regionSuggestionRequestBindingIsCurrentV1(expectedRequest.binding, latest.input);
  };

  const changeBusy = useCallback((value: boolean) => { setBusy(value); onBusyChange(value); }, [onBusyChange]);
  const reset = useCallback(() => {
    operationRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    changeBusy(false);
    setPhase('idle'); onRemoteRequestBusyChange(false);
    acceptedRegionFocusRef.current = false;
    requestReceiptOperationRef.current += 1;
    setPrepared(null); setPreviewRendered(false); setSentRequest(null); setConsent(false); setAttemptUsed(false); setArtifact(null); setRequestReceiptExport(null); setRequestReceiptFeedback(null); setRequestReceiptCopyBusy(false); setAccepted(new Map()); setDismissed(new Set()); setCurrentProposalIndex(null); setAcceptedAnnouncement(null); setMessage(null);
  }, [changeBusy, onRemoteRequestBusyChange]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; operationRef.current += 1; controllerRef.current?.abort(); onBusyChange(false); onAvailabilityChange(false); onRemoteRequestBusyChange(false); onSuggestionDraftDirtyChange(false); };
  }, [onAvailabilityChange, onBusyChange, onRemoteRequestBusyChange, onSuggestionDraftDirtyChange]);
  useEffect(() => { reset(); }, [materialization, project.id, project.updatedAt, sourceHeight, sourceWidth, target.id, reset]);
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    if (availabilityCheckRequest === 0 && initialAvailabilityCheckStartedRef.current) return;
    if (availabilityCheckRequest === 0) initialAvailabilityCheckStartedRef.current = true;
    const operation = ++availabilityOperationRef.current;
    setAvailability('checking');
    onAvailabilityChange(false);
    void (async () => {
      try {
        // Kept behind the DEV constant so production/static bundles do not gain a route.
        const companion = await import('@/lib/automation/provider/aiTreatmentCompanion');
        const status = await companion.getAiTreatmentCompanionStatus();
        if (!mountedRef.current || operation !== availabilityOperationRef.current) return;
        const next = status.ready && status.regionSuggestionsReady === true ? 'available' : 'unavailable';
        setAvailability(next);
        onAvailabilityChange(next === 'available');
      } catch {
        if (!mountedRef.current || operation !== availabilityOperationRef.current) return;
        setAvailability('unavailable');
        onAvailabilityChange(false);
      }
    })();
    return () => { onAvailabilityChange(false); };
  }, [availabilityCheckRequest, onAvailabilityChange]);
  useEffect(() => {
    if (phase === 'requesting') cancelRequestRef.current?.focus();
    if (acceptedRegionFocusRef.current) { acceptedRegionFocusRef.current = false; return; }
    if (attemptUsed && !busy && !message) attemptStatusRef.current?.focus();
  }, [artifact, attemptUsed, busy, message, phase]);
  useEffect(() => { onSuggestionDraftDirtyChange(prepared !== null || attemptUsed || artifact !== null); }, [artifact, attemptUsed, onSuggestionDraftDirtyChange, prepared]);
  useEffect(() => {
    setAccepted((current) => {
      const present = new Set(regions.map((region) => region.id));
      const next = new Map([...current].filter(([, regionId]) => present.has(regionId)));
      if (next.size === current.size) return current;
      const reopened = [...current.keys()].find((index) => !next.has(index)) ?? null;
      if (reopened !== null) {
        setAcceptedAnnouncement(null);
        setCurrentProposalIndex(reopened);
        pendingReopenedFocusRef.current = true;
      }
      return next;
    });
  }, [regions]);
  useEffect(() => { if (requestReceiptFeedback) requestReceiptFeedbackRef.current?.focus(); }, [requestReceiptFeedback]);
  useLayoutEffect(() => {
    if (!focusAvailableQueryRef.current || availability === 'checking') return;
    focusAvailableQueryRef.current = false;
    if (availability === 'available') queryInputRef.current?.focus();
    else checkAgainRef.current?.focus();
  }, [availability]);
  useLayoutEffect(() => {
    if (!pendingAcceptedRegionId || !regions.some((region) => region.id === pendingAcceptedRegionId)) return;
    document.querySelector<HTMLInputElement>(`input[aria-label="${pendingAcceptedRegionId} X"]`)?.focus();
    setPendingAcceptedRegionId(null);
  }, [pendingAcceptedRegionId, regions]);
  useLayoutEffect(() => {
    if (!pendingCompletionFocusRef.current || currentProposalIndex !== null) return;
    pendingCompletionFocusRef.current = false;
    completionRef.current?.focus();
  }, [currentProposalIndex]);
  useLayoutEffect(() => {
    if (!pendingReopenedFocusRef.current || currentProposalIndex === null) return;
    pendingReopenedFocusRef.current = false;
    currentReviewHeadingRef.current?.focus();
  }, [currentProposalIndex]);
  useLayoutEffect(() => {
    if (!pendingProposalReviewFocusRef.current || currentProposalIndex === null) return;
    pendingProposalReviewFocusRef.current = false;
    currentReviewHeadingRef.current?.focus();
  }, [currentProposalIndex]);

  const prepare = async () => {
    if (busy || !validRegionSuggestionQuery(query) || !sourceWidth || !sourceHeight) return;
    const operation = ++operationRef.current;
    requestReceiptOperationRef.current += 1;
    setPhase('preparing'); changeBusy(true); setMessage(null); setArtifact(null); setRequestReceiptExport(null); setRequestReceiptFeedback(null); setRequestReceiptCopyBusy(false); setAccepted(new Map()); setDismissed(new Set()); setCurrentProposalIndex(null); setAcceptedAnnouncement(null); setConsent(false); setAttemptUsed(false);
    try {
      await assertLocalSpatialReviewSourceCurrent(materialization);
      const preview = await buildRegionSuggestionPreview(materialization.file, { width: sourceWidth, height: sourceHeight });
      if (!mountedRef.current || operation !== operationRef.current) return;
      const id = requestId();
      const binding = buildRegionSuggestionRequestBindingV1({ requestId: id, project, target, materialization, sourceWidth, sourceHeight });
      if (!binding) throw new Error('drift');
      const request: PreparedRequest = {
        binding,
        preview: { dataUrl: preview.dataUrl, width: preview.width, height: preview.height }, query, requestId: id, version: 1,
      };
      setPreviewRendered(false); setPrepared({ preview, request });
    } catch (error) { if (mountedRef.current && operation === operationRef.current) setMessage(regionSuggestionFailureMessage(error)); }
    finally { if (mountedRef.current && operation === operationRef.current) { setPhase('idle'); changeBusy(false); } }
  };

  const send = async () => {
    if (busy || !prepared || !previewRendered || !consent || attemptUsed) return;
    const operation = ++operationRef.current;
    const preparedAtStart = prepared;
    const authorityGeneration = latestAuthorityRef.current?.generation;
    if (authorityGeneration === undefined) return;
    const controller = new AbortController(); controllerRef.current = controller;
    // A cancellation cannot prove the provider did not receive bytes; consume first.
    const request: SentRequest = { ...prepared.request, allowRemoteContent: true };
    setAttemptUsed(true); setSentRequest(request); setConsent(false); setPhase('requesting'); onRemoteRequestBusyChange(true); changeBusy(true); setMessage(null);
    try {
      await assertLocalSpatialReviewSourceCurrent(materialization);
      if (!preparedRequestIsCurrent(preparedAtStart, authorityGeneration)) throw new Error('drift');
      if (!mountedRef.current || operation !== operationRef.current) return;
      if (!import.meta.env.DEV) throw new Error('disabled');
      const companion = await import('@/lib/automation/provider/regionSuggestionCompanion');
      // Dynamic import yields too; re-check at the final provider-dispatch edge.
      if (!mountedRef.current || operation !== operationRef.current || !preparedRequestIsCurrent(preparedAtStart, authorityGeneration)) throw new Error('drift');
      const next = await companion.requestRegionSuggestions(request, { signal: controller.signal });
      if (!mountedRef.current || operation !== operationRef.current || controller.signal.aborted) return;
      const nextArtifact = next as SuggestionArtifact;
      setArtifact(nextArtifact);
      setCurrentProposalIndex(nextArtifact.outcome.outcome === 'suggestions' && nextArtifact.outcome.suggestions.length > 0 ? 0 : null);
      const receiptOperation = ++requestReceiptOperationRef.current;
      const receipt = await import('@/lib/automation/spatial/regionSuggestionRequestReceipt');
      const nextReceiptExport = await receipt.createRegionSuggestionRequestReceiptExportV1(nextArtifact);
      if (!mountedRef.current || operation !== operationRef.current || receiptOperation !== requestReceiptOperationRef.current || controller.signal.aborted) return;
      setRequestReceiptExport(nextReceiptExport);
    } catch (error) { if (mountedRef.current && operation === operationRef.current && !controller.signal.aborted) setMessage(regionSuggestionFailureMessage(error)); }
    finally { if (controllerRef.current === controller) controllerRef.current = null; if (mountedRef.current && operation === operationRef.current) { onRemoteRequestBusyChange(false); setPhase('idle'); changeBusy(false); } }
  };

  const accept = async (index: number) => {
    if (busy || !sentRequest || !artifact || accepted.has(index) || dismissed.has(index)) return;
    const id = nextSuggestionLocalRegionId(regions); if (!id) { setMessage('You can keep up to eight local cleanup regions. Remove or edit a region before adding another suggestion.'); return; }
    const operation = ++operationRef.current; setPhase('accepting'); changeBusy(true); setMessage(null);
    const sentRequestAtStart = sentRequest;
    const artifactAtStart = artifact;
    const authorityGeneration = latestAuthorityRef.current?.generation;
    if (authorityGeneration === undefined) return;
    try {
      await assertLocalSpatialReviewSourceCurrent(materialization);
      if (!import.meta.env.DEV || !mountedRef.current || operation !== operationRef.current || !acceptedRequestIsCurrent(sentRequestAtStart, artifactAtStart, authorityGeneration)) throw new Error('drift');
      const companion = await import('@/lib/automation/provider/regionSuggestionCompanion');
      const regionContract = await import('@/lib/automation/spatial/regionSuggestion');
      if (!acceptedRequestIsCurrent(sentRequestAtStart, artifactAtStart, authorityGeneration)) throw new Error('drift');
      const evidence = await companion.regionSuggestionCompanionEvidence(sentRequestAtStart);
      const latest = latestAuthorityRef.current;
      if (!latest || !acceptedRequestIsCurrent(sentRequestAtStart, artifactAtStart, authorityGeneration)) throw new Error('drift');
      const currentBinding = buildCurrentRegionSuggestionArtifactBindingV1({ request: sentRequestAtStart.binding, ...latest.input, preview: evidence.preview, queryDigest: evidence.queryDigest, model: artifactAtStart.binding.model, providerFunctionCall: artifactAtStart.binding.providerFunctionCall });
      if (!currentBinding) throw new Error('drift');
      const region = await regionContract.acceptRegionSuggestionAsLocalRegion(artifactAtStart, index, currentBinding, id, new Date().toISOString(), MAX_ARTIFACT_AGE_MS);
      // Local conversion can yield too. This is the final edge before mutation.
      if (!mountedRef.current || operation !== operationRef.current || !acceptedRequestIsCurrent(sentRequestAtStart, artifactAtStart, authorityGeneration)) throw new Error('drift');
      if (onAddRegion(region)) {
        acceptedRegionFocusRef.current = true;
        setAccepted((current) => new Map(current).set(index, region.id)); setAcceptedAnnouncement(`Added as ${region.id}.`);
        setCurrentProposalIndex(() => nextRegionSuggestionProposalIndex(suggestions.length, index, new Set([...accepted.keys(), ...dismissed, index])));
        setPendingAcceptedRegionId(region.id);
      }
    } catch (error) { if (mountedRef.current && operation === operationRef.current) setMessage(regionSuggestionFailureMessage(error)); }
    finally { if (mountedRef.current && operation === operationRef.current) { setPhase('idle'); changeBusy(false); } }
  };

  if (!import.meta.env.DEV) return null;
  const suggestions = artifact?.outcome.outcome === 'suggestions' ? artifact.outcome.suggestions : [];
  const reviewed = new Set([...accepted.keys(), ...dismissed]);
  const currentSuggestion = currentProposalIndex === null ? null : suggestions[currentProposalIndex] ?? null;
  const currentMetrics = currentSuggestion ? regionSuggestionProposalMetrics(currentSuggestion) : null;
  const nextDistinctIndex = nextDistinctRegionSuggestionProposalIndex(suggestions.length, currentProposalIndex, reviewed);
  const reviewNext = () => {
    if (nextDistinctIndex === null) return;
    pendingProposalReviewFocusRef.current = true;
    setCurrentProposalIndex(nextDistinctIndex);
  };
  const dismissCurrent = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (event.detail > 1) return;
    if (currentProposalIndex === null || busy || reviewed.has(currentProposalIndex)) return;
    const dismissedIndex = currentProposalIndex;
    setDismissed((current) => new Set(current).add(dismissedIndex));
    const nextIndex = nextRegionSuggestionProposalIndex(suggestions.length, dismissedIndex, new Set([...reviewed, dismissedIndex]));
    if (nextIndex === null) pendingCompletionFocusRef.current = true;
    else pendingProposalReviewFocusRef.current = true;
    setCurrentProposalIndex(nextIndex);
  };
  const copyRequestReceipt = async () => {
    if (!requestReceiptExport || requestReceiptCopyBusy) return;
    const operation = ++requestReceiptOperationRef.current;
    setRequestReceiptCopyBusy(true); setRequestReceiptFeedback(null);
    try {
      await navigator.clipboard.writeText(requestReceiptExport.text);
      if (!mountedRef.current || operation !== requestReceiptOperationRef.current) return;
      setRequestReceiptFeedback('Request receipt copied locally.');
    } catch {
      if (!mountedRef.current || operation !== requestReceiptOperationRef.current) return;
      setRequestReceiptFeedback('Could not copy the request receipt. You can download it instead.');
    } finally {
      if (mountedRef.current && operation === requestReceiptOperationRef.current) setRequestReceiptCopyBusy(false);
    }
  };
  const downloadRequestReceipt = () => {
    if (!requestReceiptExport) return;
    try {
      downloadBlob(new Blob([requestReceiptExport.text], { type: requestReceiptExport.mimeType }), requestReceiptExport.filename);
      setRequestReceiptFeedback('Request receipt download requested. Confirm it saved.');
    } catch { setRequestReceiptFeedback('Could not download the request receipt.'); }
  };
  const providerOutcome = artifact?.outcome.outcome === 'suggestions'
    ? `${suggestions.length} suggestion${suggestions.length === 1 ? '' : 's'} ready. Add each one separately to continue local review.`
    : artifact?.outcome.outcome === 'no-match'
      ? 'No matching region was found. Mark regions locally instead.'
      : artifact?.outcome.outcome === 'ambiguous'
        ? 'The possible region is ambiguous. Mark the exact region locally instead.'
        : null;
  const attemptOutcome = [providerOutcome, acceptedAnnouncement].filter((value): value is string => value !== null).join(' ');
  return <section aria-labelledby="local-region-suggestions-title" className="mt-3 rounded border border-border bg-input p-3">
    <h3 className="font-medium text-primary" id="local-region-suggestions-title">Optional Region Suggestions</h3>
    <p className="mt-1 text-[11px] leading-4 text-muted">Manual cleanup and its reviewed result stay local. This development-only helper can propose up to four regions; it never adds, previews, or executes a cleanup itself.</p>
    {availability === 'checking' ? <p className="mt-3 rounded border border-border bg-panel p-2 text-[11px] text-muted" ref={availabilityStatusRef} role="status" tabIndex={-1}>Checking whether optional region suggestions are available. This local status check sends no image or query.</p> : null}
    {availability === 'unavailable' ? <div className="mt-3 rounded border border-border bg-panel p-3"><p className="text-[11px] leading-4 text-muted" ref={availabilityStatusRef} role="status" tabIndex={-1}>Optional region suggestions are unavailable. You can still mark and treat regions locally. Check Again sends only a local status request—no image, query, consent, treatment, region, execution, or job action.</p><button className="focus-ring mt-3 min-h-11 rounded border border-border px-3 hover:bg-hover" onClick={() => { focusAvailableQueryRef.current = true; setAvailabilityCheckRequest((current) => current + 1); }} ref={checkAgainRef} type="button">Check Again</button></div> : null}
    {availability === 'available' ? <>
    <label className="mt-3 grid gap-1"><span>What should be located?</span><textarea aria-describedby={query.length > 0 && !validRegionSuggestionQuery(query) ? 'region-suggestion-query-help region-suggestion-query-error' : 'region-suggestion-query-help'} aria-invalid={query.length > 0 && !validRegionSuggestionQuery(query)} className="min-h-20 resize-y rounded border border-border bg-panel px-2 py-2" disabled={busy} maxLength={512} onChange={(event) => { onQueryChange(event.target.value); reset(); }} placeholder="Describe the subject to locate" ref={queryInputRef} rows={3} value={query} /></label>
    <p className="mt-1 text-[11px] text-muted" id="region-suggestion-query-help">This exact query is shown for review before any optional request.</p>
    {queryCarriedFromReviewedGoal ? <p className="mt-1 text-[11px] text-muted">Carried from your reviewed local goal.</p> : null}
    {query.length > 0 && !validRegionSuggestionQuery(query) ? <p className="mt-1 text-[11px] text-primary" id="region-suggestion-query-error">Use 1–512 normalized visible characters with no leading or trailing whitespace.</p> : null}
    {!prepared ? <button className="focus-ring mt-3 min-h-11 rounded border border-border px-3 hover:bg-hover disabled:opacity-45" disabled={busy || !validRegionSuggestionQuery(query) || !sourceWidth || !sourceHeight} onClick={() => void prepare()} type="button">{busy ? 'Preparing Local Preview…' : 'Prepare Suggestion Preview'}</button> : <>
      <div className="mt-3 rounded border border-border p-2"><img alt="Exact low-resolution preview that may be sent for region suggestions" className="max-h-72 w-full rounded object-contain" key={prepared.request.requestId} onError={() => { setPreviewRendered(false); setConsent(false); setMessage(CLOSED_ERROR); }} onLoad={() => setPreviewRendered(true)} src={prepared.preview.dataUrl} /><p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere] [tab-size:2] text-[11px] text-muted">Exact query: “{prepared.request.query}”</p></div>
      {!attemptUsed ? <><label className="mt-3 flex gap-2 text-[11px] leading-4"><input aria-describedby={regionSuggestionConsentDescribedBy()} checked={consent} disabled={busy || !previewRendered} onChange={(event) => setConsent(event.target.checked)} type="checkbox" /> <span>{REGION_SUGGESTION_CONSENT_LABEL}</span></label><p className="mt-1 text-[11px] leading-4 text-muted" id="region-suggestion-consent-policy">{REGION_SUGGESTION_CONSENT_POLICY}</p></> : null}
      {!attemptUsed ? <div className="mt-3 flex flex-wrap gap-2"><button className="focus-ring min-h-11 rounded bg-primary px-3 text-app hover:bg-secondary disabled:opacity-45" disabled={busy || !consent || !previewRendered} onClick={() => void send()} type="button">{busy ? 'Requesting Suggestions…' : 'Send One Suggestion Request'}</button><button className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover disabled:opacity-45" disabled={busy} onClick={() => reset()} type="button">Discard Preview</button></div> : null}
    </>}
    {attemptUsed ? <p className="mt-3 text-[11px] text-muted" ref={attemptStatusRef} role="status" tabIndex={-1}>Suggestion request sent or may have been sent. Consent is consumed; cancelling cannot retract content.{attemptOutcome ? ` ${attemptOutcome}` : ''}</p> : null}
    {phase === 'requesting' ? <button aria-label="Cancel region suggestion request" className="focus-ring mt-2 min-h-11 rounded border border-border px-3 hover:bg-hover" onClick={() => controllerRef.current?.abort()} ref={cancelRequestRef} type="button">Cancel Request</button> : null}
    {attemptUsed && !busy ? <button className="focus-ring mt-2 min-h-11 rounded border border-border px-3 hover:bg-hover" onClick={() => { reset(); window.requestAnimationFrame(() => queryInputRef.current?.focus()); }} type="button">Prepare New Preview</button> : null}
    {message ? <p className="mt-3 rounded border border-danger bg-danger-surface p-2 text-primary" role="alert">{message}</p> : null}
    {requestReceiptExport ? <section aria-labelledby="region-suggestion-request-receipt-title" className="mt-3 rounded border border-border bg-panel p-3"><h4 className="font-medium text-primary" id="region-suggestion-request-receipt-title">Request Receipt</h4><p className="mt-1 text-[11px] leading-4 text-muted">Portable, unverified correlation evidence only. The normal UI required fresh consent and displayed the exact preview and query, but this receipt does not attest consent, companion origin, or provider execution. Its requested model is not provider-confirmed.</p><p className="mt-2 text-[11px] leading-4 text-muted">Preview, query, provider-ID digests, and the timestamp can correlate and are not secrets. It omits raw query and image bytes, coordinates, labels, project/source IDs, paths, credentials, provider output, reasoning, treatment, approval, and job authority.</p><div className="mt-3 flex flex-wrap gap-2"><button className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover disabled:opacity-45" disabled={requestReceiptCopyBusy} onClick={() => void copyRequestReceipt()} type="button">{requestReceiptCopyBusy ? 'Copying Request Receipt…' : 'Copy Request Receipt'}</button><button className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover" onClick={downloadRequestReceipt} type="button">Download Request Receipt</button></div>{requestReceiptFeedback ? <p className="mt-2 text-[11px] text-muted" ref={requestReceiptFeedbackRef} role="status" tabIndex={-1}>{requestReceiptFeedback}</p> : null}</section> : null}
    {suggestions.length ? <div className="mt-3"><p className="text-[11px] text-muted">Review one proposal at a time. Selecting or dismissing a proposal stays in this browser view; only Add as Draft creates one ordinary local region.</p><p className="mt-2 text-[11px] text-muted" role="status">{reviewed.size} of {suggestions.length} proposals reviewed · {accepted.size} added as local drafts.</p><div className="relative mt-2 overflow-hidden rounded border border-border"><img alt="Proposal overlays are bound to the exact sent preview" className="block w-full object-contain" src={prepared?.preview.dataUrl} />{suggestions.map((suggestion, index) => { const isCurrent = currentProposalIndex === index; const isReviewed = reviewed.has(index); return <button aria-label={`Select proposal ${index + 1}: ${suggestion.label}`} aria-pressed={isCurrent} className={`focus-ring absolute border-2 text-left text-[10px] text-primary ${isCurrent ? 'z-10 border-accent bg-accent-veil' : 'border-accent bg-accent-veil opacity-45 hover:opacity-75'}`} disabled={isReviewed} key={`${suggestion.label}-${index}`} onClick={() => setCurrentProposalIndex(index)} style={{ left: `${suggestion.leftBp / 100}%`, top: `${suggestion.topBp / 100}%`, width: `${(suggestion.rightBp - suggestion.leftBp) / 100}%`, height: `${(suggestion.bottomBp - suggestion.topBp) / 100}%` }} type="button"><span className="bg-app px-1 [overflow-wrap:anywhere]">#{index + 1} {suggestion.label}</span></button>; })}</div><div className="mt-3 rounded border border-border bg-panel p-3" aria-label="Current proposal review" role="group">{currentSuggestion && currentMetrics && currentProposalIndex !== null ? <><h4 className="font-medium text-primary" ref={currentReviewHeadingRef} tabIndex={-1}>Proposal {currentProposalIndex + 1}: {currentSuggestion.label}</h4><p className="mt-1 text-[11px] text-muted">X {currentMetrics.xPercent}% · Y {currentMetrics.yPercent}% · Width {currentMetrics.widthPercent}% · Height {currentMetrics.heightPercent}% · Area {currentMetrics.areaPercent}%</p><div className="mt-3 flex flex-wrap gap-2"><button aria-label={`Add suggested region: ${currentSuggestion.label}`} className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover disabled:opacity-45" disabled={busy || !nextSuggestionLocalRegionId(regions)} onClick={() => void accept(currentProposalIndex)} type="button">{phase === 'accepting' ? 'Adding Local Draft…' : 'Add as Draft'}</button><button className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover disabled:opacity-45" disabled={busy} onClick={dismissCurrent} type="button">Dismiss</button>{nextDistinctIndex !== null ? <button className="focus-ring min-h-11 rounded border border-border px-3 hover:bg-hover disabled:opacity-45" disabled={busy} onClick={reviewNext} type="button">Review Next</button> : null}</div></> : reviewed.size === suggestions.length ? <p className="text-[11px] text-muted" ref={completionRef} role="status" tabIndex={-1}>Every proposal has been reviewed. You can continue editing any local draft or prepare a new preview.</p> : <p className="text-[11px] text-muted" role="status">Select a remaining proposal to continue review.</p>}</div>{suggestions.map((suggestion, index) => reviewed.has(index) ? <div className="mt-2 flex min-h-11 items-center justify-between gap-2 rounded border border-border p-2 text-left opacity-55" key={`review-${suggestion.label}-${index}`} role="status"><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">Proposal {index + 1}: {suggestion.label}</span><span className="text-[11px] text-muted">{accepted.has(index) ? 'Added' : 'Dismissed'}</span></div> : <button aria-pressed={currentProposalIndex === index} className={`focus-ring mt-2 flex min-h-11 w-full items-center justify-between gap-2 rounded border p-2 text-left ${currentProposalIndex === index ? 'border-accent bg-accent-surface' : 'border-border hover:bg-hover'}`} key={`review-${suggestion.label}-${index}`} onClick={() => setCurrentProposalIndex(index)} type="button"><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">Proposal {index + 1}: {suggestion.label}</span><span className="text-[11px] text-muted">{currentProposalIndex === index ? 'Current' : 'Select'}</span></button>)}</div> : null}
    </> : null}
  </section>;
}
