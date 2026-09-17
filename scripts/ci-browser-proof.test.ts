// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import {
  BROWSER_STEPS, PROOF_MAX_AGE_MS, browserProofSummary, decideBrowserProof,
  isProsePath, parseTreeDelta,
  type ProofContext, type ProofDependencies, type WorkflowJob, type WorkflowRun,
} from './ci-browser-proof';

const now = Date.parse('2026-09-10T16:00:00Z');
const head = 'c'.repeat(40);
const base = 'a'.repeat(40);
const context: ProofContext = {
  eventName: 'push', ref: 'refs/heads/main', sha: head,
  repository: 'owner/editor', payloadRepository: 'owner/editor', runId: 100,
  serverUrl: 'https://github.com',
};
const raw = (path = 'PLAN.md', status = 'M', beforeMode = '100644', afterMode = '100644') =>
  `:${beforeMode} ${afterMode} ${status === 'A' ? '0'.repeat(40) : '1'.repeat(40)} `
  + `${status === 'D' ? '0'.repeat(40) : '2'.repeat(40)} ${status}\0${path}\0`;
const run = (overrides: Partial<WorkflowRun> = {}): WorkflowRun => ({
  id: 90, run_attempt: 2, status: 'completed', conclusion: 'success',
  event: 'push', head_branch: 'main', head_sha: base,
  head_repository: { full_name: context.repository }, ...overrides,
});
const job = (overrides: Partial<WorkflowJob> = {}): WorkflowJob => ({
  name: 'build-and-test', run_id: 90, head_sha: base, status: 'completed', conclusion: 'success',
  steps: BROWSER_STEPS.map(name => ({
    name, status: 'completed', conclusion: 'success',
    completed_at: new Date(now - 3_600_000).toISOString(),
  })), ...overrides,
});
const deps = (overrides: Partial<ProofDependencies> = {}): ProofDependencies => ({
  now: () => now, head: () => head, isAncestor: () => true,
  diff: () => raw(), listRuns: async () => [run()], listJobs: async () => [job()],
  ...overrides,
});

describe('complete raw tree delta', () => {
  it.each(['PLAN.md', 'README.md', 'CHANGELOG.md', '.codex/ci2-spec.md', 'docs/plan/14-archive.md'])(
    'allows only the selected regular Markdown path %s', path => {
      expect(isProsePath(path)).toBe(true);
      expect(parseTreeDelta(raw(path)).proseOnly).toBe(true);
      expect(parseTreeDelta(raw(path, 'A', '000000')).proseOnly).toBe(true);
      expect(parseTreeDelta(raw(path, 'D', '100644', '000000')).proseOnly).toBe(true);
    });

  it.each([
    'src/App.tsx', 'scripts/chunk-policy.ts', '.github/workflows/ci.yml', 'package.json',
    'package-lock.json', '.npmrc', 'playwright.config.ts', 'playwright.agent.servers.mjs',
    'tests/runner/config.ts', 'src/test/setup.ts', 'public/_headers', 'supabase/migration.sql',
    'docs/generated/tools.json', 'docs/README.md', 'AGENTS.md', '.codex/nested/spec.md',
    'docs/plan/nested/spec.md', '.codex/spec.MD', '.codex/a\nb.md', '.codex/a\rb.md',
    '.codex/a\\b.md', '.codex/a\ufffdb.md', 'new-build-input.toml',
  ])('runs for non-exempt or unsafe path %s', path => {
    expect(parseTreeDelta(raw(path)).proseOnly).toBe(false);
  });

  it.each([
    raw('PLAN.md', 'M', '100644', '100755'), raw('PLAN.md', 'M', '120000', '120000'),
    raw('PLAN.md', 'M', '160000', '160000'), raw('PLAN.md', 'A', '000000', '120000'),
    raw('PLAN.md', 'D', '120000', '000000'), raw().replace(' M\0', ' T\0'),
    raw().replace(' M\0', ' R100\0'), raw().slice(0, -1), 'nonsense\0PLAN.md\0',
    raw() + 'extra\0', raw() + raw(), raw().replace(/1{40}/, '0'.repeat(40)),
  ])('refuses modes, type changes, malformed/truncated/ambiguous diffs %#', diff => {
    expect(parseTreeDelta(diff).proseOnly).toBe(false);
  });

  it('accounts for both endpoints of a rename represented as delete/add', () => {
    const removed = raw('.codex/old.md', 'D', '100644', '000000');
    expect(parseTreeDelta(removed + raw('.codex/new.md', 'A', '000000')).proseOnly).toBe(true);
    expect(parseTreeDelta(removed + raw('src/code.ts', 'A', '000000')).proseOnly).toBe(false);
  });

  it('accepts an identical tree only as a delta (it still needs explicit proof)', () => {
    expect(parseTreeDelta('')).toEqual({ valid: true, proseOnly: true, paths: [] });
  });
});

describe('recent explicit full-browser proof', () => {
  it('binds reuse to the exact attempt, complete delta, both times and oldest age', async () => {
    const listJobs = vi.fn(async () => [job()]);
    const diff = vi.fn(() => raw());
    const decision = await decideBrowserProof(context, deps({ listJobs, diff }));
    expect(decision.decision).toBe('reuse');
    expect(decision.proof).toMatchObject({ sha: base, runId: 90, attempt: 2, ageMs: 3_600_000, paths: ['PLAN.md'] });
    expect(decision.proof?.steps).toHaveLength(2);
    expect(listJobs).toHaveBeenCalledExactlyOnceWith(90, 2);
    expect(diff).toHaveBeenCalledExactlyOnceWith(base, head);
  });

  it.each(['pull_request', 'workflow_dispatch', 'merge_group', 'schedule'])(
    'requires full execution on %s without consulting proof', async eventName => {
      const listRuns = vi.fn();
      expect((await decideBrowserProof({ ...context, eventName }, deps({ listRuns }))).decision).toBe('run');
      expect(listRuns).not.toHaveBeenCalled();
    });

  it.each([
    { ref: 'refs/heads/other' }, { payloadRepository: 'fork/editor' },
    { sha: 'bad' }, { runId: 0 }, { serverUrl: 'http://github.com' },
  ])('rejects ineligible candidate context %#', async patch => {
    expect((await decideBrowserProof({ ...context, ...patch }, deps())).decision).toBe('run');
  });

  it('requires a matching checkout before and after lookup', async () => {
    for (const readHead of [() => base, vi.fn().mockReturnValueOnce(head).mockReturnValue(base)]) {
      expect((await decideBrowserProof(context, deps({ head: readHead }))).decision).toBe('run');
    }
  });

  it.each([
    { status: 'in_progress' }, { conclusion: 'cancelled' }, { conclusion: 'failure' },
    { id: 100 }, { event: 'workflow_dispatch' }, { head_branch: 'other' },
    { head_repository: null }, { head_repository: { full_name: 'fork/editor' } },
    { head_sha: 'bad' }, { run_attempt: 0 }, { run_attempt: 1.5 },
  ])('does not use ineligible or malformed run metadata %#', async patch => {
    expect((await decideBrowserProof(context, deps({ listRuns: async () => [run(patch)] }))).decision).toBe('run');
  });

  it.each(['cancelled', 'failure'])('does not carry %s code into a subsequent prose candidate', async conclusion => {
    const unproven = run({ id: 91, head_sha: 'b'.repeat(40), conclusion });
    const decision = await decideBrowserProof(context, deps({
      listRuns: async () => [unproven, run()], diff: () => raw('src/App.tsx') + raw(),
    }));
    expect(decision.decision).toBe('run');
    expect(decision.examined.at(-1)?.verdict).toBe('non-prose-tree-delta');
  });

  it('skipped descendants cannot renew the older explicit pass', async () => {
    const skipped = job({ run_id: 91, head_sha: 'b'.repeat(40) });
    skipped.steps?.forEach(step => { step.conclusion = 'skipped'; });
    const decision = await decideBrowserProof(context, deps({
      listRuns: async () => [run({ id: 91, head_sha: skipped.head_sha }), run()],
      listJobs: async id => id === 91 ? [skipped] : [job()],
    }));
    expect(decision.proof?.runId).toBe(90);
    expect(decision.proof?.ageMs).toBe(3_600_000);
  });

  it.each(['skipped', 'failure', 'cancelled', null])('rejects a browser step with conclusion %s', async conclusion => {
    const proofJob = job();
    proofJob.steps![1].conclusion = conclusion;
    expect((await decideBrowserProof(context, deps({ listJobs: async () => [proofJob] }))).decision).toBe('run');
  });

  it.each([
    { status: 'in_progress' }, { conclusion: 'failure' }, { head_sha: head }, { run_id: 91 },
    { steps: undefined }, { steps: [] }, { name: 'other' },
  ])('rejects invalid job identity/state or missing steps %#', async patch => {
    expect((await decideBrowserProof(context, deps({ listJobs: async () => [job(patch)] }))).decision).toBe('run');
  });

  it.each([null, 'invalid', '2026-09-10', '2026-09-10T15:00:00', '2026-09-10 15:00:00Z',
    '2026-02-30T15:00:00Z', '2026-02-30T15:00:00-07:00', '2026-09-10T15:00:00+24:00',
    '2026-09-10T15:00:00+00:60', new Date(now + 1).toISOString(), new Date(now - PROOF_MAX_AGE_MS - 1).toISOString()])(
    'rejects stale, future or missing completion time %s', async completed_at => {
      const proofJob = job();
      proofJob.steps![0].completed_at = completed_at;
      expect((await decideBrowserProof(context, deps({ listJobs: async () => [proofJob] }))).decision).toBe('run');
    });

  it('accepts the numeric-offset timestamp shape documented by the Actions jobs API', async () => {
    const proofJob = job();
    proofJob.steps!.forEach(step => { step.completed_at = '2020-01-20T09:42:41.000-08:00'; });
    const decision = await decideBrowserProof(context, deps({
      listJobs: async () => [proofJob], now: () => Date.parse('2020-01-20T18:42:41Z'),
    }));
    expect(decision.decision).toBe('reuse');
    expect(decision.proof?.steps[0]).toMatchObject({ completedAt: '2020-01-20T17:42:41.000Z', ageMs: 3_600_000 });
  });

  it('accepts the exact 24-hour boundary and checks time after async lookup', async () => {
    const proofJob = job();
    proofJob.steps![0].completed_at = new Date(now - PROOF_MAX_AGE_MS).toISOString();
    expect((await decideBrowserProof(context, deps({ listJobs: async () => [proofJob] }))).decision).toBe('reuse');
    expect((await decideBrowserProof(context, deps({
      listJobs: async () => [proofJob], now: vi.fn().mockReturnValueOnce(now).mockReturnValue(now + 1),
    }))).decision).toBe('run');
  });

  it('limits lookup to twenty runs and does not paginate into a twenty-first proof', async () => {
    const stale = Array.from({ length: 20 }, (_, index) => run({ id: index + 1, conclusion: 'failure' }));
    const listJobs = vi.fn(async () => [job()]);
    const decision = await decideBrowserProof(context, deps({ listRuns: async () => [...stale, run()], listJobs }));
    expect(decision.decision).toBe('run');
    expect(decision.examined).toHaveLength(20);
    expect(listJobs).not.toHaveBeenCalled();
  });

  it.each(['listRuns', 'listJobs', 'diff', 'isAncestor', 'head'] as const)(
    'falls back to full execution when %s throws', async key => {
      const broken = () => { throw new Error('Unavailable'); };
      const decision = await decideBrowserProof(context, deps({ [key]: broken }));
      expect(decision.decision).toBe('run');
      expect(decision.reason).toBe('proof-unavailable-or-ambiguous');
    });

  it('rejects absent history, no runs, non-ancestors and duplicate jobs/steps', async () => {
    const duplicateSteps = job();
    duplicateSteps.steps!.push(duplicateSteps.steps![0]);
    for (const patch of [
      { listRuns: async () => [] }, { isAncestor: () => false }, { diff: () => 'bad' },
      { listRuns: async () => [run(), run()] },
      { listJobs: async () => [job(), job()] }, { listJobs: async () => [duplicateSteps] },
    ]) expect((await decideBrowserProof(context, deps(patch))).decision).toBe('run');
  });

  it('emits machine-readable evidence without calling reused steps fresh passes', async () => {
    const decision = await decideBrowserProof(context, deps());
    const summary = browserProofSummary(decision);
    expect(summary).toContain('both browser suites skipped; no fresh browser pass');
    expect(JSON.parse(summary.split('```json\n')[1].split('\n```')[0])).toEqual(decision);
    expect(browserProofSummary({ ...decision, decision: 'run', proof: undefined })).toContain('RUN REQUIRED');
  });

  it('bounds summary paths while classifying the complete delta and retaining its digest', async () => {
    const paths = Array.from({ length: 100 }, (_, index) => `.codex/${index}-${'x'.repeat(200)}.md`);
    const decision = await decideBrowserProof(context, deps({ diff: () => paths.map(path => raw(path)).join('') }));
    expect(decision.decision).toBe('reuse');
    expect(decision.proof).toMatchObject({ pathCount: 100, pathsTruncated: true,
      pathsSha256: createHash('sha256').update(JSON.stringify(paths)).digest('hex') });
    expect(Buffer.byteLength(browserProofSummary(decision))).toBeLessThan(32_000);
    const changed = await decideBrowserProof(context, deps({
      diff: () => paths.map(path => raw(path)).join('') + raw('src/outside-summary.ts'),
    }));
    expect(changed.decision).toBe('run');
    expect(changed.examined[0].pathCount).toBe(101);
  });
});

interface WorkflowStepConfig {
  name?: string;
  id?: string;
  uses?: string;
  if?: string;
  run?: string;
  with?: { script?: string; 'fetch-depth'?: number };
}
const requireNode = createRequire(import.meta.url);
interface WorkflowJobConfig {
  name?: string;
  needs?: string[];
  if?: string;
  steps: WorkflowStepConfig[];
}
const yaml = requireNode('js-yaml') as { load: (source: string) => {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  concurrency: { group: string };
  jobs: Record<string, WorkflowJobConfig>;
} };
const workflow = yaml.load(readFileSync('.github/workflows/ci.yml', 'utf8'));
// CI10: the digest-pinned loader runs once in the `setup` job, and the
// `verdict` job — display name `build-and-test`, the one this helper and branch
// protection look for — carries the two BROWSER_STEPS by name. CI11: no job in
// ci.yml runs a browser suite any more (both matrices live in nightly.yml), so
// those two steps are skipped on every run — a skipped step is never
// `completed`/`success`, which is what keeps a per-push run from ever reading
// as browser proof to this helper.
const setupSteps = workflow.jobs.setup.steps;
const verdict = workflow.jobs.verdict;
const loader = setupSteps.find(step => step.id === 'browser-proof')!.with!.script!;
const source = readFileSync('scripts/ci-browser-proof.ts', 'utf8');

async function exerciseLoader(eventName: string, suppliedSource: string, workflowSha = head, breakSummary = false) {
  const outputs: Record<string, string> = {};
  const summary = { addRaw: vi.fn().mockReturnThis(), write: vi.fn(async () => undefined) };
  const core = { setOutput: (key: string, value: string) => { outputs[key] = value; },
    summary, info: vi.fn(), warning: vi.fn() };
  const gitRead = vi.fn(() => Buffer.from(suppliedSource));
  const requireBuiltin = vi.fn((id: string): unknown => {
    if (id === 'node:child_process') return { execFileSync: gitRead };
    if (id === 'node:module' && breakSummary) return { stripTypeScriptTypes: () => `
      export const decideBrowserProof = async () => ({ decision: 'reuse', proof: {} });
      export const gitProofDependencies = () => ({});
      export const browserProofSummary = () => { throw new Error('summary fault'); };
    ` };
    return requireNode(id);
  });
  const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (
    ...args: string[]
  ) => (...args: unknown[]) => Promise<void>;
  vi.stubEnv('BROWSER_WORKFLOW_SHA', workflowSha);
  try {
    await new AsyncFunction('core', 'context', 'require', 'github', loader)(core,
      { eventName, ref: context.ref, sha: head, repo: { owner: 'owner', repo: 'editor' },
        payload: { repository: { full_name: context.repository } }, runId: context.runId,
        serverUrl: context.serverUrl }, requireBuiltin, {});
  } finally {
    vi.unstubAllEnvs();
  }
  return { outputs, gitRead, requireBuiltin, summary };
}

describe('workflow integration and authenticated loader', () => {
  it('pins the exact helper and permits only Node builtin imports', () => {
    expect(loader).toContain(`const expectedSha256 = '${createHash('sha256').update(source).digest('hex')}';`);
    const ts = requireNode('typescript') as typeof import('typescript');
    const file = ts.createSourceFile('ci-browser-proof.ts', source, ts.ScriptTarget.Latest, true);
    const imports: string[] = [];
    const visit = (node: import('typescript').Node) => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
        expect(ts.isStringLiteral(node.moduleSpecifier)).toBe(true);
        if (ts.isStringLiteral(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text);
      }
      expect(ts.isImportEqualsDeclaration(node)).toBe(false);
      if (ts.isCallExpression(node)) {
        expect(node.expression.kind).not.toBe(ts.SyntaxKind.ImportKeyword);
        expect(ts.isIdentifier(node.expression) && node.expression.text === 'require').toBe(false);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    expect(imports.sort()).toEqual(['node:child_process', 'node:crypto']);
  });

  it('parses workflows and preserves event, browser provisioning and deployment gates', () => {
    expect(workflow.on).toHaveProperty('workflow_dispatch');
    expect(workflow.permissions).toEqual({ contents: 'read', actions: 'read' });
    expect(workflow.concurrency.group).toBe('ci-${{ github.event_name }}-${{ github.ref }}');
    expect(setupSteps[0].with?.['fetch-depth']).toBe(0);
    // No per-push job runs a browser suite (CI11), and the verdict job carries the two step
    // names the helper's BROWSER_STEPS look for, skipped on every run.
    for (const job of Object.values(workflow.jobs)) {
      for (const step of job.steps) expect(step.run ?? '').not.toMatch(/npm run test:e2e/);
    }
    expect(workflow.jobs).not.toHaveProperty('browser');
    expect(workflow.jobs).not.toHaveProperty('agent-run');
    expect(verdict.name).toBe('build-and-test');
    expect(verdict.if).toBe('always()');
    expect([...verdict.needs!].sort()).toEqual(
      Object.keys(workflow.jobs).filter(job => job !== 'verdict').sort(),
    );
    for (const name of BROWSER_STEPS) {
      const named = verdict.steps.filter(step => step.name === name);
      expect(named).toHaveLength(1);
      expect(named[0].if).toBe('${{ false }}');
    }
    // The two browser matrices live in the nightly workflow with the checks that left the
    // per-push workflow in CI10; nothing there is gated on the reuse decision.
    const nightly = yaml.load(readFileSync('.github/workflows/nightly.yml', 'utf8'));
    expect(nightly.on).toHaveProperty('schedule');
    expect(nightly.on).toHaveProperty('workflow_dispatch');
    expect(Object.keys(nightly.jobs).sort()).toEqual(['agent-run', 'artifacts', 'browser', 'ui-census', 'unit-coverage']);
    expect(nightly.jobs.browser.steps.some(step => step.run?.startsWith('npm run test:e2e -- '))).toBe(true);
    expect(nightly.jobs['agent-run'].steps.some(step => step.run?.startsWith('npm run test:e2e:agent-run -- '))).toBe(true);
    for (const job of Object.values(nightly.jobs)) expect(job.if ?? '').not.toContain('browser-run');
    // Browser provisioning is unconditional in every job that runs a browser, and precedes its run.
    for (const steps of [workflow.jobs.unit.steps, nightly.jobs.browser.steps, nightly.jobs['agent-run'].steps]) {
      const runIndex = steps.findIndex(step => step.run?.startsWith('npm run test'));
      expect(runIndex).toBeGreaterThan(-1);
      for (const name of ['Cache Playwright browsers', 'Install browser canary (cached)', 'Install browser canary']) {
        const step = steps.find(item => item.name === name)!;
        expect(step.if ?? '').not.toContain('browser');
        expect(steps.indexOf(step)).toBeLessThan(runIndex);
      }
    }
    expect(verdict.steps.find(step => step.name === 'Record actual browser step outcomes')?.if).toBe('always()');
    expect(yaml.load(readFileSync('.github/workflows/deploy.yml', 'utf8')).jobs).toHaveProperty('deploy');
    expect(yaml.load(readFileSync('.github/workflows/deploy-static.yml', 'utf8')).jobs).toHaveProperty('deploy');
  });

  it('loads the digest-authenticated helper through Node TypeScript stripping and a data URL', async () => {
    const stripped = stripTypeScriptTypes(source);
    const loaded = await import(`data:text/javascript;base64,${Buffer.from(stripped).toString('base64')}`) as typeof import('./ci-browser-proof');
    expect((await loaded.decideBrowserProof(context, deps())).decision).toBe('reuse');
  });

  it('rejects changed helper bytes before they can choose to skip', async () => {
    const result = await exerciseLoader('push', 'throw new Error("must never execute");');
    expect(result.outputs).toMatchObject({ run: 'true', decision: 'run', reason: 'proof-helper-unavailable-or-untrusted' });
    expect(result.gitRead).toHaveBeenCalledOnce();
    expect(result.gitRead).toHaveBeenCalledWith('git', ['show', `${head}:scripts/ci-browser-proof.ts`], expect.any(Object));
    expect(result.summary.write).toHaveBeenCalledOnce();
  });

  it('does not load candidate code for PRs, manual runs, or a mismatched workflow revision', async () => {
    for (const eventName of ['pull_request', 'workflow_dispatch']) {
      const result = await exerciseLoader(eventName, source);
      expect(result.outputs.run).toBe('true');
      expect(result.requireBuiltin).not.toHaveBeenCalled();
    }
    const mismatch = await exerciseLoader('push', source, base);
    expect(mismatch.outputs.run).toBe('true');
    expect(mismatch.gitRead).not.toHaveBeenCalled();
  });

  it('resets a reuse decision if its summary fails before publication', async () => {
    const result = await exerciseLoader('push', source, head, true);
    expect(result.outputs).toMatchObject({ run: 'true', decision: 'run', reason: 'proof-helper-unavailable-or-untrusted' });
  });
});
