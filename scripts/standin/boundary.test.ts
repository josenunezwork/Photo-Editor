import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { dirname, join, relative } from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { StandinPortBusyError, startStandinEngine, type StandinEngine } from './backend';
import { loadStandinScenario } from './scenario';

const ROOT = join(import.meta.dirname ?? __dirname, '..', '..');
const STANDIN = join(ROOT, 'scripts', 'standin');
const OWN_FILES = readdirSync(STANDIN).filter(name => name.endsWith('.ts') && !name.endsWith('.test.ts')).map(name => join(STANDIN, name));
/**
 * The engine's entry points: what `npm run standin:engine` loads and what a run starts in-process. The walk follows
 * their imports, so every stand-in file the engine can reach is held to the no-outbound rule below.
 */
const ENTRIES = [join(STANDIN, 'engine.ts'), join(STANDIN, 'backend.ts')];
/**
 * The scripted run's own files that the engine never loads: the run (it starts and polls the dev server on loopback),
 * the page helper and the page seed (they run in the dev page). They may make loopback requests, never another host.
 */
let engineGraph: ReturnType<typeof moduleGraph> | null = null;
const engineFiles = () => (engineGraph ??= moduleGraph(ENTRIES)).files;
const HARNESS_FILES = () => OWN_FILES.filter(file => !engineFiles().has(file));

/** Modules that read credentials, launch the keyed engine, or call a model or image provider: never loaded. */
const FORBIDDEN_FILES: readonly RegExp[] = [
  /^scripts\/general-image-worker\.ts$/,
  /^scripts\/engine-launch\.mjs$/,
  /^scripts\/generalImageWorker\/launcher[A-Za-z]*\.ts$/,
  /^scripts\/generalImageWorker\/(?:agy|claude|codex)CliProvider\.ts$/,
  /^scripts\/generalImageWorker\/(?:gemini|openAI|openai)[A-Za-z]*Provider\.ts$/,
  /^scripts\/generalImageWorker\/codexAppServer[A-Za-z]*\.ts$/,
  /^scripts\/generalImageWorker\/[A-Za-z]*ImageService\.ts$/,
  /credential/i,
  /ai-keys/,
];
/**
 * The one file whose name matches `/credential/i` and which holds none: it rejects logo PNGs that contain a token,
 * and the engine reaches it through the shared method code. A full path, compared exactly, never a pattern.
 * `allowedFileProblems` holds the file to what earned the exception.
 */
const ALLOWED_FILE = 'src/lib/automation/generalImage/methodCredentialSafePng.ts';
const ALLOWED_FILE_IMPORTS = ['./methodRecipeTypes', '@/lib/automation/core/planningGoalSafety', '@/lib/image/plainPng'];
const ALLOWED_FILE_MAX_LINES = 40;
const forbiddenFiles = (files: readonly string[]) =>
  files.filter(file => file !== ALLOWED_FILE && FORBIDDEN_FILES.some(pattern => pattern.test(file)));
/**
 * CLI process and protocol helpers the shipped service itself loads (for constants and request shapes) without
 * calling them unless it is given a model or authoring transport, which the stand-in never passes. Allowed only when
 * the service's own graph already holds them, so the stand-in adds none.
 */
const SERVICE_CARRIED: readonly RegExp[] = [
  /^scripts\/generalImageWorker\/(?:agy|claude|codex)Cli[A-Za-z]*\.ts$/,
  /^scripts\/generalImageWorker\/[A-Za-z]*Provider\.ts$/,
];
const FORBIDDEN_PACKAGES: readonly RegExp[] = [/^openai(?:\/|$)/, /^@google\/(?:genai|generative-ai)/, /^@anthropic-ai\//];

/** Source text that stands in for files on disk (absolute path to text), so a test can walk a graph that breaks the rule. */
type Overlay = ReadonlyMap<string, string>;
const NO_OVERLAY: Overlay = new Map();
const sourceOf = (file: string, overlay: Overlay) => overlay.get(file) ?? readFileSync(file, 'utf8');

function resolveImport(from: string, specifier: string, overlay: Overlay): string | null {
  const bare = specifier.split('?')[0]!;
  const base = bare.startsWith('@/') ? join(ROOT, 'src', bare.slice(2))
    : bare.startsWith('/src/') ? join(ROOT, bare.slice(1))
    : bare.startsWith('.') ? join(dirname(from), bare) : null;
  if (base === null) return null;
  const candidates = [base, base.replace(/\.js$/, '.ts'), `${base}.ts`, `${base}.tsx`, `${base}.mjs`, join(base, 'index.ts'), join(base, 'index.tsx')];
  return candidates.find(candidate => /\.(?:ts|tsx|mjs|js|json)$/.test(candidate) && (overlay.has(candidate) || existsSync(candidate))) ?? null;
}

/** Specifiers of the files on disk, parsed once: the walks below share almost every module. Overlay text is never stored. */
const parsedOnDisk = new Map<string, string[]>();

/** The specifiers a module loads at run time: value imports, re-exports, `import()` and `require()`; `import type` is erased. */
function runtimeSpecifiers(file: string, overlay: Overlay): string[] {
  if (overlay.has(file)) return parseSpecifiers(file, overlay.get(file)!);
  let specifiers = parsedOnDisk.get(file);
  if (!specifiers) parsedOnDisk.set(file, specifiers = parseSpecifiers(file, readFileSync(file, 'utf8')));
  return specifiers;
}

function parseSpecifiers(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly && ts.isStringLiteral(node.moduleSpecifier)) found.push(node.moduleSpecifier.text);
    else if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) found.push(node.moduleSpecifier.text);
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
      && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) found.push(node.arguments[0].text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/**
 * Every module the stand-in can load at run time, and every package it names. An import whose bindings are all
 * `type` is still followed, so the walk can only over-count.
 */
function moduleGraph(entries: readonly string[], overlay: Overlay = NO_OVERLAY): { files: Set<string>; packages: Set<string>; unresolved: string[] } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const unresolved: string[] = [];
  const queue = [...entries];
  while (queue.length) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    if (!/\.(?:ts|tsx|mjs|js)$/.test(file)) continue;
    for (const specifier of runtimeSpecifiers(file, overlay)) {
      const target = resolveImport(file, specifier, overlay);
      if (target) queue.push(target);
      else if (specifier.startsWith('.') || specifier.startsWith('@/') || specifier.startsWith('/src/')) unresolved.push(`${relative(ROOT, file)} -> ${specifier}`);
      else packages.add(specifier);
    }
  }
  return { files, packages, unresolved };
}

/** Why the allowed file no longer deserves its exception; empty while it is the small check it was allowed as. */
function allowedFileProblems(overlay: Overlay = NO_OVERLAY): string[] {
  const file = join(ROOT, ALLOWED_FILE);
  const text = sourceOf(file, overlay);
  const graph = moduleGraph([file], overlay);
  const reached = [...graph.files].map(path => relative(ROOT, path));
  return [
    ...runtimeSpecifiers(file, overlay).filter(name => !ALLOWED_FILE_IMPORTS.includes(name)).map(name => `new import ${name}`),
    ...[...forbiddenFiles(reached), ...reached.filter(path => SERVICE_CARRIED.some(pattern => pattern.test(path)))].map(path => `reaches ${path}`),
    ...[...graph.packages].filter(name => FORBIDDEN_PACKAGES.some(pattern => pattern.test(name))).map(name => `reaches ${name}`),
    ...graph.unresolved.map(edge => `unresolved ${edge}`),
    ...(text.trimEnd().split('\n').length > ALLOWED_FILE_MAX_LINES ? [`longer than ${ALLOWED_FILE_MAX_LINES} lines`] : []),
    ...(/\bfetch\b|\bprocess\b|\bimport\s*\(|\brequire\b|XMLHttpRequest|WebSocket|localStorage|indexedDB/.test(text) ? ['names a request, environment, storage or dynamic-import API'] : []),
  ];
}

describe('the stand-in engine boundary', () => {
  it('imports no launcher, credential or provider module, directly or through the service', () => {
    const graph = moduleGraph(ENTRIES);
    const files = [...graph.files].map(file => relative(ROOT, file));
    // The walk reached the real service; a walk that stopped early would pass vacuously.
    expect(files).toContain('scripts/generalImageWorker/service.ts');
    expect(files.length).toBeGreaterThan(200);
    expect(graph.unresolved).toEqual([]);
    expect(forbiddenFiles(files)).toEqual([]);
    expect([...graph.packages].filter(name => FORBIDDEN_PACKAGES.some(pattern => pattern.test(name)))).toEqual([]);
    const carriedByService = new Set([...moduleGraph([join(ROOT, 'scripts', 'generalImageWorker', 'service.ts')]).files].map(file => relative(ROOT, file)));
    expect(files.filter(file => SERVICE_CARRIED.some(pattern => pattern.test(file)) && !carriedByService.has(file))).toEqual([]);
  });

  it('would catch the real launcher (the walk is not blind to it)', () => {
    const relativeFiles = [...moduleGraph([join(ROOT, 'scripts', 'general-image-worker.ts')]).files].map(file => relative(ROOT, file));
    expect(forbiddenFiles(relativeFiles).length).toBeGreaterThan(3);
  });

  it('allows one credential-named file, which stays small and imports nothing forbidden', () => {
    // An exception the engine no longer needs is removed, not kept.
    expect([...engineFiles()].map(file => relative(ROOT, file))).toContain(ALLOWED_FILE);
    expect(allowedFileProblems()).toEqual([]);
  });

  it('still catches any other credential-named file the engine reaches', () => {
    const service = join(ROOT, 'scripts', 'generalImageWorker', 'service.ts');
    for (const name of ['src/lib/automation/generalImage/fooCredentialStore', 'src/lib/automation/generalImage/methodCredentialSafePng2',
      'scripts/generalImageWorker/methodCredentialSafePng']) {
      const overlay = new Map([
        [service, `${readFileSync(service, 'utf8')}\nimport '${relative(dirname(service), join(ROOT, name)).replace(/^(?!\.)/, './')}';\n`],
        [join(ROOT, `${name}.ts`), 'export const stored = 1;\n'],
      ]);
      expect(forbiddenFiles([...moduleGraph(ENTRIES, overlay).files].map(file => relative(ROOT, file)))).toEqual([`${name}.ts`]);
    }
  });

  it('catches the allowed file if it starts importing something forbidden or grows', () => {
    const file = join(ROOT, ALLOWED_FILE);
    const withText = (added: string) => new Map([[file, `${readFileSync(file, 'utf8')}\n${added}\n`]]);
    const launcher = withText("import '../../../../scripts/generalImageWorker/launcherCredentials';");
    expect(allowedFileProblems(launcher)).toContain('reaches scripts/generalImageWorker/launcherCredentials.ts');
    // The engine's own walk goes through the allowed file, so the main rule catches it too.
    expect(forbiddenFiles([...moduleGraph(ENTRIES, launcher).files].map(path => relative(ROOT, path)))).toContain('scripts/generalImageWorker/launcherCredentials.ts');
    expect(allowedFileProblems(withText("import 'openai';"))).toEqual(['new import openai', 'reaches openai']);
    expect(allowedFileProblems(withText("import { readFileSync } from 'node:fs';"))).toEqual(['new import node:fs']);
    expect(allowedFileProblems(withText('// more\n'.repeat(ALLOWED_FILE_MAX_LINES)))).toEqual([`longer than ${ALLOWED_FILE_MAX_LINES} lines`]);
  });

  it('names no outbound request API in its own files', () => {
    const reached = OWN_FILES.filter(file => engineFiles().has(file));
    // Every engine file is walked; a list that lost one would pass vacuously.
    expect(reached.map(file => relative(STANDIN, file)).sort()).toEqual(expect.arrayContaining(['backend.ts', 'engine.ts', 'identify.ts', 'journal.ts', 'pictures.ts', 'scenario.ts']));
    for (const file of reached) {
      const text = readFileSync(file, 'utf8');
      expect(text, relative(ROOT, file)).not.toMatch(/\bfetch\s*\(|node:https|from 'node:http'|XMLHttpRequest|WebSocket|process\.env/);
    }
  });

  it('lets the scripted run\'s other files name loopback addresses only', () => {
    const harness = HARNESS_FILES().map(file => relative(STANDIN, file));
    expect(harness).toEqual(expect.arrayContaining(['flow.ts', 'pageRun.ts', 'run.ts']));
    expect(harness).not.toContain('backend.ts');
    for (const file of HARNESS_FILES()) {
      const text = readFileSync(file, 'utf8');
      expect(text, relative(ROOT, file)).not.toMatch(/node:https|XMLHttpRequest|WebSocket|wss?:\/\/|https:\/\/|http:\/\/(?!127\.0\.0\.1[:/])/);
      expect(text, relative(ROOT, file)).not.toMatch(/host:\s*'(?!127\.0\.0\.1')/);
    }
  });
});

function planTurn(taskId: string) {
  const size = { width: 32, height: 32 };
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, role: 'planner', goal: 'Make it warmer.',
    assignmentId: `asg-${taskId}`, assignmentAllowanceMicros: 0, assignmentModelAllowanceMicros: 400_000, assignmentTotalAllowanceMicros: 400_000,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: 'Make it warmer.', status: 'open' }], remainingInspections: 0, remainingExperiments: 8,
    assets: [{ id: 'source', role: 'source', name: 'Picture', ...size }],
    layerProgram: { mode: 'plan', refusedRungs: [], scene: {
      native: size, working: size, backdrop: 'plain', subject: { x: 8, y: 8, width: 16, height: 16 }, tilt: null, corners: [],
      logoReference: false, upscale: false, generativeEditAvailable: true,
      parts: [{ pick: 1, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true }],
    } },
    previews: [renderGeneralImagePreviewFromBytes(size.width, size.height, new Uint8Array(size.width * size.height * 4).fill(200), 'source', 'source', GENERAL_IMAGE_OPERATION_PREVIEW_EDGE)],
  };
}

describe('the stand-in engine at run time', () => {
  let engine: StandinEngine | null = null;
  afterEach(async () => {
    vi.unstubAllGlobals();
    await engine?.close();
    engine = null;
  });

  it('never calls fetch while it starts, answers status, plans and fails', async () => {
    const fetchSpy = vi.fn(() => { throw new Error('The stand-in must not make an outbound request.'); });
    vi.stubGlobal('fetch', fetchSpy);
    const origin = 'http://127.0.0.1:5199';
    for (let attempt = 0; engine === null; attempt += 1) {
      const port = await new Promise<number>(resolve => {
        const server = createServer();
        server.listen(0, '127.0.0.1', () => { const address = server.address(); server.close(() => resolve(typeof address === 'object' && address ? address.port : 0)); });
      });
      try {
        engine = await startStandinEngine({ scenario: loadStandinScenario('two-failures'), origin, port, journalPath: null });
      } catch (error) {
        if (!(error instanceof StandinPortBusyError) || attempt > 8) throw error;
      }
    }
    const running = engine;
    const call = (path: string, body?: unknown) => new Promise<number>((resolve, reject) => {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const req = httpRequest({ host: '127.0.0.1', port: running.port, path, method: text ? 'POST' : 'GET',
        headers: { origin, authorization: `Bearer ${running.service.token}`, ...(text ? { 'content-type': 'application/json' } : {}) } }, response => {
        response.resume().on('end', () => resolve(response.statusCode ?? 0));
      });
      req.on('error', reject);
      req.end(text);
    });
    expect(await call('/v1/status')).toBe(200);
    expect(await call('/v1/delivery-gate/status')).toBe(200);
    // Sends 1 and 2 plan, 3 and 4 fail (two-failures); a fifth is planned again. Each reaches the scripted backend.
    expect(await Promise.all(['a', 'b', 'c', 'd', 'e'].map(id => call('/v1/turn', planTurn(id))))).toEqual([200, 200, 502, 502, 200]);
    expect(await call('/v1/spend/ledger?assignmentId=asg-a')).toBe(200);
    expect(running.journal.entries().filter(entry => entry.sent)).toHaveLength(5);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
