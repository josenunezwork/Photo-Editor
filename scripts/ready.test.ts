import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { baselineManifest, fingerprintText, FINGERPRINTS_FILE, settleImplementationDigest } from './methodLocalDigest/methodLocalDigest';
import { changedText, checkReady, folderListingTests, longTests, mergeState, runnerPackages, savedLookDeclaration, staticCheck, type Finished } from './ready.mjs';
import { listsOnlyOwnTemporaryFolders } from './ready/ownTemporaryFolders.mjs';

const LINKS = 'scripts/gate/contractLinks.json';
const PIN = 'scripts/featureProjects/workingSet/editor-source.json';
const PIN_MAIN = '{"version":3,"extraPaths":[]}\n';
const PIN_LANE = '{"version":3,"extraPaths":["src/a.ts"]}\n';
const PIN_MOVED = '{"version":3,"extraPaths":["vite.config.ts"]}\n';
const COVERED = 'src/lib/marketplace/plainBackgroundCutout.ts';
const FIX = ' Fix: ';
const quiet = async (): Promise<Finished> => ({ status: 0, output: '' });

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function put(root: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
}
const git = (root: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
function commit(root: string, files: Record<string, string>) {
  put(root, files);
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'change');
}
const temporary = () => realpathSync(mkdtempSync(join(tmpdir(), 'ready-')));
let template = '';
afterAll(() => { if (template) rmSync(template, { recursive: true, force: true }); });
function repository() {
  if (!template) {
    template = temporary();
    git(template, 'init', '-q', '-b', 'main');
    commit(template, { [LINKS]: `${JSON.stringify({ links: [], nonScanners: [] }, null, 2)}\n`, [PIN]: PIN_MAIN, 'vite.config.ts': 'export default {};\n', 'src/a.ts': 'one\n' });
    git(template, 'switch', '-qc', 'cx/My_lane');
  }
  const root = temporary();
  roots.push(root);
  cpSync(template, root, { recursive: true });
  return root;
}
const ready = (root: string, fix = false, run: (command: string, args: string[]) => Promise<Finished> = quiet) => checkReady({ root, base: 'main', fix, run });

const OWN = "import { mkdtempSync, readdirSync } from 'node:fs';\nconst dir = mkdtempSync('x-');\nreaddirSync(dir);\n";
const NODE = "import fs, { cpSync, mkdtempSync, readdirSync, symlinkSync } from 'node:fs';\nimport { mkdtemp, readdir, realpath } from 'node:fs/promises';\nimport { join, resolve } from 'node:path';\n";
const WALKS = "import { readdirSync } from 'node:fs';\nreaddirSync('src');\n";

describe('merge state', () => {
  it('passes a clean branch, also one that main has moved past without a conflict', async () => {
    const root = repository();
    commit(root, { 'src/b.ts': 'lane\n', [PIN]: PIN_LANE });
    expect(await ready(root)).toEqual({ stops: [], fixed: [], notes: [] });
    git(root, 'switch', '-q', 'main');
    commit(root, { 'src/a.ts': 'main\n', [PIN]: PIN_MOVED });
    git(root, 'switch', '-q', 'cx/My_lane');
    const { stops, notes } = mergeState(root, 'main', false);
    expect(stops).toEqual([]);
    expect(notes).toEqual([expect.stringContaining('1 commit behind main')]);
  });

  it('names a coming conflict, then takes main\'s pins and leaves the rest to a person', async () => {
    const root = repository();
    commit(root, { 'src/a.ts': 'lane\n', [PIN]: PIN_LANE });
    git(root, 'switch', '-q', 'main');
    commit(root, { 'src/a.ts': 'main\n', [PIN]: PIN_MOVED });
    git(root, 'switch', '-q', 'cx/My_lane');
    expect(mergeState(root, 'main', false).stops).toEqual([expect.stringMatching(/^src\/a\.ts: will conflict with main\. Fix: git merge main/)]);

    expect(() => git(root, 'merge', '-q', 'main')).toThrow();
    expect(mergeState(root, 'main', false).stops).toHaveLength(2);
    const { stops, fixed } = await ready(root, true);
    expect(fixed).toEqual([expect.stringContaining(PIN)]);
    expect(readFileSync(join(root, PIN), 'utf8')).toBe(PIN_MOVED);
    expect(stops).toEqual([expect.stringMatching(/^src\/a\.ts: merge conflict/)]);

    git(root, 'add', '.');
    expect((await ready(root)).stops).toEqual([
      expect.stringContaining('A merge is open'), expect.stringMatching(/^src\/a\.ts: conflict markers/), expect.stringContaining('Not committed'),
    ]);
  });

  it('stops on work that is not committed', async () => {
    const root = repository();
    put(root, { 'src/new.ts': 'x\n' });
    expect((await ready(root)).stops).toEqual(['Not committed: src/new.ts. Fix: commit them']);
  });
});

describe('tests that list folders', () => {
  it('auto-skips tests that list only their own temporary folders and still stops on repo-walking tests', () => {
    const root = repository();
    put(root, { 'src/own.test.ts': OWN, 'src/walks.test.ts': WALKS });
    const { stops, fixed } = folderListingTests(root);
    expect(fixed).toEqual([]);
    expect(stops).toEqual([expect.stringMatching(/^src\/walks\.test\.ts: .*add it under "links"/)]);
  });

  it('stops on entries a move, a merge, an edit, or automatic temp-folder skipping left behind', () => {
    const row = (test: string) => ({ test, reason: 'Lists its own folder.' });
    const root = repository();
    put(root, {
      [LINKS]: JSON.stringify({ links: [{ ...row('src/dead.test.ts'), include: ['^gone/'] }], nonScanners: [row('src/moved.test.ts'), row('src/own.test.ts'), row('src/own.test.ts'), row('src/plain.test.ts')] }),
      'src/dead.test.ts': WALKS, 'src/own.test.ts': OWN, 'src/plain.test.ts': 'export {};\n',
    });
    expect(folderListingTests(root).stops.map(line => line.slice(LINKS.length + 2, line.indexOf(FIX)))).toEqual([
      'src/own.test.ts is listed twice.', 'src/moved.test.ts does not exist.', 'src/own.test.ts lists only its own temporary folders and needs no "nonScanners" entry.', 'src/own.test.ts lists only its own temporary folders and needs no "nonScanners" entry.', 'src/plain.test.ts no longer lists files.', 'the paths of src/dead.test.ts match no file.',
    ]);
  });

  it.each([
    ['a helper that returns an object', "async function world() { const root = await mkdtemp(join(tmpdir(), 'a-')); return { root, out: join(root, 'out') }; }\nit('x', async () => { const { out } = await world(); const w = await world(); await readdir(out); await readdir(join(w.out, 'b')); });", true],
    ['a folder made before each case', "let dir = '';\nbeforeEach(async () => { dir = await realpath(await mkdtemp('a-')); });\nit('x', () => readdir(`${dir}/out`));", true],
    ['a helper given such a folder', "const names = async (at: string) => (await readdir(at)).sort();\nit('x', async () => { const dir = await mkdtemp('a-'); await names(join(dir, 'b')); });", true],
    ['the same name for another folder in another scope', "it('x', async () => { const dir = await mkdtemp('a-'); await readdir(dir); });\nit('y', () => { const dir = 'src'; return dir; });", true],
    ['a helper once given the repository', "const names = (at: string) => readdir(at);\nit('x', async () => { await names(await mkdtemp('a-')); await names('src'); });", false],
    ['a helper handed on as a value', "const names = (at: string) => readdir(at);\nit('x', async () => { await names(await mkdtemp('a-')); ['src'].map(names); });", false],
    ['a way back out of the folder', "it('x', async () => { const dir = await mkdtemp('.tmp/a-'); await readdir(join(dir, '../../src')); });", false],
    ['one of two listings in the repository', "it('x', async () => { await readdir(await mkdtemp('a-')); await readdir('src'); });", false],
    ['a name that is given another folder later', "it('x', async () => { let dir = await mkdtemp('a-'); dir = 'src'; await readdir(dir); });", false],
    ['a property that is replaced', "it('x', async () => { const w = { out: await mkdtemp('a-') }; w.out = 'src'; await readdir(w.out); });", false],
    ['options that may replace the folder', "const world = async (more: object) => ({ out: await mkdtemp('a-'), ...more });\nit('x', async () => { await readdir((await world({ out: 'src' })).out); });", false],
    ['a loop over folders', "it('x', async () => { const dir = await mkdtemp('a-'); for (const dir of ['src']) await readdir(dir); });", false],
    ['git beside its own folder', "it('x', async () => { await readdir(await mkdtemp('a-')); execFileSync('git', ['ls-files']); });", false],
    ['a pattern', "it('x', async () => { await readdir(await mkdtemp('a-')); globSync('src/**'); });", false],
    ['the listing under another name', "import { readdir as list } from 'node:fs/promises';\nit('x', async () => { await readdir(await mkdtemp('a-')); await list('src'); });", false],
    ['a plain name taken from constants and arguments', "const NAME = 'out';\nconst names = (at: string, sub: string) => readdir(join(at, sub, `${NAME}-1`));\nit('x', async () => { await names(await mkdtemp('a-'), 'b'); });", true],
    ['copies and links inside its own folder', "it('x', async () => { const dir = await mkdtemp('a-'); cpSync(join(dir, 'a'), join(dir, 'b')); symlinkSync('a', join(dir, 'c')); await readdir(dir); });", true],
    ['a copy of repository files', "const root = mkdtempSync('a-'); cpSync(join('scripts', 'quality'), root, { recursive: true }); readdirSync(root);", false],
    ['a link to a repository folder', "const root = mkdtempSync('a-'); symlinkSync('../src', join(root, 'src')); readdirSync(join(root, 'src'));", false],
    ['a loop that reuses the name', "let folder = mkdtempSync('a-'); readdirSync(folder); for (folder of ['scripts/quality', 'scripts/gate']) readdirSync(folder);", false],
    ['a later part that may leave the folder', "const root = mkdtempSync('a-'); readdirSync(resolve(root, REPO));", false],
    ['a way out held by a constant', "const UP = '../..'; const root = mkdtempSync('a-'); readdirSync(join(root, UP));", false],
    ['a way out inside a template', "const up = '..'; const root = mkdtempSync('a-'); readdirSync(`${root}/${up}/src`);", false],
    ['a way out put together from pieces', "const dot = '.'; const root = mkdtempSync('a-'); readdirSync(`${root}/.${dot}/src`);", false],
    ['a name that is added to', "let root = mkdtempSync('a-'); root += '/../..'; readdirSync(root);", false],
    ['a name that is filled when empty', "let root = mkdtempSync('a-'); root ??= 'src'; readdirSync(root);", false],
    ['a property written by its text', "const o = { d: mkdtempSync('a-') }; o['d'] = 'src'; readdirSync(o.d);", false],
    ['a property written by a variable, through another name', "const o = { d: mkdtempSync('a-') }; const p = o; p[key] = 'src'; readdirSync(o.d);", false],
    ['an object that is assigned over', "const o = { d: mkdtempSync('a-') }; Object.assign(o, { d: 'src' }); readdirSync(o.d);", false],
    ['a listing called by its text', "readdirSync(mkdtempSync('a-')); fs['readdirSync']('src');", false],
    ['an imported helper that walks', "import { walkRepo } from './walk';\nreaddirSync(mkdtempSync('a-')); walkRepo();", false],
    ['a command that lists', "import { execFileSync } from 'node:child_process';\nreaddirSync(mkdtempSync('a-')); execFileSync('find', ['src']);", false],
    ['a test that names the repository\'s own folder', "readdirSync(mkdtempSync('a-')); check(process.cwd());", false],
    ['a join that is not a path', "const root = mkdtempSync('a-'); readdirSync(['src'].join(root));", false],
    ['a folder module that is replaced', "vi.mock('node:fs'); readdirSync(mkdtempSync('a-'));", false],
  ])('judges %s', (_name, source, own) => { expect(listsOnlyOwnTemporaryFolders(NODE + source)).toBe(own); });

  it('trusts only Node\'s own mkdtemp', () => {
    expect(listsOnlyOwnTemporaryFolders("import { readdirSync } from 'node:fs';\nimport { mkdtempSync } from './folders';\nreaddirSync(mkdtempSync('a-'));")).toBe(false);
  });
});

describe('saved-Look declaration', () => {
  it('writes the files of the real refusal and leaves the ruling to the agent, never into an existing declaration', async () => {
    const root = repository();
    put(root, { [COVERED]: 'v1' });
    put(root, { [FINGERPRINTS_FILE]: fingerprintText(await baselineManifest(root, [COVERED], '0'.repeat(64))) });
    const digest = /"digest": "(\w+)"/.exec(readFileSync(join(root, FINGERPRINTS_FILE), 'utf8'))![1]!;
    const source = readFileSync('src/lib/automation/generalImage/methodLocalCatalog.ts', 'utf8').replace(/(const LOCAL_METHOD_\w+_DIGEST: string = ')[0-9a-f]{64}/g, `$1${digest}`);
    put(root, { 'src/lib/automation/generalImage/methodLocalCatalog.ts': source, [COVERED]: 'v2' });
    const check = async (): Promise<Finished> => {
      try {
        const result = await settleImplementationDigest(root, [COVERED], { write: false });
        return result.status === 'refused' ? { status: 1, output: `method-local digest: REFUSED: ${result.reason}\n` } : { status: 0, output: '' };
      } catch (error) { return { status: 1, output: `${String(error)}\n    at somewhere\n` }; }
    };
    const file = join(root, 'scripts/methodLocalDigest/entries/declare/my_lane.json');

    expect(savedLookDeclaration(root, await check(), false).stops).toEqual([expect.stringContaining(COVERED)]);
    expect(existsSync(file)).toBe(false);
    expect(savedLookDeclaration(root, await check(), true).stops).toEqual([expect.stringContaining('not finished')]);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ lane: 'my_lane', files: [COVERED], kind: '', reason: '' });
    expect(savedLookDeclaration(root, await check(), true).stops).toEqual([expect.stringMatching(/my_lane\.json: "kind" must be/)]);

    writeFileSync(file, JSON.stringify({ lane: 'my_lane', files: ['src/other.ts'], kind: 'equivalent', reason: 'test' }));
    savedLookDeclaration(root, await check(), true);
    expect(JSON.parse(readFileSync(file, 'utf8')).files).toEqual(['src/other.ts']);
    expect(JSON.parse(readFileSync(file.replace('.json', '-2.json'), 'utf8')).kind).toBe('');
    writeFileSync(file, JSON.stringify({ lane: 'my_lane', files: [COVERED], kind: 'equivalent', reason: 'test' }));
    rmSync(file.replace('.json', '-2.json'));
    expect(savedLookDeclaration(root, await check(), true)).toEqual({ stops: [], fixed: [], notes: [] });
  });

  it('stops a changed document that names a declaration the landing deletes, not the placeholder', async () => {
    const root = repository();
    const folder = 'scripts/methodLocalDigest/entries/declare';
    put(root, { 'docs/adr/draft-x.md': `See \`${folder}/x.json\`.\n`, 'docs/ok.md': `Write \`${folder}/<lane>.json\`.\n` });
    expect((await changedText(root, ['docs/adr/draft-x.md', 'docs/ok.md'])).stops).toEqual([expect.stringMatching(/^docs\/adr\/draft-x\.md: names .*x\.json/)]);
  });
});

describe('what other commands report', () => {
  it('folds a failed check into one line per problem', () => {
    expect(staticCheck('comments:check', { status: 0, output: 'clean' }).stops).toEqual([]);
    expect(staticCheck('comments:check', { status: 1, output: 'check: 2 violation(s)\n\n  a.ts:1\n    rule 3\n    text\n\n  b.ts:2\n    rule 1\n' }).stops)
      .toEqual(['comments:check: a.ts:1 rule 3 text', 'comments:check: b.ts:2 rule 1']);
    expect(staticCheck('docs:check', { status: 1, output: '/x/check.ts:1\nthrow new Error(\n^\n\nError: Add a row for:\n  - ready.mjs\n    at run (x:1:1)\n\nNode.js v26\n' }).stops)
      .toEqual(['docs:check: Add a row for: - ready.mjs']);
    expect(staticCheck('edges:check', { status: 3, output: '' }).stops).toEqual([expect.stringContaining('npm run edges:check')]);
    expect(staticCheck('edges:check', { status: 1, output: Array.from({ length: 20 }, (_, at) => `FAIL ${at}`).join('\n') }).stops).toHaveLength(13);
  });

  it('stops when the test runner was not qualified with the package list', () => {
    const root = repository();
    const RUNNER = 'tests/runner/dependency-qualification.json';
    put(root, { 'package-lock.json': '{}\n', [RUNNER]: '{"packageLockSha256":"ca3d163bab055381827226140568f3bef7eaac187cebd76878e0b63e9e442356"}\n' });
    expect(runnerPackages(root).stops).toEqual([]);
    put(root, { 'package-lock.json': '{"packages":{}}\n' });
    expect(runnerPackages(root).stops).toEqual([expect.stringContaining(RUNNER)]);
  });

  it('lists the long tests with the command that runs them, and stops when the list fails', () => {
    const { stops, notes } = longTests('main', { status: 0, output: 'Heavy tests: 1\nscripts/a.heavy.test.ts\n' });
    expect(stops).toEqual([]);
    expect(notes[0]).toMatch(/scripts\/a\.heavy\.test\.ts\n.*npm run test:heavy -- --changed main$/);
    expect(longTests('main', { status: 0, output: 'No heavy test applies to this change.\n' }).notes).toEqual([]);
    expect(longTests('main', { status: 1, output: 'boom' }).stops).toHaveLength(1);
  });

  it('counts every failed check it starts, and runs no test', async () => {
    const root = repository();
    const started: string[] = [];
    const { stops } = await ready(root, false, async (_command, args) => { started.push(args.join(' ')); return { status: 1, output: 'bad' }; });
    expect(stops).toHaveLength(started.length);
    expect(started).toEqual(expect.arrayContaining(['run -s docs:check', 'run -s comments:check', 'run -s edges:check', 'scripts/test-heavy.mjs --list --changed main']));
  });

  it('stops on a pattern for git grep that a Mac reads as nothing, and not on the same escape in JavaScript', async () => {
    const root = repository();
    const search = (pattern: string) => `execFileSync('git', ['grep', '-l', '-E', ${pattern}, '--', 'src']).split('\\n').filter(line => /\u005cbmodels/.test(line));\n`;
    put(root, { 'src/blind.test.ts': search('String.raw`models[.]segment\u005cb`'), 'scripts/blind.mjs': search("'\u005c\u005cw+[.]segment'"), 'src/sees.test.ts': search("'models[.]segment([^[:alnum:]_]|$)'") });
    expect((await changedText(root, ['src/blind.test.ts', 'scripts/blind.mjs', 'src/sees.test.ts'])).stops)
      .toEqual([expect.stringMatching(/^src\/blind\.test\.ts: hands git grep/), expect.stringMatching(/^scripts\/blind\.mjs: hands git grep/)]);
  });

  it('hints at a file a test opens and never closes', async () => {
    const root = repository();
    const opens = "import { open } from 'node:fs/promises';\nconst file = await open('x');\n";
    put(root, { 'src/leaks.test.ts': opens, 'src/closes.test.ts': `${opens}await file.close();\n`, 'src/dialog.test.ts': 'dialog.open();\nopen();\n' });
    const { stops, notes } = await changedText(root, ['src/leaks.test.ts', 'src/closes.test.ts', 'src/dialog.test.ts']);
    expect(stops).toEqual([]);
    expect(notes).toEqual([expect.stringMatching(/^src\/leaks\.test\.ts: opens a file/)]);
  });

  it('stops on a spending ledger that is not closed where its name is known, though another of that name is', async () => {
    const root = repository();
    const open = 'const ledger = await openPaidOutlineLedger(path, 1, null);';
    put(root, {
      'src/leaks.test.ts': `const setup = async () => {\n  ${open}\n  return { go: () => ledger.reserve() };\n};\nit('x', async () => { ${open} await ledger.close(); });\n`,
      'src/closes.test.ts': [
        `it('a', async () => { ${open} try { await use(ledger); } finally { await ledger.close(); } });`,
        "it('b', async () => { const ledger = closing(await openCleanPlateLedger(path, 1)); await use(ledger); });",
        `const ledgers = []; afterEach(async () => { await ledgers.pop()?.close(); });\nconst tracked = async () => { ${open} ledgers.push(ledger); return ledger; };`,
        "it('c', async () => { await expect(openCleanPlateLedger(path, 2)).rejects.toThrow(); });",
      ].join('\n'),
    });
    expect((await changedText(root, ['src/leaks.test.ts', 'src/closes.test.ts'])).stops).toEqual([expect.stringMatching(/^src\/leaks\.test\.ts:2: opens the ledger ledger/)]);
  });
});
