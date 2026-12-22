import { describe, expect, it } from 'vitest';
import { WHITE_BALANCE_PICK_COPY } from '@/lib/color/whiteBalancePick';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { DEFAULT_SELECT_PREVIEW_DESCRIPTION } from './selectMeta';

// The visible key hint is "Esc" everywhere; aria-keyshortcuts keeps the full "Escape" key name.
describe('Esc is the one visible spelling', () => {
  it('select preview hint reads "Esc restores"', () => {
    expect(DEFAULT_SELECT_PREVIEW_DESCRIPTION).toContain('Esc restores');
    expect(DEFAULT_SELECT_PREVIEW_DESCRIPTION).not.toContain('Escape');
  });
  it('white balance help says Esc cancels', () => {
    expect(WHITE_BALANCE_PICK_COPY.help).toContain('Esc cancels');
    expect(JSON.stringify(WHITE_BALANCE_PICK_COPY)).not.toContain('Escape');
  });
  it('Ask area hints use one "Esc cancels" form', () => {
    const all = JSON.stringify(ASK_AREA_COPY);
    expect(all).not.toContain('Escape');
    expect(all).not.toContain('Esc to cancel');
    expect(ASK_AREA_COPY.pointHint).toMatch(/Esc cancels$/u);
  });
});
