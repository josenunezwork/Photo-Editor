// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativePartnerProviderControlsV1, CreativePartnerProviderViewV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { CreativePartnerProviderControls } from './CreativePartnerProviderControls';
import { CREATIVE_PARTNER_HOST_COPY as COPY } from './creativePartnerHostCopy';

const keys = vi.hoisted(() => ({ list: vi.fn(async () => []), save: vi.fn(), forget: vi.fn() }));
vi.mock('@/lib/library/providerKeyStore', () => ({ listStoredProviders: keys.list, setProviderKey: keys.save, forgetProviderKey: keys.forget,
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
    fireEvent.click(screen.getByRole('button', { name: COPY.model }));
    expect(controls.setRoute).toHaveBeenCalledExactlyOnceWith('model');
    expect(controls.approve).not.toHaveBeenCalled(); expect(keys.save).not.toHaveBeenCalled();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
  it('withholds model route and key lookup in an unavailable artifact', () => {
    const { controls } = fixture(false);
    render(<CreativePartnerProviderControls controls={controls} assignment={creativeAssignmentViewFixtureV1({ execution: 'idle' })}
      sourceLabel="Photo" mode="setup" onCancel={vi.fn()} />);
    expect((screen.getByRole('button', { name: COPY.model }) as HTMLButtonElement).disabled).toBe(true);
    expect(keys.list).not.toHaveBeenCalled();
  });
});
