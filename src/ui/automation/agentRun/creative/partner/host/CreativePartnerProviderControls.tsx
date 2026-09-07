import { useEffect, useState, useSyncExternalStore } from 'react';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { CreativePartnerProviderControlsV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { AgentBrowserProviderSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import { listStoredProviders, setProviderKey, forgetProviderKey } from '@/lib/library/providerKeyStore';
import { AgentBrowserProviderControl } from '@/ui/automation/agentRun/provider/AgentBrowserProviderControl';
import { CreativePartnerSharingReview } from '@/ui/automation/agentRun/creative/partner/CreativePartnerSharingReview';
import { ASK_CONTROL_CLASS, ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY as COPY } from './creativePartnerHostCopy';

export function CreativePartnerProviderControls({ controls, assignment, sourceLabel, mode, onCancel }: {
  readonly controls: CreativePartnerProviderControlsV1;
  readonly assignment: CreativeAssignmentViewV1;
  readonly sourceLabel: string;
  readonly mode: 'setup' | 'review';
  readonly onCancel: () => void;
}) {
  const view = useSyncExternalStore(controls.subscribe, controls.getView, controls.getView);
  const [stored, setStored] = useState<readonly AgentBrowserProviderSourceV1[]>([]);
  const [keyFailure, setKeyFailure] = useState(false);
  useEffect(() => {
    if (mode !== 'setup' || !view.available) return;
    let active = true;
    void listStoredProviders().then(providers => { if (active) setStored(providers.map(provider => provider === 'openai' ? 'openai-browser' : 'gemini-browser')); })
      .catch(() => { if (active) setKeyFailure(true); });
    return () => { active = false; };
  }, [mode, view.available]);
  const disabled = assignment.publication === 'committing' || !['idle', 'paused', 'stopped'].includes(assignment.execution);
  const updateKey = async (source: AgentBrowserProviderSourceV1, value: string | null) => {
    const provider = source === 'openai-browser' ? 'openai' : 'gemini';
    setKeyFailure(false);
    try {
      if (value === null) await forgetProviderKey(provider); else await setProviderKey(provider, value);
      const providers = await listStoredProviders();
      setStored(providers.map(item => item === 'openai' ? 'openai-browser' : 'gemini-browser'));
    } catch { setKeyFailure(true); }
  };
  if (mode === 'review') {
    if (view.review) return <CreativePartnerSharingReview review={{ ...view.review,
      sourceLabels: view.review.scope.sources.map(() => sourceLabel),
      images: view.review.images.map(image => ({ ...image, label: image.role === 'original' ? COPY.originalImage : image.role === 'reference' ? COPY.referenceImage : COPY.derivedImage })),
    }} status={view.status === 'ready' ? 'ready' : 'unavailable'} onSendReviewedRequest={id => { controls.approve(id); }} onCancel={onCancel} />;
    return <p role="status" className="text-[12px] leading-5 text-secondary">{view.failure ? ASK_REFUSAL_COPY[view.failure] : COPY.sharingPreparing}</p>;
  }
  return <section aria-label={COPY.route} className="grid gap-2">
    <div className="flex flex-wrap gap-2">
      <button type="button" className={ASK_CONTROL_CLASS} aria-pressed={view.route === 'local'} disabled={disabled} onClick={() => controls.setRoute('local')}>{COPY.local}</button>
      <button type="button" className={ASK_CONTROL_CLASS} aria-pressed={view.route === 'model'} disabled={disabled || !view.available} onClick={() => controls.setRoute('model')}>{COPY.model}</button>
    </div>
    {view.available ? <>
      <label className="grid gap-1 text-[12px] text-secondary">{COPY.provider}<select className={ASK_CONTROL_CLASS} disabled={disabled} value={view.provider}
        onChange={event => { if (event.target.value === 'openai' || event.target.value === 'gemini') controls.setProvider(event.target.value); }}>
        <option value="openai">OpenAI</option><option value="gemini">Google Gemini</option>
      </select></label>
      <p className="text-[12px] text-secondary">{COPY.providerModel(view.provider === 'openai' ? 'OpenAI' : 'Google Gemini', view.model)}</p>
      <p className="text-[12px] text-secondary">{COPY.modelReviewFirst}</p>
      <AgentBrowserProviderControl armed={false} disabled={disabled} effectiveSource={null} maxTurns={0} onArmedChange={() => undefined}
        storedSources={stored} onSaveKey={(source, value) => { void updateKey(source, value); }} onForgetKey={source => { void updateKey(source, null); }} />
      {keyFailure ? <p role="status" className="text-[12px] text-secondary">{COPY.keyFailed}</p> : null}
    </> : <p className="text-[12px] text-secondary">{COPY.modelUnavailable}</p>}
  </section>;
}
