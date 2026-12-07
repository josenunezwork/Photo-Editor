// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativePartnerProviderControlsV1, CreativePartnerProviderViewV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { CreativePartnerProviderControls } from './CreativePartnerProviderControls';
import { CREATIVE_PARTNER_HOST_COPY as COPY } from './creativePartnerHostCopy';

const keys = vi.hoisted(() => ({ list: vi.fn(async () => ({ providers: [], status: 'listed' as const })), save: vi.fn(), forget: vi.fn() }));
vi.mock('@/lib/library/providerKeyStore', () => ({ readStoredProviderListing: keys.list, setProviderKey: keys.save, forgetProviderKey: keys.forget,
  MIN_PROVIDER_KEY_CHARS: 8, MAX_PROVIDER_KEY_CHARS: 1000 }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
function fixture(available = true) {
  const view: CreativePartnerProviderViewV1 = { route: 'local', provider: 'openai', model: 'reviewed-model', available,
    status: 'idle', failure: null, review: null };
  const controls: CreativePartnerProviderControlsV1 = { getView: () => view, subscribe: () => () => undefined,
    setRoute: vi.fn(), setProvider: vi.fn(), approve: vi.fn(() => true), cancel: vi.fn() };
  return { controls, view };
}
describe('Ask provider presentation', () => {
  it('changes only the explicit route and reads key metadata without approving a request', async () => {
    const { controls } = fixture();
    render(<CreativePartnerProviderControls controls={controls} assignment={creativeAssignmentViewFixtureV1({ execution: 'idle' })}
      sourceLabel="Photo" mode="setup" onCancel={vi.fn()} />);
    await waitFor(() => expect(keys.list).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('radio', { name: COPY.model }));
    expect(controls.setRoute).toHaveBeenCalledExactlyOnceWith('model');
    expect(controls.approve).not.toHaveBeenCalled(); expect(keys.save).not.toHaveBeenCalled();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
  it('shows only the provider\u2019s own reviewed images, so a tray reference can never stand in for one', () => {
    const source = creativeAssignmentSourceFixtureV1();
    const image = (partId: string, role: 'original' | 'reference' | 'derived', dataUrl: string) => ({ partId, role, source,
      branchId: null, frameId: null, digest: `${partId}-digest`, width: 8, height: 8, bytes: 64, dataUrl });
    const view: CreativePartnerProviderViewV1 = { route: 'model', provider: 'openai', model: 'reviewed-model', available: true,
      status: 'ready', failure: null, review: { reviewId: 'review-1',
        allowance: { allowanceId: 'allowance-1', status: 'current', requestsSpent: 0, requestsLimit: 6, modelAttemptsSpent: 0, modelAttemptsLimit: 3,
          automaticRevisionsSpent: 0, automaticRevisionsLimit: 1, activeMillisecondsSpent: 0, activeMillisecondsLimit: 120_000, expiresAt: null },
        images: [image('part-original', 'original', 'data:image/png;base64,ORIGINAL'), image('part-reference', 'reference', 'data:image/png;base64,PROVIDER')],
        scope: { version: 'creative-partner-sharing-scope-v1', agreementId: 'agreement-1', assignmentId: 'assignment-1', sessionId: 'session-1',
          provider: 'openai', model: 'reviewed-model', sources: [source], referenceDigests: [], allowDerived: false,
          selectedText: ['Make it warmer'], context: null, operations: ['temperature'], maxImageBytes: 1024, maxImageEdge: 64 } } };
    const controls: CreativePartnerProviderControlsV1 = { getView: () => view, subscribe: () => () => undefined,
      setRoute: vi.fn(), setProvider: vi.fn(), approve: vi.fn(() => true), cancel: vi.fn() };
    render(<CreativePartnerProviderControls controls={controls} assignment={creativeAssignmentViewFixtureV1({ execution: 'idle' })}
      sourceLabel="Photo" mode="review" onCancel={vi.fn()} />);
    const rendered = screen.getAllByRole('img').map(node => (node as HTMLImageElement).getAttribute('src'));
    expect(rendered).toEqual(view.review!.images.map(item => item.dataUrl));
    expect(screen.getByRole('img', { name: COPY.referenceImage }).getAttribute('src')).toBe('data:image/png;base64,PROVIDER');
    expect(controls.approve).not.toHaveBeenCalled();
  });

  it('withholds model route and key lookup in an unavailable artifact', () => {
    const { controls } = fixture(false);
    const mounted = render(<CreativePartnerProviderControls controls={controls} assignment={creativeAssignmentViewFixtureV1({ execution: 'idle' })}
      sourceLabel="Photo" mode="setup" onCancel={vi.fn()} />);
    // The segmented control draws an unavailable segment as an aria-disabled button whose name ends "Unavailable.".
    const model = screen.getByRole('button', { name: `${COPY.model}. Unavailable.` }) as HTMLButtonElement;
    expect(model.getAttribute('aria-disabled')).toBe('true');
    expect(keys.list).not.toHaveBeenCalled();
    // G18: the explaining sentence rendered four lines below, bound to nothing.
    const reason = model.getAttribute('aria-describedby');
    expect(reason).not.toBeNull();
    expect(document.getElementById(reason!)?.textContent).toBe(COPY.modelUnavailable);
    // Presentation only: an unavailable route is still never selected.
    expect(controls.setRoute).not.toHaveBeenCalled();

    mounted.unmount();
    const available = fixture(true);
    render(<CreativePartnerProviderControls controls={available.controls} assignment={creativeAssignmentViewFixtureV1({ execution: 'idle' })}
      sourceLabel="Photo" mode="setup" onCancel={vi.fn()} />);
    expect(screen.getByRole('radio', { name: COPY.model }).getAttribute('aria-describedby')).toBeNull();
    expect(screen.queryByText(COPY.modelUnavailable)).toBeNull();
  });
});
