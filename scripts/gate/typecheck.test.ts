import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chooseCompiler, compilerBinary, DEPENDS, expandProjects, PROJECTS, runTypecheck, runMode, runTypecheckParallel, SERIAL_ENV, TSC_ENV, TSC_ONLY_PROJECTS, TSGO_ENV } from './typecheck.mjs';

const root = '/repo';

function harness(options: { env?: NodeJS.ProcessEnv; tsgo?: boolean; fail?: string } = {}) {
  const calls: { binary: string; args: readonly string[] }[] = [];
  const result = runTypecheck({
    root,
    projects: ['typecheck', 'scripts', 'desktop'],
    env: options.env ?? {},
    exists: path => path === compilerBinary(root, 'tsgo') ? options.tsgo ?? true : true,
    run: (binary, args) => { calls.push({ binary, args }); return options.fail && args.join(' ') === PROJECTS[options.fail].join(' ') ? 2 : 0; },
    log: () => {},
  });
  return { result, calls };
}

describe('typecheck compiler choice', () => {
  it('runs every project through tsgo by default, in the old order with the old flags', () => {
    const { result, calls } = harness();
    expect(result.status).toBe(0);
    expect(calls.map(call => call.args.join(' '))).toEqual([
      '-b tsconfig.app.json',
      '--noEmit -p tsconfig.tests.automation.json',
      '--noEmit -p tsconfig.tests.app.json',
      '--noEmit -p tsconfig.scripts.json',
      '--noEmit -p desktop/tsconfig.json',
    ]);
    const expected = result.runs.map(run => TSC_ONLY_PROJECTS.has(run.project) ? 'tsc' : 'tsgo');
    expect(result.runs.map(run => run.compiler)).toEqual(expected);
    expect(calls.map(call => call.binary)).toEqual(expected.map(compiler => compilerBinary(root, compiler as 'tsc' | 'tsgo')));
  });

  it('the env switch picks tsc for all projects or for the named ones only', () => {
    expect(harness({ env: { [TSC_ENV]: 'all' } }).result.runs.every(run => run.compiler === 'tsc')).toBe(true);
    const named = harness({ env: { [TSC_ENV]: 'scripts, desktop' } }).result.runs;
    expect(named.filter(run => run.compiler === 'tsc').map(run => run.project).sort()).toEqual(
      [...new Set(['scripts', 'desktop', ...TSC_ONLY_PROJECTS])].sort());
    expect(named.find(run => run.project === 'scripts')?.reason).toBe(`${TSC_ENV}=scripts, desktop`);
  });

  it('no project is held on tsc: every one agreed with tsc on the clean tree and a mutant', () => {
    expect([...TSC_ONLY_PROJECTS]).toEqual([]);
    expect(harness().result.runs.map(run => `${run.project}:${run.compiler}`)).toEqual(
      ['app:tsgo', 'tests.automation:tsgo', 'tests.app:tsgo', 'scripts:tsgo', 'desktop:tsgo']);
  });

  it('GATE_TSGO=0 routes every project to tsc; any other value leaves tsgo on', () => {
    const { result, calls } = harness({ env: { [TSGO_ENV]: '0' } });
    expect(result.runs.map(run => `${run.compiler} ${run.reason}`)).toEqual(Array(5).fill('tsc GATE_TSGO=0'));
    expect(new Set(calls.map(call => call.binary))).toEqual(new Set([compilerBinary(root, 'tsc')]));
    expect(chooseCompiler({ project: 'app', env: { [TSGO_ENV]: '1' }, tsgoAvailable: true }).compiler).toBe('tsgo');
    expect(chooseCompiler({ project: 'app', env: { [TSGO_ENV]: '' }, tsgoAvailable: true }).compiler).toBe('tsgo');
  });

  it('a project not held on tsc runs tsgo unless the env names it', () => {
    expect(TSC_ONLY_PROJECTS.has('desktop')).toBe(false);
    expect(chooseCompiler({ project: 'desktop', tsgoAvailable: true }).compiler).toBe('tsgo');
    expect(chooseCompiler({ project: 'desktop', env: { [TSC_ENV]: 'desktop' }, tsgoAvailable: true }).compiler).toBe('tsc');
    expect(chooseCompiler({ project: 'desktop', env: { [TSC_ENV]: 'all' }, tsgoAvailable: true }).compiler).toBe('tsc');
    expect(chooseCompiler({ project: 'desktop', env: { [TSC_ENV]: 'scripts' }, tsgoAvailable: true }).compiler).toBe('tsgo');
  });

  it('a missing tsgo binary falls back to tsc for every project', () => {
    const { result, calls } = harness({ tsgo: false });
    expect(result.runs.every(run => run.compiler === 'tsc')).toBe(true);
    expect(new Set(calls.map(call => call.binary))).toEqual(new Set([compilerBinary(root, 'tsc')]));
    expect(chooseCompiler({ project: 'desktop', tsgoAvailable: false }).reason).toBe('tsgo binary not installed');
  });

  it('stops at the first failing project and returns its status, like the && chain', () => {
    const { result, calls } = harness({ fail: 'tests.automation' });
    expect(result.status).toBe(2);
    expect(calls).toHaveLength(2);
  });

  it('expands groups, rejects unknown names', () => {
    expect(expandProjects(['typecheck'])).toEqual(['app', 'tests.automation', 'tests.app']);
    expect(expandProjects(['scripts'])).toEqual(['scripts']);
    expect(() => expandProjects(['nope'])).toThrow(/unknown typecheck project/);
  });

  it('the package scripts route through this runner', () => {
    const scripts = JSON.parse(readFileSync(resolve(__dirname, '../../package.json'), 'utf8')).scripts as Record<string, string>;
    expect(scripts.typecheck).toBe('node scripts/gate/typecheck.mjs typecheck');
    expect(scripts['typecheck:scripts']).toBe('node scripts/gate/typecheck.mjs scripts');
  });
});

/** Run the side-by-side runner with fake compilers: each project finishes after `ms[project]` (default 10) with
 * output `out:<project>` and status 2 when it is in `fail`. Records start/finish events and what was printed. */
async function parallelHarness(options: { fail?: string[]; ms?: Record<string, number>; env?: NodeJS.ProcessEnv } = {}) {
  const events: string[] = [];
  const printed: string[] = [];
  const projectOf = (args: readonly string[]) => Object.keys(PROJECTS).find(name => PROJECTS[name].join(' ') === args.join(' '))!;
  const result = await runTypecheckParallel({
    root,
    projects: ['typecheck', 'scripts', 'desktop'],
    env: options.env ?? {},
    exists: () => true,
    start: (_binary, args) => {
      const project = projectOf(args);
      events.push(`start ${project}`);
      return new Promise(done => setTimeout(() => {
        events.push(`end ${project}`);
        done({ status: options.fail?.includes(project) ? 2 : 0, output: `out:${project}\n` });
      }, options.ms?.[project] ?? 10));
    },
    log: line => printed.push(line),
    write: text => printed.push(text.trim()),
  });
  return { result, events, printed };
}

describe('typecheck side by side', () => {
  it('starts tests and scripts together after app passes; desktop starts at once', async () => {
    const { result, events, printed } = await parallelHarness({ ms: { app: 40 } });
    expect(result.status).toBe(0);
    const at = (event: string) => events.indexOf(event);
    expect(at('start desktop')).toBeLessThan(at('end app'));
    expect(at('start tests.automation')).toBeGreaterThan(at('end app'));
    expect(at('start tests.app')).toBeGreaterThan(at('end app'));
    expect(at('start scripts')).toBeGreaterThan(at('end app'));
    expect(at('start tests.app')).toBeLessThan(at('end tests.automation'));   // the test and script projects overlap
    expect(at('start scripts')).toBeLessThan(at('end tests.automation'));
    // Reported in the old order with the old log lines, whatever order they finished in.
    expect(printed.filter(line => line.startsWith('out:'))).toEqual(
      ['out:app', 'out:tests.automation', 'out:tests.app', 'out:scripts', 'out:desktop']);
    expect(printed[0]).toBe('typecheck app: tsgo -b tsconfig.app.json');
    expect(result.runs.map(run => `${run.project}:${run.compiler}`)).toEqual(
      ['app:tsgo', 'tests.automation:tsgo', 'tests.app:tsgo', 'scripts:tsgo', 'desktop:tsgo']);
  });

  it('a failing app skips tests and scripts and reports app only', async () => {
    const { result, events, printed } = await parallelHarness({ fail: ['app'] });
    expect(result.status).toBe(2);
    expect(events).not.toContain('start tests.automation');
    expect(events).not.toContain('start tests.app');
    expect(events).not.toContain('start scripts');
    expect(printed).toEqual(['typecheck app: tsgo -b tsconfig.app.json', 'out:app']);
  });

  it('a failing tests.automation gives its status and prints nothing from the projects after it, which still ran', async () => {
    const { result, events, printed } = await parallelHarness({ fail: ['tests.automation', 'scripts'] });
    expect(result.status).toBe(2);
    expect(events).toEqual(expect.arrayContaining(['end tests.app', 'end scripts', 'end desktop']));
    expect(printed.filter(line => line.startsWith('out:'))).toEqual(['out:app', 'out:tests.automation']);
    expect(result.runs.map(run => run.project)).toEqual(['app', 'tests.automation']);
  });

  it('the compiler switches still apply side by side', async () => {
    const { result } = await parallelHarness({ env: { [TSGO_ENV]: '0' } });
    expect(result.runs.every(run => run.compiler === 'tsc')).toBe(true);
    const named = await parallelHarness({ env: { [TSC_ENV]: 'scripts' } });
    expect(named.result.runs.find(run => run.project === 'scripts')?.compiler).toBe('tsc');
  });

  it('a test project asked for alone does not wait for an app run when app declarations already exist', async () => {
    const events: string[] = [];
    const result = await runTypecheckParallel({ root, projects: ['tests.app'], env: {}, exists: () => true,
      start: async (_binary, args) => { events.push(args.join(' ')); return { status: 0, output: '' }; }, log: () => {}, write: () => {} });
    expect(result.status).toBe(0);
    expect(events).toEqual(['--noEmit -p tsconfig.tests.app.json']);
  });

  it('auto-prepends app when scripts is requested alone on a cold tree without tsconfig.app.tsbuildinfo', async () => {
    const parallelEvents: string[] = [];
    const coldExists = (path: string) => !path.endsWith('tsconfig.app.tsbuildinfo');
    const parallelResult = await runTypecheckParallel({
      root,
      projects: ['scripts'],
      env: {},
      exists: coldExists,
      start: async (_binary, args) => {
        parallelEvents.push(`start ${args.join(' ')}`);
        await new Promise(done => setTimeout(done, 10));
        parallelEvents.push(`end ${args.join(' ')}`);
        return { status: 0, output: '' };
      },
      log: () => {},
      write: () => {},
    });
    expect(parallelResult.status).toBe(0);
    expect(parallelResult.runs.map(run => run.project)).toEqual(['app', 'scripts']);
    expect(parallelEvents).toEqual([
      'start -b tsconfig.app.json',
      'end -b tsconfig.app.json',
      'start --noEmit -p tsconfig.scripts.json',
      'end --noEmit -p tsconfig.scripts.json',
    ]);

    const serialCalls: string[] = [];
    const serialResult = runTypecheck({
      root,
      projects: ['scripts'],
      env: {},
      exists: coldExists,
      run: (_binary, args) => { serialCalls.push(args.join(' ')); return 0; },
      log: () => {},
    });
    expect(serialResult.status).toBe(0);
    expect(serialCalls).toEqual(['-b tsconfig.app.json', '--noEmit -p tsconfig.scripts.json']);
  });

  it('refreshes the app declarations before scripts even when they already exist, so a stale cache cannot hide a break', () => {
    const calls: string[] = [];
    const result = runTypecheck({ root, projects: ['scripts'], env: {}, exists: () => true,
      run: (_binary, args) => { calls.push(args.join(' ')); return 0; }, log: () => {} });
    expect(result.status).toBe(0);
    expect(calls).toEqual(['-b tsconfig.app.json', '--noEmit -p tsconfig.scripts.json']);
  });

  it('every project that runs beside another writes its own tsbuildinfo', () => {
    const configOf = (project: string) => PROJECTS[project][PROJECTS[project].length - 1];
    const buildInfo = (config: string) => {
      const text = readFileSync(resolve(__dirname, '../..', config), 'utf8');
      const json = JSON.parse(text.replace(/^\s*\/\/.*$/gm, '')) as { compilerOptions?: { tsBuildInfoFile?: string } };
      return json.compilerOptions?.tsBuildInfoFile;
    };
    const files = ['app', 'tests.automation', 'tests.app', 'scripts'].map(project => buildInfo(configOf(project)));
    expect(files.every(Boolean)).toBe(true);
    expect(new Set(files).size).toBe(files.length);
    expect(Object.keys(DEPENDS).sort()).toEqual(['scripts', 'tests.app', 'tests.automation']);
  });

  it('side by side is the default; GIMPSHOP_TYPECHECK_SERIAL=1 picks the old one-at-a-time runner', () => {
    expect(SERIAL_ENV).toBe('GIMPSHOP_TYPECHECK_SERIAL');
    expect(runMode({})).toBe('parallel');
    expect(runMode({ [SERIAL_ENV]: '0' })).toBe('parallel');
    expect(runMode({ [SERIAL_ENV]: ' 1 ' })).toBe('serial');
  });
});
