/**
 * UX9 G5 — `--from-report --update` builds a baseline from a report produced on another machine.
 * The flag exists so the Linux baseline can be cut from a CI artifact without a Linux checkout, so
 * what matters is that it takes the platform and commit from the REPORT, that it produces exactly
 * what a tour on that platform would have produced, and that it refuses the two ways it could lie.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { censusCoverageFailures, partitionCensusFindings, measureCensusContext } from './ui-census-coverage.mjs';

const ROOT = resolve(__dirname, '..');
const SCRIPT = resolve(ROOT, 'scripts/ui-census.mjs');

type Surface = { status: string } & Record<string, unknown>;
type Report = {
  platform: string;
  commit: string;
  contexts: Record<string, { hub: Record<string, unknown>; editor: Record<string, unknown>; errors: string[]; askError?: string }>;
};

const CONTEXTS = ['desk1440', 'desk1280', 'tablet1024touch', 'phone375', 'short1280x560'];
const MENUS = ['File', 'Edit', 'Image', 'Layer', 'Select', 'Filter', 'View', 'Window', 'Help'];
const DIALOGS = [
  'Edit/Preferences', 'File/Open Recent', 'Image/Canvas Size', 'File/Export for Web',
  'Help/Keyboard Shortcuts|Shortcuts', 'File/Save Project As', 'Image/Image Size',
  'Layer/New Layer…|New Layer\\b', 'File/New…|New Document',
];

function probe() {
  return {
    tightInputs: [], truncated: [], clipped: [], small: [], lowContrast: [],
    unnamed: [], titleOnly: [], errors: [], collisions: [], focusables: 0,
    overlaps: 0, hOverflow: false,
  };
}

function report(overrides: Partial<Report> = {}): Report {
  const contexts: Report['contexts'] = {};
  for (const key of CONTEXTS) {
    contexts[key] = {
      hub: {
        landing: { ...probe(), truncated: [{ text: 'x' }] },
        Projects: probe(), Recents: probe(), Start: probe(), Review: probe(), ask: probe(), marketplace: probe(), askLeftHub: true,
      },
      editor: {
        essentials: probe(), ask: probe(),
        panels: { layers: probe(), inspector: probe(), history: probe(), color: probe() },
        ...(key === 'phone375'
          ? { narrowPanelSheet: { closed: true } }
          : {
            pro: probe(), palette: probe(),
            menus: Object.fromEntries(MENUS.map((name) => [name, { scrollHeight: 100 }])),
            dialogs: Object.fromEntries(DIALOGS.map((name) => [name, { initialFocusClass: 'control' }])),
          }),
      },
      errors: [],
    };
  }
  return { platform: 'linux', commit: 'c0ffee'.padEnd(40, '0'), contexts, ...overrides };
}

function run(args: string[], dir: string) {
  try {
    return { code: 0, out: execFileSync('node', [SCRIPT, ...args], { cwd: dir, encoding: 'utf8', stdio: 'pipe' }) };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return { code: failure.status ?? 1, out: `${failure.stdout ?? ''}${failure.stderr ?? ''}` };
  }
}

describe('ui-census --from-report', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'ui-census-from-report-'));

  it('requires a marketplace measurement even without a counter baseline', () => {
    const incomplete = report();
    delete incomplete.contexts.phone375.hub.marketplace;
    expect(censusCoverageFailures(incomplete, CONTEXTS, null, MENUS, DIALOGS))
      .toContainEqual({ context: 'phone375', line: 'hub.marketplace: required surface was not measured' });
  });

  it('writes the REPORT’s platform baseline, with the report’s own commit, without touring', () => {
    const reportPath = resolve(dir, 'report.json');
    const out = resolve(dir, 'baseline.json');
    writeFileSync(reportPath, JSON.stringify(report()));
    const result = run(['--from-report', reportPath, '--update', '--out-baseline', out], dir);
    expect(result.code).toBe(0);
    expect(result.out).toContain('No tour was run.');
    const baseline = JSON.parse(readFileSync(out, 'utf8')) as {
      platform: string; commit: string; contexts: Record<string, { surfaces: Record<string, Surface> }>;
    };
    expect(baseline.platform).toBe('linux');
    expect(baseline.commit).toBe('c0ffee'.padEnd(40, '0'));
    expect(Object.keys(baseline.contexts)).toEqual(CONTEXTS);
    expect(baseline.contexts.phone375.surfaces['hub.landing'].truncated).toBe(1);
    expect(baseline.contexts.phone375.surfaces['panel.layers'].status).toBe('ok');
  });

  it('refuses a report that does not carry every context', () => {
    const reportPath = resolve(dir, 'partial.json');
    const partial = report();
    delete partial.contexts.phone375;
    writeFileSync(reportPath, JSON.stringify(partial));
    const result = run(['--from-report', reportPath, '--update', '--out-baseline', resolve(dir, 'no.json')], dir);
    expect(result.code).toBe(1);
    expect(result.out).toContain('missing context(s) phone375');
  });

  it('refuses missing required surfaces even when the destination platform has no baseline', () => {
    const reportPath = resolve(dir, 'missing-surface.json');
    const out = resolve(dir, 'missing-surface-baseline.json');
    const incomplete = report({ platform: 'unbaselined-census-test' });
    delete incomplete.contexts.phone375.hub.ask;
    writeFileSync(reportPath, JSON.stringify(incomplete));
    const result = run(['--from-report', reportPath, '--update', '--out-baseline', out], dir);
    expect(result.code).toBe(1);
    expect(result.out).toContain('hub.ask');
    expect(existsSync(out)).toBe(false);
  });

  it('refuses a failed surface and an empty object disguised as a measurement', () => {
    for (const [name, broken] of [['failed', 'click-failed'], ['empty', {}]] as const) {
      const reportPath = resolve(dir, `${name}-surface.json`);
      const out = resolve(dir, `${name}-surface-baseline.json`);
      const incomplete = report();
      incomplete.contexts.desk1440.editor.ask = broken;
      writeFileSync(reportPath, JSON.stringify(incomplete));
      const result = run(['--from-report', reportPath, '--update', '--out-baseline', out], dir);
      expect(result.code).toBe(1);
      expect(result.out).toContain('editor.ask: measurement is not ok');
      expect(existsSync(out)).toBe(false);
    }
  });

  it('rejects a vanished formerly baselined surface, including one outside the required inventory', () => {
    const failures = censusCoverageFailures(report(), CONTEXTS, {
      contexts: { desk1440: { surfaces: { 'proPanel.custom': { status: 'ok' } } } },
    }, MENUS, DIALOGS);
    expect(failures).toContainEqual({ context: 'desk1440', line: 'proPanel.custom: required surface was not measured' });
  });

  it('rejects a formerly baselined context on full tours without widening subset diagnostics', () => {
    const baseline = { contexts: { retiredViewport: { surfaces: {} } } };
    expect(censusCoverageFailures(report(), CONTEXTS, baseline, MENUS, DIALOGS))
      .toContainEqual({ context: 'retiredViewport', line: 'previously baselined context was not visited' });
    expect(censusCoverageFailures(report(), ['phone375'], baseline, MENUS, DIALOGS)).toEqual([]);
  });

  it('rejects a newly attempted panel failure and page errors without a counter baseline', () => {
    const incomplete = report();
    incomplete.contexts.desk1440.editor.panels = {
      ...(incomplete.contexts.desk1440.editor.panels as Record<string, unknown>),
      experimental: 'click-failed',
    };
    incomplete.contexts.desk1440.editor.ask = { ...probe(), errors: ['unexpected page error'] };
    const failures = censusCoverageFailures(incomplete, CONTEXTS, null, MENUS, DIALOGS);
    expect(failures).toContainEqual({ context: 'desk1440', line: 'panel.experimental: measurement is not ok (click-failed)' });
    expect(failures).toContainEqual({ context: 'desk1440', line: 'editor.ask: page errors were recorded' });
  });

  it('rejects missing menu and dialog measurements, an Ask tour error, and an unclosed phone drawer', () => {
    const incomplete = report();
    incomplete.contexts.desk1280.editor.menus = { File: 'did-not-open' };
    incomplete.contexts.desk1280.editor.dialogs = { 'Edit/Preferences': 'not-opened' };
    incomplete.contexts.phone375.editor.narrowPanelSheet = { closed: false };
    incomplete.contexts.phone375.askError = 'Hub navigation blocked';
    const failures = censusCoverageFailures(incomplete, CONTEXTS, null, MENUS, DIALOGS);
    expect(failures).toContainEqual({ context: 'desk1280', line: 'menu.File: measurement is missing or not ok' });
    expect(failures).toContainEqual({ context: 'desk1280', line: 'dialog.Edit/Preferences: measurement is missing or not ok' });
    expect(failures).toContainEqual({ context: 'phone375', line: 'Ask tour failed: Hub navigation blocked' });
    expect(failures).toContainEqual({ context: 'phone375', line: 'phone inspector drawer did not close before later measurements' });
  });

  it('keeps an explicit phone subset diagnostic scoped to its requested viewport', () => {
    const onlyPhone = report();
    delete onlyPhone.contexts.desk1440;
    expect(censusCoverageFailures(onlyPhone, ['phone375'], null, MENUS, DIALOGS)).toEqual([]);
  });

  it('refuses to write the running platform’s own committed baseline from an untoured report', () => {
    const reportPath = resolve(dir, 'self.json');
    writeFileSync(reportPath, JSON.stringify(report({ platform: process.platform })));
    const committed = resolve(ROOT, `scripts/ui-census.baseline.${process.platform}.json`);
    // A platform whose baseline has not been cut yet (Linux, until CI's census step runs) must
    // still refuse — and must not conjure the missing baseline into existence.
    const before = existsSync(committed) ? readFileSync(committed, 'utf8') : null;
    const result = run(['--from-report', reportPath, '--update'], dir);
    expect(result.code).toBe(1);
    expect(result.out).toContain('nothing was toured');
    // The point of the refusal is the file on disk, not the message: assert it was not touched.
    if (before === null) expect(existsSync(committed)).toBe(false);
    else expect(readFileSync(committed, 'utf8')).toBe(before);
  });

  it('refuses a report with no platform, and refuses to compare instead of write', () => {
    const reportPath = resolve(dir, 'old.json');
    const legacy = report() as Partial<Report>;
    delete legacy.platform;
    writeFileSync(reportPath, JSON.stringify(legacy));
    expect(run(['--from-report', reportPath, '--update', '--out-baseline', resolve(dir, 'no2.json')], dir).out)
      .toContain('carries no "platform"');
    expect(run(['--from-report', reportPath], dir).out).toContain('only makes sense with --update');
  });
});


describe('landing census scope', () => {
  const findings = CONTEXTS.map(context => ({ context, line: 'regression or failed measurement' }));
  it('gates all three desktop contexts and retains tablet and phone findings as information', () => {
    const verdict = partitionCensusFindings(findings, true);
    expect(verdict.gated.map(entry => entry.context)).toEqual(['desk1440', 'desk1280', 'short1280x560']);
    expect(verdict.informational.map(entry => entry.context)).toEqual(['tablet1024touch', 'phone375']);
    expect(partitionCensusFindings(findings.slice(2, 4), true).gated).toEqual([]);
  });
  it('keeps all five contexts strict outside the landing scope', () => {
    expect(partitionCensusFindings(findings, false)).toEqual({ gated: findings, informational: [] });
  });
  it('records thrown viewport failures and continues, with only desktop failures gating landing', async () => {
    const measured = report();
    const visited: string[] = [];
    for (const context of CONTEXTS) {
      await measureCensusContext(measured, context, async () => {
        visited.push(context);
        if (context === 'phone375') throw new Error('viewport tour failed');
      });
    }
    expect(visited).toEqual(CONTEXTS);
    const failures = censusCoverageFailures(measured, CONTEXTS, null, MENUS, DIALOGS);
    expect(partitionCensusFindings(failures, true).gated).toEqual([]);
    expect(partitionCensusFindings(failures, false).gated).toContainEqual({ context: 'phone375', line: 'page errors were recorded during the tour' });
    await measureCensusContext(measured, 'desk1280', async () => { throw new Error('desktop failed'); });
    expect(partitionCensusFindings(censusCoverageFailures(measured, CONTEXTS, null, MENUS, DIALOGS), true).gated)
      .toContainEqual({ context: 'desk1280', line: 'page errors were recorded during the tour' });
  });
  it('refuses desktop-only baseline updates', () => {
    expect(run(['--desktop-only', '--update'], ROOT).out).toContain('--update requires gating all five contexts');
  });
});
