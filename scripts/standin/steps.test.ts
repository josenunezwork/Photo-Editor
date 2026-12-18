// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GROUP_ENGINE_COPY } from '@/ui/automation/agentRun/creative/partner/group-engine/groupEngineCopy';
import { GENERAL_IMAGE_SEND_CARD_COPY } from '@/ui/automation/agentRun/generalImage/generalImageSendCardCopy';
import { FLOW_HELD, FLOW_READY, FLOW_REQUEST, flowFiles, flowSteps, formatFlowSteps, parseFlowArguments } from './steps';

const NOW = new Date('2026-12-18T10:11:12.345Z');

describe('the scripted run options', () => {
  it('defaults to the default scenario, the usual ports (taken only if free) and a fresh run folder', () => {
    expect(parseFlowArguments([], NOW, '/repo')).toEqual({
      scenario: 'default', pagePort: 5173, enginePort: 48732, out: '/repo/.tmp/standin/2026-12-18T10-11-12-345Z', timeoutMs: 30 * 60_000, check: false,
    });
  });

  it('reads every option, after a bare --', () => {
    expect(parseFlowArguments(['--', '--scenario', 'refusal', '--page-port', '5199', '--engine-port', '48740', '--out', '.tmp/runs/a', '--timeout-min', '2.5', '--check'], NOW, '/repo'))
      .toEqual({ scenario: 'refusal', pagePort: 5199, enginePort: 48740, out: '/repo/.tmp/runs/a', timeoutMs: 150_000, check: true });
  });

  it('refuses unknown flags, missing values, bad ports, equal ports, held-out folders and bad timeouts', () => {
    expect(() => parseFlowArguments(['--headed'])).toThrow(/Unknown option --headed/);
    expect(() => parseFlowArguments(['--scenario'])).toThrow(/needs a value/);
    expect(() => parseFlowArguments(['--page-port', '80'])).toThrow(/port from 1024/);
    expect(() => parseFlowArguments(['--engine-port', 'x'])).toThrow(/port from 1024/);
    expect(() => parseFlowArguments(['--page-port', '6000', '--engine-port', '6000'])).toThrow(/must differ/);
    expect(() => parseFlowArguments(['--out', '/x/heldout/run'])).toThrow(/held-out/);
    expect(() => parseFlowArguments(['--timeout-min', '0'])).toThrow(/timeout/);
  });

  it('refuses a run folder outside the repo\'s .tmp/, where the pairing link would be tracked or shared', () => {
    for (const out of ['runs/a', '.tmp', '.tmp/../runs', '/elsewhere/run', '/repo/.tmpx/run']) {
      expect(() => parseFlowArguments(['--out', out], NOW, '/repo'), out).toThrow(/inside the repo's \.tmp/);
    }
    expect(parseFlowArguments(['--out', '/repo/.tmp/standin/mine'], NOW, '/repo').out).toBe('/repo/.tmp/standin/mine');
  });

  it('keeps every file of a run inside its folder', () => {
    const files = flowFiles('/runs/a');
    for (const path of Object.values(files)) expect(path.startsWith('/runs/a/')).toBe(true);
  });
});

describe('the numbered steps', () => {
  const context = { pageUrl: 'http://127.0.0.1:5173/', linkFile: '/runs/a/pairing-link.txt', pageRecordFile: '/runs/a/page.json', scenario: 'default' };
  const steps = flowSteps(context);

  it('go from the pairing link to the page record in order: seed, open, fix, keep, offer, card, approve, release, Stop, Keep All', () => {
    const order = ['pairing-link.txt', 'pageRun.ts', 'seed(', 'openHeld', 'type exactly', "until('send-card')", "press('send-with-photo')", "until('engine-draft')", "press('keep-draft')", "until('offer')", "press('save')", "press('offer')",
      "press('approve')", "press('release')", "press('stop')", "press('keep-all')", 'record()'];
    const positions = order.map(marker => steps.findIndex(step => step.includes(marker)));
    expect(positions.every(position => position >= 0), JSON.stringify(positions)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(steps.at(-1)).toContain('/runs/a/page.json');
  });

  it('load the helper from the page origin and seed the numbers the report expects', () => {
    expect(steps.join('\n')).toContain("import('http://127.0.0.1:5173/scripts/standin/pageRun.ts')");
    expect(steps.join('\n')).toContain(`seed(${FLOW_HELD.toString()}, ${FLOW_READY.toString()})`);
    expect(steps.join('\n')).toContain(`the other ${(FLOW_HELD - 1).toString()}`);
    expect(steps.join('\n')).toContain(`Send the Other ${(FLOW_HELD - 2).toString()}`);
  });

  it('type the engine request and say what the page shows after each click, in the page\'s own words', () => {
    const text = steps.join('\n');
    expect(text).toContain(`type exactly "${FLOW_REQUEST}"`);
    expect(text).toContain(GENERAL_IMAGE_SEND_CARD_COPY.standIn);
    expect(text).toContain(GROUP_ENGINE_COPY.standIn);
    expect(text).toContain('Send with photo');
    expect(text).toContain("look.offer.kind is 'needs-consent'");
    expect(text).toContain('click send once more');
    expect(text).toContain('Stand-in held run');
    expect(text).not.toMatch(/first held photo|photo #1|standin-01/);
  });

  it('never put the pairing token in a step, and say not to press Return', () => {
    expect(steps.join('\n')).not.toMatch(/#engine=|[a-f0-9]{64}/);
    expect(steps.join('\n')).toContain('do not press Return');
  });

  it('are numbered from 1', () => {
    const text = formatFlowSteps(context).split('\n');
    expect(text[0]).toMatch(/^ 1\. /);
    expect(text.at(-1)).toMatch(new RegExp(`^${steps.length.toString()}\\. `));
  });
});
