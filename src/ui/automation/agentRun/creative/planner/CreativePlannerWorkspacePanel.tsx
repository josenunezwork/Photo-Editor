import { useEffect, useMemo, useRef, useState } from 'react';
import type { CreativeWorkspaceSessionControllerV1 } from '@/automationRuntime/creativeSessionCoordinator';
import type { CreativeCandidateProposalV1, CreativePlanningRequestV1, CreativeCandidateTemplateIdV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { AgentBrowserProviderSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import { AGENT_BROWSER_PROVIDER_GRANT_V1, digestAgentBrowserProviderGrantDescriptorV1, mintAgentBrowserProviderGrantV1, mintAgentBrowserProviderReviewTokenV1, revokeAgentBrowserProviderGrantV1 } from '@/lib/automation/agent/trust/agentBrowserProviderConsent';
import { forgetProviderKey, readStoredProviderListing, setProviderKey } from '@/lib/library/providerKeyStore';
import { createId } from '@/model/Layer';
import { AgentBrowserProviderControl } from '@/ui/automation/agentRun/provider/AgentBrowserProviderControl';
import type { ProviderKeyListingStatus } from '@/ui/automation/agentRun/provider/providerKeyControlCopy';
import { AgentRunSourceSelector } from '@/ui/automation/agentRun/run/AgentRunSourceSelector';
import { CreativePlannerPanel } from './CreativePlannerPanel';
import { createCreativePlannerHostV1 } from './creativePlannerHost';
import { prepareCreativePlannerCritiqueV1, prepareCreativePlannerDirectionsV1 } from './creativePlannerRequestFactory';
import { CREATIVE_PLANNER_WORKSPACE_COPY as COPY } from './creativePlannerWorkspaceCopy';

export interface CreativePlannerWorkspacePanelProps {
  readonly controller: CreativeWorkspaceSessionControllerV1;
  readonly goal: string;
}
const INITIAL_TEMPLATES: readonly CreativeCandidateTemplateIdV1[] = ['temperature-v1', 'exposure-v1', 'exposure-temperature-v1', 'warm-color', 'tonal-contrast', 'soft-detail'];
const providerId = (source: AgentBrowserProviderSourceV1) => source === 'openai-browser' ? 'openai' as const : 'gemini' as const;
const sourceKey = (controller: CreativeWorkspaceSessionControllerV1): string => {
  const context = controller.getContext();
  return JSON.stringify([context.sourceDigest, context.source]);
};

/** Agentic-only, on-demand mount. Existing runner owns key reads, network and one-turn execution. */
export function CreativePlannerWorkspacePanel({ controller, goal }: CreativePlannerWorkspacePanelProps) {
  const [source, setSource] = useState<AgentBrowserProviderSourceV1 | 'local-planner'>('local-planner');
  const [storedSources, setStoredSources] = useState<readonly AgentBrowserProviderSourceV1[]>([]);
  const [providerKeyListing, setProviderKeyListing] = useState<Readonly<{
    listingStatus: ProviderKeyListingStatus;
    storedSources: readonly AgentBrowserProviderSourceV1[];
  }>>(() => ({ listingStatus: 'checking', storedSources: [] }));
  const [armed, setArmed] = useState(false), [arming, setArming] = useState(false);
  const [keyRevision, setKeyRevision] = useState(0), [status, setStatus] = useState<string | null>(null);
  const [, updateView] = useState(0);
  const grant = useRef<{ token: object; runId: string; eligible: boolean } | null>(null);
  const armEpoch = useRef(0);
  const mounted = useRef(true);
  const fingerprint = sourceKey(controller);
  const contextKey = JSON.stringify([fingerprint, goal, source, keyRevision]);
  const live = useRef({ contextKey, controller }); live.current = { contextKey, controller };

  useEffect(() => controller.subscribe(() => updateView(value => value + 1)), [controller]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; revokeAgentBrowserProviderGrantV1(grant.current?.token); }; }, []);
  useEffect(() => {
    let current = true;
    setProviderKeyListing((previous) => ({
      listingStatus: 'checking',
      storedSources: previous.storedSources,
    }));
    void readStoredProviderListing().then((listing) => {
      if (!current) return;
      if (listing.status === 'unreadable') {
        setStoredSources([]);
        setProviderKeyListing((previous) => ({
          listingStatus: 'unreadable',
          storedSources: previous.storedSources,
        }));
        return;
      }
      const listedSources: readonly AgentBrowserProviderSourceV1[] = listing.providers.map(
        (provider) => provider === 'openai' ? 'openai-browser' : 'gemini-browser',
      );
      setStoredSources(listedSources);
      setProviderKeyListing({
        listingStatus: 'listed',
        storedSources: listedSources,
      });
    });
    return () => { current = false; };
  }, [keyRevision]);

  const host = useMemo(() => {
    let retained: { request: CreativePlanningRequestV1; proposal: CreativeCandidateProposalV1 } | null = null;
    const baseCurrent = () => live.current.controller === controller && live.current.contextKey === contextKey
      && sourceKey(controller) === fingerprint && !['stale', 'stopped', 'recovery-required'].includes(controller.getView().phase);
    const releaseGrant = () => { revokeAgentBrowserProviderGrantV1(grant.current?.token); grant.current = null; if (mounted.current) setArmed(false); };
    const eligible = (request: CreativePlanningRequestV1) => {
      if (!baseCurrent()) return false;
      const correction = controller.getContext().correctionContext;
      return request.mode === 'initial' ? correction === null : correction?.region.acceptanceId === request.regionAcceptanceId
        && correction.region.referenceCandidateId === request.referenceCandidateId;
    };
    const prepare = async (kind: 'directions' | 'critique', signal: AbortSignal) => {
      const active = grant.current;
      if (!baseCurrent() || source === 'local-planner' || !active?.eligible || signal.aborted) return null;
      active.eligible = false; setArmed(false);
      const common = { controller, provider: providerId(source), providerGrant: active.token, runId: active.runId,
        requestId: createId('creative-provider-request'), isCurrent: () => baseCurrent() && grant.current === active };
      const correction = controller.getContext().correctionContext !== null;
      const input = kind === 'directions'
        ? await prepareCreativePlannerDirectionsV1({ ...common, goal, allowedTemplates: correction ? ['temperature-v1'] : INITIAL_TEMPLATES,
          maxCandidates: correction ? 1 : 3, correctionScope: 'region' }, signal)
        : await prepareCreativePlannerCritiqueV1({ ...common, clauses: [{ clauseId: 'requested-goal', text: goal }] }, signal);
      if (!input) releaseGrant();
      return input;
    };
    const base = createCreativePlannerHostV1({
      prepareDirections: signal => prepare('directions', signal), prepareCritique: signal => prepare('critique', signal),
      retainedProposalIsCurrent: eligible,
      onProposal(request, proposal) { if (!eligible(request)) return false; retained = { request, proposal }; return true; },
      async onSelectCandidate(requestId, index, signal) {
        const held = retained, treatment = held?.proposal.candidates[index];
        if (!held || !treatment || held.request.requestId !== requestId || signal.aborted || !eligible(held.request)) return false;
        const stop = () => { void controller.dispatch({ type: 'stop' }); };
        signal.addEventListener('abort', stop, { once: true });
        try {
          if (held.request.mode === 'initial') return await controller.previewTreatment(treatment);
          const context = controller.getContext().correctionContext;
          if (!context || treatment.templateId !== 'temperature-v1') return false;
          return await controller.previewCorrection({ kind: 'correction', semanticEditId: context.ownership.semanticEditId,
            regionAcceptanceId: context.region.acceptanceId, parentCandidateId: context.parent.identity.candidateId,
            referenceCandidateId: context.region.referenceCandidateId, target: 'region', temperaturePermille: treatment.temperaturePermille,
            tint: 0, preservation: 'keep-complement' });
        } finally { signal.removeEventListener('abort', stop); }
      },
    });
    return Object.freeze({ ...base,
      async send(...args: Parameters<typeof base.send>) { try { return await base.send(...args); } finally { releaseGrant(); } },
      cancel() { base.cancel(); releaseGrant(); },
      dispose() { base.dispose(); releaseGrant(); },
    });
  }, [controller, contextKey, fingerprint, goal, source]);
  useEffect(() => { armEpoch.current++; setArming(false); setArmed(false); revokeAgentBrowserProviderGrantV1(grant.current?.token); grant.current = null; return () => host.dispose(); }, [host]);

  const arm = async (next: boolean): Promise<void> => {
    const epoch = ++armEpoch.current;
    host.cancel(); setArming(false); setStatus(null);
    if (!next || source === 'local-planner' || !storedSources.includes(source)) return;
    setArming(true);
    const originalKey = contextKey;
    try {
      const descriptor = { version: AGENT_BROWSER_PROVIDER_GRANT_V1, grantDigest: '', runId: createId('creative-provider-run'),
        documentId: controller.getContext().source.documentId, provider: providerId(source), maxTurns: 1 };
      descriptor.grantDigest = await digestAgentBrowserProviderGrantDescriptorV1(descriptor);
      const review = await mintAgentBrowserProviderReviewTokenV1({ descriptor });
      if (!review || epoch !== armEpoch.current || live.current.contextKey !== originalKey || !mounted.current) return;
      const token = mintAgentBrowserProviderGrantV1({ descriptor, trustedHumanReviewToken: review });
      if (!token) { setStatus(COPY.armingFailed); return; }
      grant.current = { token, runId: descriptor.runId, eligible: true }; setArmed(true);
    } catch { if (mounted.current && epoch === armEpoch.current) setStatus(COPY.armingFailed); }
    finally { if (mounted.current && epoch === armEpoch.current) setArming(false); }
  };
  const keyChange = async (provider: AgentBrowserProviderSourceV1, value?: string): Promise<void> => {
    armEpoch.current++; host.cancel(); setStatus(null);
    try {
      if (value === undefined) { if (!await forgetProviderKey(providerId(provider))) throw new Error('key-storage'); }
      else await setProviderKey(providerId(provider), value);
      if (mounted.current) setKeyRevision(revision => revision + 1);
    } catch { if (mounted.current) setStatus(COPY.keyFailed); }
  };
  const view = controller.getView(), context = controller.getContext();
  const available = armed && !!goal.trim() && ['preview-ready', 'kept'].includes(view.phase);
  return <section aria-label={COPY.title} className="space-y-3 rounded border border-border bg-panel p-3" data-testid="creative-planner-workspace">
    <h3 className="text-[13px] font-semibold text-primary">{COPY.title}</h3>
    <p className="text-[12px] text-secondary">{COPY.detail}</p>
    <form onSubmit={event => event.preventDefault()}>
    <AgentRunSourceSelector browserProviderSources={storedSources} choice={source} companionReady={false} disabled={arming} effective={source}
      onChoose={next => { if (next === 'openai-browser' || next === 'gemini-browser' || next === 'local-planner') { armEpoch.current++; host.cancel(); setSource(next); } }} showCompanion={false} />
    <AgentBrowserProviderControl armed={armed} disabled={arming} effectiveSource={source === 'local-planner' ? null : source} maxTurns={1}
      listingStatus={providerKeyListing.listingStatus} onArmedChange={next => void arm(next)} onForgetKey={provider => void keyChange(provider)} onSaveKey={(provider, value) => void keyChange(provider, value)} storedSources={providerKeyListing.storedSources} />
    </form>
    {source === 'local-planner' ? <p className="text-[12px] text-secondary">{COPY.local}</p> : null}
    {status ? <p role="status" className="text-[12px] text-secondary">{status}</p> : null}
    <CreativePlannerPanel host={host} contextKey={contextKey} canPlan={available} canReview={available && context.candidate !== null && context.reference !== null} />
    <section aria-label={COPY.measurementsTitle} className="rounded border border-border p-3"><h4 className="text-[12px] font-medium text-primary">{COPY.measurementsTitle}</h4><p className="mt-1 text-[12px] text-secondary">{COPY.measurementsUnavailable}</p></section>
  </section>;
}
