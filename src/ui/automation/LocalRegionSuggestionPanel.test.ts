import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { LocalPlanningFailureError } from '@/lib/automation/localPlanningFailure';

import { REGION_SUGGESTION_CONSENT_LABEL, REGION_SUGGESTION_CONSENT_POLICY, REGION_SUGGESTION_FAILURE_MESSAGES, regionSuggestionConsentDescribedBy, regionSuggestionFailureMessage } from './LocalRegionSuggestionPanel';

const source = readFileSync(resolve(import.meta.dirname, 'LocalRegionSuggestionPanel.tsx'), 'utf8');

describe('LocalRegionSuggestionPanel source contract', () => {
  it('gives the consent checkbox a concise label and describes it with the full transfer policy', () => {
    expect(REGION_SUGGESTION_CONSENT_LABEL).toBe('Send one displayed preview-and-query request to Google.');
    expect(REGION_SUGGESTION_CONSENT_POLICY).toContain('only user content sent to Google is exactly the displayed low-resolution PNG and exact query');
    expect(REGION_SUGGESTION_CONSENT_POLICY).toContain('The browser never receives the API key');
    expect(REGION_SUGGESTION_CONSENT_POLICY).toContain('content may be used to improve Google products');
    expect(regionSuggestionConsentDescribedBy()).toBe('region-suggestion-consent-policy');
    expect(source).toContain('aria-describedby={regionSuggestionConsentDescribedBy()}');
    expect(source).toContain('id="region-suggestion-consent-policy"');
  });

  it('shows only a closed, product-authored failure table for typed local planning failures', () => {
    const expected = [
      ['busy', 'Optional region suggestions are busy right now. Keep working with local regions or prepare a new suggestion preview.'],
      ['rate-limited', 'Optional region suggestions are temporarily rate-limited. Keep working with local regions or prepare a new suggestion preview.'],
      ['provider-unavailable', 'Optional region suggestions are unavailable right now. Keep working with local regions or prepare a new suggestion preview.'],
      ['timeout', 'The optional region suggestion request timed out. Keep working with local regions or prepare a new suggestion preview.'],
      ['invalid-plan', 'Optional region suggestions returned an unusable response. Keep working with local regions or prepare a new suggestion preview.'],
      ['malformed-ndjson', 'Optional region suggestions returned an unusable response. Keep working with local regions or prepare a new suggestion preview.'],
    ] as const;

    for (const [code, message] of expected) {
      expect(REGION_SUGGESTION_FAILURE_MESSAGES[code]).toBe(message);
      expect(regionSuggestionFailureMessage(new LocalPlanningFailureError(code))).toBe(message);
    }
    expect(regionSuggestionFailureMessage(new LocalPlanningFailureError('provider-request-failed')))
      .toBe('Region suggestions could not be completed. Keep working with local regions or prepare a new suggestion preview.');
    expect(regionSuggestionFailureMessage({ code: 'timeout', message: 'provider endpoint and raw output' }))
      .toBe('Region suggestions could not be completed. Keep working with local regions or prepare a new suggestion preview.');
  });

  it('keeps failure handling closed, announced, and recoverable only through a new preview', () => {
    expect(source).toContain("import { LocalPlanningFailureError, type LocalPlanningFailureCode } from '@/lib/automation/localPlanningFailure';");
    expect(source).toContain('if (!(error instanceof LocalPlanningFailureError)) return CLOSED_ERROR;');
    expect(source).toContain('REGION_SUGGESTION_FAILURE_MESSAGES[error.code] ?? CLOSED_ERROR');
    expect(source).not.toContain('error.message');
    expect(source).toContain('role="alert">{message}</p>');
    expect(source).toContain('Prepare New Preview');
    expect(source).toContain('setAttemptUsed(true); setSentRequest(request); setConsent(false);');
    expect(source).toContain('if (busy || !prepared || !previewRendered || !consent || attemptUsed) return;');
  });

  it('keeps the optional provider route behind a development-only dynamic gate', () => {
    expect(source).toContain('if (!import.meta.env.DEV) return;');
    expect(source).toContain("await import('@/lib/automation/aiTreatmentCompanion')");
    expect(source).toContain("await import('@/lib/automation/regionSuggestionCompanion')");
    expect(source).toContain("await import('@/lib/automation/regionSuggestion')");
    expect(source).toContain("await import('@/lib/automation/regionSuggestionRequestReceipt')");
    expect(source).not.toMatch(/^import .*regionSuggestionCompanion/m);
    expect(source).not.toMatch(/^import .*aiTreatmentCompanion/m);
    expect(source).toContain("type SuggestionAvailability = 'checking' | 'available' | 'unavailable';");
    expect(source).toContain('Check Again');
    expect(source).toContain('This local status check sends no image or query.');
    expect(source).toContain('no image, query, consent, treatment, region, execution, or job action.');
    expect(source).toContain('const [availabilityCheckRequest, setAvailabilityCheckRequest] = useState(0);');
    expect(source).toContain('setAvailabilityCheckRequest((current) => current + 1);');
    expect(source).toContain('const operation = ++availabilityOperationRef.current;');
    expect(source).toContain("const next = status.ready && status.regionSuggestionsReady === true ? 'available' : 'unavailable';");
    expect(source).toContain("onAvailabilityChange(next === 'available');");
  });

  it('requires a prepared exact preview, explicit one-attempt consent, and closed outcomes', () => {
    expect(source).toContain('buildRegionSuggestionPreview(materialization.file, { width: sourceWidth, height: sourceHeight })');
    expect(source).toContain('await assertLocalSpatialReviewSourceCurrent(materialization);');
    expect(source).toContain('allowRemoteContent: true');
    expect(source).toContain('setAttemptUsed(true); setSentRequest(request); setConsent(false);');
    expect(source).toContain('const request: SentRequest = { ...prepared.request, allowRemoteContent: true };');
    expect(source).toContain('type PreparedRequest = {');
    expect(source).toContain('AbortController');
    expect(source).toContain('Cancel Request');
    expect(source).toContain('Suggestion request sent or may have been sent. Consent is consumed; cancelling cannot retract content.');
    expect(source).toContain('{attemptUsed ? <p');
    expect(source).toContain("{phase === 'requesting' ? <button aria-label=\"Cancel region suggestion request\"");
    expect(source).toContain("if (phase === 'requesting') cancelRequestRef.current?.focus();");
    expect(source).toContain('attemptStatusRef.current?.focus();');
    expect(source).toContain('suggestion${suggestions.length === 1 ? \'\' : \'s\'} ready');
    expect(source).toContain("phase === 'accepting' ? 'Adding Local Draft…' : 'Add as Draft'");
    expect(source).toContain('onRemoteRequestBusyChange(true);');
    expect(source).toContain('No matching region was found. Mark regions locally instead.');
    expect(source).toContain('The possible region is ambiguous. Mark the exact region locally instead.');
  });

  it('accepts only an inert, copied reviewed-goal draft and keeps query validation accessible', () => {
    expect(source).toContain('query: string;');
    expect(source).toContain('queryCarriedFromReviewedGoal: boolean;');
    expect(source).toContain('onQueryChange: (value: string) => void;');
    expect(source).toContain('Carried from your reviewed local goal.');
    expect(source).toContain('What should be located?');
    expect(source).toContain('Describe the subject to locate');
    expect(source).toContain('<textarea aria-describedby=');
    expect(source).toContain('ref={queryInputRef} rows={3} value={query}');
    expect(source).toContain('whitespace-pre-wrap [overflow-wrap:anywhere] [tab-size:2]');
    expect(source).toContain("id=\"region-suggestion-query-error\"");
    expect(source).toContain("'region-suggestion-query-help region-suggestion-query-error'");
    expect(source).toContain('onQueryChange(event.target.value); reset();');
    expect(source).toContain('No matching region was found. Mark regions locally instead.');
    expect(source).not.toContain('What should be removed?');
  });

  it('only turns an individually approved proposal into one ordinary region', () => {
    expect(source).toContain('acceptRegionSuggestionAsLocalRegion');
    expect(source).toContain('if (onAddRegion(region)) {');
    expect(source).toContain('Added as ${region.id}.');
    const resetSource = source.slice(source.indexOf('const reset = useCallback'), source.indexOf('useEffect(() => {', source.indexOf('const reset = useCallback')));
    expect(resetSource).toContain('changeBusy(false);');
    expect(source).toContain('materialization.documentRefId !== target.id');
    expect(source).toContain("'Add as Draft'");
    expect(source).not.toContain('Accept All');
    expect(source).not.toMatch(/\bJobs\b|contentAwareFillReviewedMask|prepareLocalRegionCleanupMask|recipe/i);
    expect(source).toContain('const [pendingAcceptedRegionId, setPendingAcceptedRegionId] = useState<string | null>(null);');
    expect(source).toContain('useLayoutEffect(() => {\n    if (!pendingAcceptedRegionId');
    expect(source).toContain('setPendingAcceptedRegionId(region.id);');
    expect(source).not.toContain('window.requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`input[aria-label="${region.id} X"]`)?.focus())');
  });

  it('keeps multiple proposals in local, one-at-a-time review with numbered geometry', () => {
    expect(source).toContain('Review one proposal at a time.');
    expect(source).toContain('Select proposal ${index + 1}: ${suggestion.label}');
    expect(source).toContain('aria-pressed={isCurrent}');
    expect(source).toContain('Proposal {currentProposalIndex + 1}: {currentSuggestion.label}');
    expect(source).toContain('Width {currentMetrics.widthPercent}%');
    expect(source).toContain('Area {currentMetrics.areaPercent}%');
    expect(source).toContain('Dismiss');
    expect(source).toContain('Review Next');
    expect(source).toContain('setDismissed((current) => new Set(current).add(dismissedIndex));');
    expect(source).toContain('nextRegionSuggestionProposalIndex');
    expect(source).not.toContain('Accept All');
  });

  it('moves focus to the newly displayed proposal heading after Review Next or Dismiss', () => {
    expect(source).toContain('const pendingProposalReviewFocusRef = useRef(false);');
    expect(source).toContain('if (!pendingProposalReviewFocusRef.current || currentProposalIndex === null) return;');
    expect(source).toContain('pendingProposalReviewFocusRef.current = false;\n    currentReviewHeadingRef.current?.focus();');
    expect(source).toContain('const reviewNext = () => {\n    if (nextDistinctIndex === null) return;\n    pendingProposalReviewFocusRef.current = true;\n    setCurrentProposalIndex(nextDistinctIndex);');
    expect(source).toContain("if (nextIndex === null) pendingCompletionFocusRef.current = true;\n    else pendingProposalReviewFocusRef.current = true;\n    setCurrentProposalIndex(nextIndex);");
    expect(source).toContain('<h4 className="font-medium text-primary" ref={currentReviewHeadingRef} tabIndex={-1}>Proposal {currentProposalIndex + 1}: {currentSuggestion.label}</h4>');
  });

  it('projects a receipt only from the verified completed artifact and keeps copy/download local', () => {
    expect(source).toContain('createRegionSuggestionRequestReceiptExportV1(nextArtifact)');
    expect(source).toContain('const [requestReceiptExport, setRequestReceiptExport]');
    expect(source).toContain('setRequestReceiptExport(null);');
    expect(source).toContain('Request Receipt');
    expect(source).toContain('Portable, unverified correlation evidence only.');
    expect(source).toContain('does not attest consent, companion origin, or provider execution.');
    expect(source).toContain('requested model is not provider-confirmed.');
    expect(source).toContain('Copy Request Receipt');
    expect(source).toContain('Download Request Receipt');
    expect(source).toContain('navigator.clipboard.writeText(requestReceiptExport.text)');
    expect(source).toContain('Request receipt download requested. Confirm it saved.');
    expect(source).toContain('requestReceiptOperationRef.current += 1;');
  });

  it('waits for the exact displayed preview and preserves safe focus through phases', () => {
    expect(source).toContain('const [previewRendered, setPreviewRendered] = useState(false);');
    expect(source).toContain('if (busy || !prepared || !previewRendered || !consent || attemptUsed) return;');
    expect(source).toContain('key={prepared.request.requestId}');
    expect(source).toContain('onLoad={() => setPreviewRendered(true)}');
    expect(source).toContain('disabled={busy || !consent || !previewRendered}');
    expect(source).toContain('The browser never receives the API key; the local companion authenticates separately.');
    expect(source).toContain("type SuggestionPhase = 'idle' | 'preparing' | 'requesting' | 'accepting';");
    expect(source).toContain('onRemoteRequestBusyChange(true);');
    expect(source).toContain('onSuggestionDraftDirtyChange(prepared !== null || attemptUsed || artifact !== null);');
    expect(source).toContain('Prepare New Preview');
  });
});
