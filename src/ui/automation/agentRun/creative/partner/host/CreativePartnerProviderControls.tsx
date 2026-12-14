import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { Select } from '@/ui/primitives/Select';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { CreativePartnerProviderControlsV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { AgentBrowserProviderSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import { readStoredProviderListing, setProviderKey, forgetProviderKey } from '@/lib/library/providerKeyStore';
import { AgentBrowserProviderControl } from '@/ui/automation/agentRun/provider/AgentBrowserProviderControl';
import type { ProviderKeyListingStatus } from '@/ui/automation/agentRun/provider/providerKeyControlCopy';
import { CreativePartnerSharingReview } from '@/ui/automation/agentRun/creative/partner/CreativePartnerSharingReview';
import { ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { CREATIVE_PARTNER_HOST_COPY as COPY } from './creativePartnerHostCopy';

/**
 * ADR 0046 — the three ways this surface can fail the operator about their own
 * stored key, kept apart because they license different sentences.
 *
 * - `update` — a paste was rejected or could not be written. Nothing changed.
 * - `forget` — the delete did not happen. The key may still be on this device,
 *   so this is the one that has to name revocation as the fallback: a user who
 *   believes a credential is gone stops protecting it.
 * - `unreadable` — the store could not be listed. The panel below is then a
 *   stale or empty picture of nothing we actually checked, and saying so is the
 *   whole point: "No key" must never be inferred from a read we never got.
 *
 * A failed delete never refreshes the list. Refreshing after one would replace
 * a true "Key stored" with whatever the next read happened to return — and an
 * unreadable store returns nothing, which is exactly how a key that is still
 * present comes to be displayed as absent.
 */
type ProviderKeyFailureV1 = 'forget' | 'unreadable' | 'update';

const PROVIDER_KEY_FAILURE_COPY: Readonly<Record<ProviderKeyFailureV1, string>> = Object.freeze({
  forget: 'This provider key was not forgotten. The local key store could not complete that request, so the key may still be stored on this device. Try Forget again. If it keeps failing, revoke the key with your provider before using or sharing this browser.',
  unreadable: COPY.keyUnreadable,
  update: COPY.keyFailed,
});

function providerSourceFor(provider: 'gemini' | 'openai'): AgentBrowserProviderSourceV1 {
  return provider === 'openai' ? 'openai-browser' : 'gemini-browser';
}

export function CreativePartnerProviderControls({ controls, assignment, sourceLabel, mode, onCancel }: {
  readonly controls: CreativePartnerProviderControlsV1;
  readonly assignment: CreativeAssignmentViewV1;
  readonly sourceLabel: string;
  readonly mode: 'setup' | 'review';
  readonly onCancel: () => void;
}) {
  const view = useSyncExternalStore(controls.subscribe, controls.getView, controls.getView);
  const id = useId();
  const [stored, setStored] = useState<readonly AgentBrowserProviderSourceV1[]>([]);
  const [listingStatus, setListingStatus] = useState<ProviderKeyListingStatus>('checking');
  const [keyFailure, setKeyFailure] = useState<ProviderKeyFailureV1 | null>(null);
  const listingRevision = useRef(0);
  const keyActionOwners = useRef<Partial<Record<AgentBrowserProviderSourceV1, object>>>({});
  useEffect(() => {
    if (mode !== 'setup' || !view.available) return;
    let active = true;
    const revision = ++listingRevision.current;
    setListingStatus('checking');
    // `readStoredProviderListing` reports an unreadable store in its value and
    // never rejects, so there is no rejection path here to mistake for one.
    void readStoredProviderListing().then(listing => {
      if (!active || revision !== listingRevision.current) return;
      if (listing.status !== 'listed') {
        setListingStatus('unreadable');
        setKeyFailure('unreadable');
        return;
      }
      setStored(listing.providers.map(providerSourceFor));
      setListingStatus('listed');
      setKeyFailure(current => current === 'unreadable' ? null : current);
    });
    return () => { active = false; };
  }, [mode, view.available]);
  const disabled = assignment.publication === 'committing' || !['idle', 'paused', 'stopped'].includes(assignment.execution);
  const refreshStored = async () => {
    const revision = ++listingRevision.current;
    setListingStatus('checking');
    const listing = await readStoredProviderListing();
    if (revision !== listingRevision.current) return;
    if (listing.status !== 'listed') {
      setListingStatus('unreadable');
      setKeyFailure('unreadable');
      return;
    }
    setStored(listing.providers.map(providerSourceFor));
    setListingStatus('listed');
    setKeyFailure(current => current === 'unreadable' ? null : current);
  };
  const saveKey = async (source: AgentBrowserProviderSourceV1, value: string) => {
    const owner = {};
    keyActionOwners.current[source] = owner;
    setKeyFailure(null);
    try {
      await setProviderKey(source === 'openai-browser' ? 'openai' : 'gemini', value);
    } catch {
      if (keyActionOwners.current[source] === owner) setKeyFailure('update');
      return;
    }
    await refreshStored();
  };
  const forgetKey = async (source: AgentBrowserProviderSourceV1) => {
    keyActionOwners.current[source] = {};
    setKeyFailure(null);
    // The boolean is the whole contract: `false` means the row may still be
    // there. Only a known-successful delete earns a re-read.
    const forgotten = await forgetProviderKey(source === 'openai-browser' ? 'openai' : 'gemini');
    if (!forgotten) {
      setKeyFailure('forget');
      return;
    }
    await refreshStored();
  };
  if (mode === 'review') {
    if (view.review) return <CreativePartnerSharingReview review={{ ...view.review,
      sourceLabels: view.review.scope.sources.map(() => sourceLabel),
      images: view.review.images.map(image => ({ ...image, label: image.role === 'original' ? COPY.originalImage : image.role === 'reference' ? COPY.referenceImage : COPY.derivedImage })),
    }} status={view.status === 'ready' ? 'ready' : view.status === 'failed' && view.failure === 'permission-required' ? 'stale' : 'unavailable'} onSendReviewedRequest={id => { controls.approve(id); }} onCancel={onCancel} />;
    return <p role="status" className="text-[12px] leading-5 text-secondary">{view.failure ? ASK_REFUSAL_COPY[view.failure] : COPY.sharingPreparing}</p>;
  }
  return <section aria-label={COPY.route} className="grid gap-2">
    {/* One segmented choice (E1-4). The sentence explaining an unavailable model route renders below; it is named
        here so the greyed segment states its own reason instead of standing mute. */}
    <div>
      <ToggleGroup label={COPY.route} value={view.route} onValueChange={value => {
        if (value === 'local' || value === 'model') controls.setRoute(value);
      }} items={[
        { value: 'local', label: COPY.local, disabled },
        { value: 'model', label: COPY.model, disabled: disabled || !view.available, describedBy: !view.available ? `${id}-model-reason` : undefined },
      ]} />
    </div>
    {view.available ? <>
      <div className="grid gap-1 text-[12px] text-secondary">{COPY.provider}
        <Select className="[@media(pointer:coarse)]:min-h-11" label={COPY.provider} disabled={disabled} value={view.provider} options={[{ value: 'openai', label: 'OpenAI' }, { value: 'gemini', label: 'Google Gemini' }]}
          onChange={value => { if (value === 'openai' || value === 'gemini') controls.setProvider(value); }} />
      </div>
      <p className="text-[12px] text-secondary">{COPY.providerModel(view.provider === 'openai' ? 'OpenAI' : 'Google Gemini', view.model)}</p>
      <p className="text-[12px] text-secondary">{COPY.modelReviewFirst}</p>
      <AgentBrowserProviderControl armed={false} disabled={disabled} effectiveSource={null} maxTurns={0} onArmedChange={() => undefined}
        listingStatus={listingStatus} storedSources={stored} onSaveKey={(source, value) => { void saveKey(source, value); }} onForgetKey={source => { void forgetKey(source); }} />
      {keyFailure ? <p role="alert" data-testid={`creative-partner-provider-key-${keyFailure}-failed`}
        className="rounded border border-danger bg-danger-surface p-2 text-[12px] leading-4 text-primary">{PROVIDER_KEY_FAILURE_COPY[keyFailure]}</p> : null}
    </> : <p id={`${id}-model-reason`} className="text-[12px] text-secondary">{COPY.modelUnavailable}</p>}
  </section>;
}
