// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => ({
  accept: vi.fn(),
  assertCurrent: vi.fn(async (): Promise<void> => {}),
  evidence: vi.fn(async () => ({
    preview: { byteLength: 3, height: 80, mimeType: 'image/png' as const, sha256: 'p'.repeat(64), width: 100 },
    queryDigest: 'q'.repeat(64),
  })),
  getStatus: vi.fn(async () => ({ ready: true, regionSuggestionsReady: true })),
  request: vi.fn(),
}));

vi.mock('@/lib/automation/provider/aiTreatmentCompanion', () => ({ getAiTreatmentCompanionStatus: mocked.getStatus }));
vi.mock('@/lib/automation/spatial/localSpatialReview', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/automation/spatial/localSpatialReview')>();
  return { ...original, assertLocalSpatialReviewSourceCurrent: mocked.assertCurrent };
});
vi.mock('@/lib/automation/spatial/regionSuggestionPreview', () => ({
  buildRegionSuggestionPreview: vi.fn(async () => ({ dataUrl: 'data:image/png;base64,cA==', height: 80, width: 100 })),
}));
vi.mock('@/lib/automation/provider/regionSuggestionCompanion', () => ({
  regionSuggestionCompanionEvidence: mocked.evidence,
  requestRegionSuggestions: mocked.request,
}));
vi.mock('@/lib/automation/spatial/regionSuggestion', () => ({ acceptRegionSuggestionAsLocalRegion: mocked.accept }));

import { LocalPlanningFailureError } from '@/lib/automation/provider/localPlanningFailure';
import {
  buildRegionSuggestionRequestBindingV1,
  regionSuggestionRequestBindingIsCurrentV1,
} from '@/lib/automation/spatial/regionSuggestionProvenance';
import {
  LocalRegionSuggestionPanel,
  REGION_SUGGESTION_CONSENT_LABEL,
  regionSuggestionFailureMessage,
} from './LocalRegionSuggestionPanel';

const materialization = {
  documentRefId: 'document-1', file: new File(['pixels'], 'source.png', { type: 'image/png' }),
  source: { kind: 'snapshot-content-v1' as const, tileDocumentId: 'tile-1', sha256: 'a'.repeat(64) },
} as unknown as React.ComponentProps<typeof LocalRegionSuggestionPanel>['materialization'];
const project = { id: 'project-1', updatedAt: 1 } as unknown as React.ComponentProps<typeof LocalRegionSuggestionPanel>['project'];
const target = { id: 'document-1' } as unknown as React.ComponentProps<typeof LocalRegionSuggestionPanel>['target'];
const suggestion = { bottomBp: 3_000, confidenceBps: 9_000, label: 'logo', leftBp: 1_000, rightBp: 4_000, topBp: 2_000 };

function props(overrides: Partial<React.ComponentProps<typeof LocalRegionSuggestionPanel>> = {}) {
  return {
    materialization, onAddRegion: vi.fn(() => true), onAvailabilityChange: vi.fn(), onBusyChange: vi.fn(), onQueryChange: vi.fn(),
    onRemoteRequestBusyChange: vi.fn(), onSuggestionDraftDirtyChange: vi.fn(), project, query: 'logo', queryCarriedFromReviewedGoal: false,
    regions: [], sourceHeight: 80, sourceWidth: 100, target, ...overrides,
  } satisfies React.ComponentProps<typeof LocalRegionSuggestionPanel>;
}

async function makePreparedRequest(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => expect((screen.getByRole('button', { name: 'Prepare Suggestion Preview' }) as HTMLButtonElement).disabled).toBe(false));
  await user.click(screen.getByRole('button', { name: 'Prepare Suggestion Preview' }));
  const preview = await screen.findByRole('img', { name: /exact low-resolution preview/i });
  fireEvent.load(preview);
}

/**
 * The panel disables its controls (`disabled={busy || …}`) while an async flow's
 * tail work — receipt export, focus handoff — is still settling, and userEvent
 * silently swallows clicks on disabled elements. A `findBy*` only proves the
 * control exists; on a contended CI worker the click can land inside the busy
 * window and no-op, which shows up as "spy called 0 times" flakes. Always wait
 * for the control to be actionable before clicking it.
 */
async function clickWhenEnabled(user: ReturnType<typeof userEvent.setup>, element: HTMLElement) {
  await waitFor(() => expect((element as HTMLButtonElement | HTMLInputElement).disabled).toBe(false));
  await user.click(element);
}

async function sendPreparedRequest(user: ReturnType<typeof userEvent.setup>) {
  await makePreparedRequest(user);
  await clickWhenEnabled(user, screen.getByRole('checkbox', { name: REGION_SUGGESTION_CONSENT_LABEL }));
  await clickWhenEnabled(user, screen.getByRole('button', { name: 'Send One Suggestion Request' }));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  mocked.accept.mockReset(); mocked.assertCurrent.mockClear(); mocked.evidence.mockClear(); mocked.getStatus.mockClear(); mocked.request.mockReset();
  mocked.getStatus.mockResolvedValue({ ready: true, regionSuggestionsReady: true });
});

describe('Local region suggestion provenance', () => {
  it('binds request/project/document/source and rejects stale source identity', () => {
    const binding = buildRegionSuggestionRequestBindingV1({ requestId: 'request-1', project, target, materialization, sourceWidth: 100, sourceHeight: 80 });
    expect(binding).not.toBeNull();
    expect(regionSuggestionRequestBindingIsCurrentV1(binding!, { project, target, materialization, sourceWidth: 100, sourceHeight: 80 })).toBe(true);
    expect(regionSuggestionRequestBindingIsCurrentV1(binding!, { project, target, materialization, sourceWidth: 101, sourceHeight: 80 })).toBe(false);
  });

  it('keeps consent copy and error output closed to product-authored messages', () => {
    expect(REGION_SUGGESTION_CONSENT_LABEL).toMatch(/one displayed preview-and-query request/i);
    expect(regionSuggestionFailureMessage(new LocalPlanningFailureError('timeout'))).toMatch(/timed out/i);
    expect(regionSuggestionFailureMessage({ message: 'provider secret' })).not.toContain('secret');
  });

  it('does not mount its dev-only provider UI in production', () => {
    vi.stubEnv('DEV', false);
    const { container } = render(<LocalRegionSuggestionPanel {...props()} />);
    expect(container.childElementCount).toBe(0);
    expect(mocked.getStatus).not.toHaveBeenCalled();
  });

  it('requires the exact rendered preview and an explicitly described consent before one provider request', async () => {
    const user = userEvent.setup();
    mocked.request.mockResolvedValue({ binding: { model: 'gemini-test', providerFunctionCall: { id: 'call-1', responseId: null, transport: 'gemini-interactions-v1', idOrigin: 'provider' } }, createdAt: new Date().toISOString(), outcome: { outcome: 'suggestions', suggestions: [suggestion] } });
    render(<LocalRegionSuggestionPanel {...props()} />);
    await makePreparedRequest(user);
    const consent = screen.getByRole('checkbox', { name: REGION_SUGGESTION_CONSENT_LABEL });
    expect(consent.getAttribute('aria-describedby')).toBe('region-suggestion-consent-policy');
    expect(screen.getByText(/only user content sent to Google is exactly the displayed low-resolution PNG and exact query/i).getAttribute('id')).toBe('region-suggestion-consent-policy');
    expect((screen.getByRole('button', { name: 'Send One Suggestion Request' }) as HTMLButtonElement).disabled).toBe(true);
    expect(mocked.request).not.toHaveBeenCalled();
    await clickWhenEnabled(user, consent);
    await clickWhenEnabled(user, screen.getByRole('button', { name: 'Send One Suggestion Request' }));
    await screen.findByText(/1 suggestion ready/i);
    expect(mocked.request).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Prepare New Preview' })).not.toBeNull());
  });

  it('adds exactly one accepted proposal at a time and cannot duplicate it', async () => {
    const user = userEvent.setup();
    const localRegions: Array<{ id: string }> = [];
    const onAddRegion = vi.fn((region: { id: string }) => { localRegions.push(region); return true; });
    mocked.request.mockResolvedValue({ binding: { model: 'gemini-test', providerFunctionCall: { id: 'call-1', responseId: null, transport: 'gemini-interactions-v1', idOrigin: 'provider' } }, createdAt: new Date().toISOString(), outcome: { outcome: 'suggestions', suggestions: [suggestion, { ...suggestion, label: 'wordmark', leftBp: 5_000, rightBp: 7_000 }] } });
    mocked.accept.mockImplementation(async (_artifact, index: number, _binding, id: string) => ({ ...suggestion, id, index }));
    render(<LocalRegionSuggestionPanel {...props({ onAddRegion })} />);
    await sendPreparedRequest(user);
    await clickWhenEnabled(user, await screen.findByRole('button', { name: /Add suggested region: logo/i }));
    await waitFor(() => expect(onAddRegion).toHaveBeenCalledTimes(1));
    expect(mocked.accept).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Added as region-1/i)).not.toBeNull();
    expect(screen.queryByRole('button', { name: /Add suggested region: logo/i })).toBeNull();
    expect(localRegions).toHaveLength(1);
  });

  it('consumes a cancelled request and does not make a duplicate provider attempt', async () => {
    const user = userEvent.setup();
    let resolveRequest: ((value: unknown) => void) | undefined;
    mocked.request.mockImplementation(() => new Promise((resolve) => { resolveRequest = resolve; }));
    render(<LocalRegionSuggestionPanel {...props()} />);
    await sendPreparedRequest(user);
    await user.click(screen.getByRole('button', { name: 'Cancel region suggestion request' }));
    resolveRequest?.({ outcome: { outcome: 'suggestions', suggestions: [suggestion] } });
    await screen.findByText(/Consent is consumed/i);
    expect(mocked.request).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Send One Suggestion Request' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add suggested region/i })).toBeNull();
  });

  it('refuses local acceptance after provenance becomes stale', async () => {
    const user = userEvent.setup();
    const mutableMaterialization = { ...materialization, source: { ...(materialization.source as { kind: 'snapshot-content-v1'; tileDocumentId: string; sha256: string }) } };
    const onAddRegion = vi.fn(() => true);
    mocked.request.mockResolvedValue({ binding: { model: 'gemini-test', providerFunctionCall: { id: 'call-1', responseId: null, transport: 'gemini-interactions-v1', idOrigin: 'provider' } }, createdAt: new Date().toISOString(), outcome: { outcome: 'suggestions', suggestions: [suggestion] } });
    render(<LocalRegionSuggestionPanel {...props({ materialization: mutableMaterialization, onAddRegion })} />);
    await sendPreparedRequest(user);
    const addStale = await screen.findByRole('button', { name: /Add suggested region: logo/i });
    await waitFor(() => expect((addStale as HTMLButtonElement).disabled).toBe(false));
    mutableMaterialization.source.sha256 = 'b'.repeat(64);
    await user.click(addStale);
    await screen.findByRole('alert');
    expect(onAddRegion).not.toHaveBeenCalled();
    expect(mocked.accept).not.toHaveBeenCalled();
  });

  it.each([
    ['target', { target: { ...target, id: 'document-2' } as never }],
    ['source', { materialization: { ...materialization, source: { ...materialization.source, sha256: 'b'.repeat(64) } } }],
    ['project', { project: { ...project, updatedAt: 2 } as never }],
  ] as const)('does not dispatch a provider request when the rendered %s changes during source validation', async (_kind, changed) => {
    const user = userEvent.setup();
    const view = render(<LocalRegionSuggestionPanel {...props()} />);
    await makePreparedRequest(user);
    let resolveValidation: (() => void) | undefined;
    mocked.assertCurrent.mockImplementationOnce(() => new Promise<void>((resolve) => { resolveValidation = resolve; }));
    await clickWhenEnabled(user, screen.getByRole('checkbox', { name: REGION_SUGGESTION_CONSENT_LABEL }));
    await clickWhenEnabled(user, screen.getByRole('button', { name: 'Send One Suggestion Request' }));
    view.rerender(<LocalRegionSuggestionPanel {...props(changed)} />);
    resolveValidation?.();
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    expect(mocked.request).not.toHaveBeenCalled();
  });

  it.each([
    ['target', { target: { ...target, id: 'document-2' } as never }],
    ['source', { materialization: { ...materialization, source: { ...materialization.source, sha256: 'b'.repeat(64) } } }],
    ['project', { project: { ...project, updatedAt: 2 } as never }],
  ] as const)('does not add a local region when the rendered %s changes during local acceptance', async (_kind, changed) => {
    const user = userEvent.setup();
    const onAddRegion = vi.fn(() => true);
    mocked.request.mockResolvedValue({ binding: { model: 'gemini-test', providerFunctionCall: { id: 'call-1', responseId: null, transport: 'gemini-interactions-v1', idOrigin: 'provider' } }, createdAt: new Date().toISOString(), outcome: { outcome: 'suggestions', suggestions: [suggestion] } });
    let resolveAcceptance: ((region: { id: string }) => void) | undefined;
    mocked.accept.mockImplementationOnce(() => new Promise((resolve) => { resolveAcceptance = resolve; }));
    const view = render(<LocalRegionSuggestionPanel {...props({ onAddRegion })} />);
    await sendPreparedRequest(user);
    await clickWhenEnabled(user, await screen.findByRole('button', { name: /Add suggested region: logo/i }));
    await waitFor(() => expect(mocked.accept).toHaveBeenCalledTimes(1));
    view.rerender(<LocalRegionSuggestionPanel {...props({ ...changed, onAddRegion })} />);
    resolveAcceptance?.({ id: 'region-1' });
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    expect(onAddRegion).not.toHaveBeenCalled();
  });
});
