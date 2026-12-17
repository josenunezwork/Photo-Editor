import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PAID_PIPELINE_DRY_RUN_SCENARIOS, runPaidPipelineDryRun, type PaidPipelineDryRunReport } from './paidPipelineDryRun';
import { runPaidPipelineDryRunCheck } from './runtimeGateChecks';

// Break-and-restore (2026-12-07, local patches, not committed): each live-check-10 defect put back makes this suite red.
//   paidPatchPrompt surfaceHint without namedTargetHint (w1-prompt NO_TRACE strip)  -> cable-no-trace-brief names "cable" 0 times
//   geminiImageService mask gate read on the soft-zone core (w2-maskgate)            -> every cable-* sends a mask image its own geometry does not need
//   weightGenerativeSoftZone without the 2 px core rim weight (w1-softzone rim)       -> cable-clean refused (hardware-inventory reads the kept ring)
//   alignment-outside-mask + textured-residual + exterior-residual disabled          -> cable-reframed accepted
//   PAID_REMOVAL_RELIGHT_PER_1024_PX back to 64 (live check w6, cable shadow step)    -> long-shadow-clean leaves 27% of the shadow
describe('paid pipeline dry run', () => {
  let report: PaidPipelineDryRunReport;
  const processFetch = vi.fn<typeof fetch>(async () => { throw new Error('no network in the paid dry run'); });
  beforeAll(async () => {
    vi.stubGlobal('fetch', processFetch);
    report = await runPaidPipelineDryRun();
  }, 120_000);
  afterAll(() => { vi.unstubAllGlobals(); });

  it('runs the whole chain on every scenario with no issue and nothing on the network', () => {
    expect(report.issues).toEqual([]);
    expect(report.networkCalls).toBe(0);
    expect(processFetch).not.toHaveBeenCalled();
    expect(report.scenarios.map(item => item.name)).toEqual(PAID_PIPELINE_DRY_RUN_SCENARIOS.map(item => item.name));
    for (const item of report.scenarios) expect(item.posts, item.name).toBe(1);
  });

  it('sends the short lead mask-free, naming the cable exactly once; two separate marks keep the mask image', () => {
    const byName = new Map(report.scenarios.map(item => [item.name, item]));
    for (const name of ['cable-clean', 'cable-dark-lift', 'cable-no-trace-brief', 'cable-reframed', 'long-shadow-clean']) {
      expect(byName.get(name)?.sentImages, name).toBe(1);
      expect(byName.get(name)?.targetMentions, name).toBe(1);
    }
    expect(byName.get('two-marks-mask')?.sentImages).toBe(2);
    expect(byName.get('two-marks-mask')?.transport).toBeUndefined();
    // The structured brief's keep-list reaches the wire whole, and the older finding-shaped brief still names the target.
    expect(byName.get('cable-clean')?.instruction).toContain('remove the cable, together with any shadow, leaving the ceramic bowl untouched.');
    expect(byName.get('cable-no-trace-brief')?.instruction).toContain('remove the white cable, together with any shadow.');
  });

  it('composes the accepted replies inside the zone only and refuses the reframed one', () => {
    for (const item of report.scenarios) {
      if (item.name === 'cable-reframed') {
        expect(item.outcome).toBe('refused');
        expect(item.refusal).toMatch(/check (?:alignment-outside-mask|textured-residual|exterior-residual)/u);
        continue;
      }
      expect(item.outcome, item.name).toBe('accepted');
      expect(item.metrics.outsideZoneChanged, item.name).toBe(0);
    }
  });

  it('takes a long cast shadow whole when the reply removes it with the lead (no step at the zone edge)', () => {
    const item = report.scenarios.find(scenario => scenario.name === 'long-shadow-clean');
    expect(item?.outcome).toBe('accepted');
    expect(item?.metrics.shadowLeft).toBe(0);
  });

  it('runs the default removal as a tagged hard mask end to end: PNG out, PNG reply composed inside the sent mask, receipt settled', () => {
    const item = report.scenarios.find(scenario => scenario.name === 'cable-hard-mask');
    expect(item?.issues).toEqual([]);
    expect(item?.transport).toBe('hard-mask');
    expect(item?.outcome).toBe('accepted');
    expect(item?.sentImages).toBe(2);
    expect(item?.metrics.writtenPixels).toBeGreaterThan(0);
    expect(item?.metrics.outsideSentMask).toBe(0);
    expect(item?.metrics.outsideZoneChanged).toBe(0);
  });
});

describe('paid pipeline dry run, an outcome that departs from the scenario', () => {
  it('stays an issue and records a same-process rerun with the POST and reply digests (places a flake before or after the wire)', async () => {
    const clean = PAID_PIPELINE_DRY_RUN_SCENARIOS.find(item => item.name === 'cable-clean')!;
    const report = await runPaidPipelineDryRun([{ ...clean, expect: 'refused' }]);
    expect(report.scenarios[0]?.outcome).toBe('accepted');
    expect(report.scenarios[0]?.wire.post).toMatch(/^[0-9a-f]{16}$/u);
    expect(report.scenarios[0]?.wire.reply).toMatch(/^[0-9a-f]{16}$/u);
    expect(report.issues).toEqual([
      'cable-clean: expected the reply refused, it was accepted',
      'cable-clean: rerun in the same process was accepted; POST body identical; reply identical',
    ]);
  }, 120_000);

  it('keeps the first run\'s issue and digests when the record-only rerun throws', async () => {
    const clean = PAID_PIPELINE_DRY_RUN_SCENARIOS.find(item => item.name === 'cable-clean')!;
    let reads = 0;
    const scenario = { ...clean, expect: 'refused' as const, get scene() { if (++reads > 2) throw new Error('boom on rerun'); return 'cable' as const; } };
    const report = await runPaidPipelineDryRun([scenario]);
    expect(report.scenarios[0]?.outcome).toBe('accepted');
    expect(report.scenarios[0]?.wire.post).toMatch(/^[0-9a-f]{16}$/u);
    expect(report.issues).toEqual([
      'cable-clean: expected the reply refused, it was accepted',
      'cable-clean: rerun threw: boom on rerun',
    ]);
  }, 120_000);
});

describe('paid-pipeline-dry-run runtime gate check', () => {
  it('passes on the current chain and reports what it executed', async () => {
    const check = await runPaidPipelineDryRunCheck();
    expect(check.reason).toBeNull();
    expect(check.executed).toMatchObject({ scenarios: PAID_PIPELINE_DRY_RUN_SCENARIOS.length, posts: PAID_PIPELINE_DRY_RUN_SCENARIOS.length, refusedReplies: 1, maskImagesSent: 1, hardMaskCalls: 1 });
    expect(check.metrics).toMatchObject({ networkCalls: 0, issues: 0 });
  }, 120_000);
});
