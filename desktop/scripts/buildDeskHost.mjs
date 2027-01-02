// Builds the desk host that ships inside the desktop app: one esbuild ESM bundle of `scripts/deskHost/host.ts`, and beside it,
// laid out as in the repo, the files it reads at run time: the Python of the desk, the fill, and what reads and packs pictures anew. Each source finds its files from
// where it lies in the repo, so the bundle turns its address to the copied place (`atItsPlace` in buildBatch.mjs).
//
// The command line's tools stand on a few modules that only a shell has. Those are answered here. The build fails when the bundle
// still names a module that reaches the network (Electron's own among them), or asks an answered one for something else.

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import { atItsPlace } from './buildBatch.mjs';
import { importWarnings, isHoldoutPath } from './buildEngine.mjs';
import { layPacker } from './packDeskPython.mjs';

export const DESK_HOST_ENTRY = 'scripts/deskHost/host.ts';
export const DESK_HOST_OUT = '.tmp/desktop-deskhost';
/** Under the output folder. */
export const DESK_HOST_BUNDLE = 'bundle/host.mjs';
/** Beside the host lies what the app's main side runs in a thread: the check of each question for Claude. */
const QUESTION_ENTRY = 'scripts/deskHost/questionWorker.ts', QUESTION_BUNDLE = 'bundle/question.mjs';
const PYTHON = 'desktop/python', OPENED = ['native/fill-wasm/fill.wasm', 'native/colour-wasm/colour.wasm', 'native/jpeg-wasm/jpeg_encoder.wasm'];
const TOOLS = 'desktop/scripts/askHarness/pyDeskTools.ts', TOOLS_NAME = 'desktop/scripts/askHarness/pyDeskToolsName.ts', LIMITS = 'scripts/deskHost/jobLimits.ts';
/** Modules of a shell, and what stands for them: the host opens no box itself but asks the app for one (boxWords.ts), and no photo is opened by our own decoders. */
const ANSWERED = {
  'desktop/scripts/askHarness/boxPort.ts': "export const openBox = () => Promise.reject(new Error('The desk host gets its boxes from the app.')), lacksBox = () => 'The desk host opens no page of its own.';",
  'desktop/scripts/askHarness/fineEdge/edgeOffer.ts': 'export const isEdgeOffered = false;',
  'desktop/scripts/askHarness/wishFolder.ts': 'export const factsOf = () => null;',
  'scripts/cli/loopbackEgress.ts': "const no = () => { throw new Error('The desk host opens no browser.'); }; export const loopbackOnlyProxy = no, startEgressSink = no;",
};
/** The stronger cut-out model and the larger fill need a page of Electron for the graphics chip, and the host opens none: the processor cuts out, as before. The name of the tools says the same, whatever lies on the Mac that builds. */
const STRONG_FILES = 'desktop/scripts/askHarness/strongCutterFiles.ts';
ANSWERED[STRONG_FILES] = "export const isStrongCutterHere = () => false, onlySmallerCutter = () => '', strongCutterAt = () => { throw new Error('The desk host runs no model on the graphics chip.'); };";
ANSWERED['desktop/scripts/askHarness/deskLargeFill.ts'] = "export const largeFillHere = { isHere: () => false, canBring: false, draw: () => Promise.reject(new Error('The desk host runs no model on the graphics chip.')) };";
/** The batch's way to read a few rare pictures in a browser. Here such a picture is one that cannot be read. */
const BROWSER_WAY = 'scripts/marketplaceBatch/decode.ts', NO_BROWSER = "const no = () => { throw new Error('The desk host opens no browser.'); }; export const chromium = new Proxy({}, { get: no }), createServer = no;";
const NETWORK = /^(?:node:)?(?:net|tls|http|https|http2|dgram|dns|dns\/promises|inspector|inspector\/promises|electron)$/u;
const BANNER = `import{createRequire as __batchRequire}from'node:module';import{dirname as __batchDirname}from'node:path';import{fileURLToPath as __batchPath}from'node:url';const require=__batchRequire(import.meta.url);const __batchUrl=file=>new URL('../'+file,import.meta.url).href,__batchDir=file=>__batchDirname(__batchPath(__batchUrl(file)));`;

/** What the tools are called goes by their sources, which are not in the bundle: so the name is worked out now, by the command line's own code. Whether the networks for a fine edge lie on the Mac that builds says nothing of the Mac that runs it. */
async function toolsName(build, root) {
  const { outputFiles: [made] } = await build({ entryPoints: [nodePath.join(root, TOOLS_NAME)], bundle: true, write: false, platform: 'node', format: 'esm', define: { 'import.meta.dirname': JSON.stringify(nodePath.join(root, nodePath.dirname(TOOLS_NAME))) },
    plugins: [{ name: 'no-chip', setup: (builder) => {
      builder.onLoad({ filter: /strongCutterFiles\.ts$/ }, () => ({ contents: ANSWERED[STRONG_FILES], loader: 'js' }));
      builder.onLoad({ filter: /fineEdge\/edgeHost\.ts$/ }, () => ({ contents: 'export const edgeName = () => null;', loader: 'js' }));
    } }] });
  const { deskToolsName } = await import(`data:text/javascript;base64,${Buffer.from(made.contents).toString('base64')}`);
  return deskToolsName();
}

function hostPlugin(root, answered) {
  return { name: 'desk-host', setup(builder) {
    builder.onResolve({ filter: /^(?:@playwright\/|node:)/ }, ({ importer, path }) => (importer === nodePath.join(root, BROWSER_WAY) && (NETWORK.test(path) || path.startsWith('@')) ? { path, namespace: 'no-browser' } : undefined));
    builder.onLoad({ filter: /./, namespace: 'no-browser' }, () => ({ contents: NO_BROWSER, loader: 'js' }));
    builder.onLoad({ filter: /\.(?:ts|mjs)$/ }, (args) => {
      const file = nodePath.relative(root, args.path).split(nodePath.sep).join('/');
      if (Object.hasOwn(answered, file)) return { contents: answered[file], loader: 'js' };
      if (file.startsWith('..') || file.includes('node_modules/')) return undefined;
      return { contents: atItsPlace(readFileSync(args.path, 'utf8'), file), loader: nodePath.extname(file) === '.ts' ? 'ts' : 'js', resolveDir: nodePath.dirname(args.path) };
    });
  } };
}

/** The outside modules that the bundle names, each once. */
export const outsideOf = (metafile) => [...new Set(Object.values(metafile.outputs).flatMap(({ imports }) => imports).filter(({ external }) => external).map(({ path }) => path))].sort();

/** For a test: `tools`, the text of a module in the place of the command line's tools, and `limits`, of one in the place of a job's limits. */
export async function buildDeskHost({ root, out = nodePath.join(root, DESK_HOST_OUT), tools = null, limits = null }) {
  if (isHoldoutPath(root)) throw new Error('buildDeskHost: the repo path names a held-out folder');
  rmSync(out, { recursive: true, force: true });
  const { build } = await import('esbuild');
  const answered = { ...ANSWERED, [TOOLS_NAME]: `export const deskToolsName = () => ${JSON.stringify(tools === null ? await toolsName(build, root) : 'tools of a test')};`, ...(tools === null ? {} : { [TOOLS]: tools }), ...(limits === null ? {} : { [LIMITS]: limits }) };
  const bundle = nodePath.join(out, DESK_HOST_BUNDLE);
  const bundled = (from, outfile) => build({
    absWorkingDir: root, entryPoints: [nodePath.join(root, from)], outfile, bundle: true, platform: 'node', format: 'esm', target: 'node24', metafile: true, logLevel: 'silent',
    alias: { '@': nodePath.join(root, 'src') }, banner: { js: BANNER }, plugins: [hostPlugin(root, answered)],
  });
  const { metafile, warnings } = await bundled(DESK_HOST_ENTRY, bundle), question = await bundled(QUESTION_ENTRY, nodePath.join(out, QUESTION_BUNDLE));
  const bad = importWarnings([...warnings, ...question.warnings]);
  if (bad.length > 0) throw new Error(`buildDeskHost: ${bad.map(({ text }) => text).join('; ')}`);
  const outside = [...new Set([...outsideOf(metafile), ...outsideOf(question.metafile)])].sort(), network = outside.filter(name => NETWORK.test(name));
  if (network.length > 0) throw new Error(`buildDeskHost: the desk host may not name ${network.join(', ')}`);

  const python = execFileSync('git', ['ls-files', '-z', '--', PYTHON], { cwd: root, encoding: 'utf8' }).split('\0')
    .filter(path => path !== '' && !path.startsWith(`${PYTHON}/tests/`) && !/^test/u.test(nodePath.posix.basename(path)));
  let copied = 0;
  for (const path of [...python, ...OPENED]) {
    const to = nodePath.join(out, path);
    mkdirSync(nodePath.dirname(to), { recursive: true });
    copyFileSync(nodePath.join(root, path), to);
    copied += statSync(to).size;
  }
  layPacker(nodePath.join(out, PYTHON));
  return { bundle, question: nodePath.join(out, QUESTION_BUNDLE), outside, files: python.length + OPENED.length, bytes: statSync(bundle).size, copied };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === nodePath.resolve(process.argv[1])) {
  const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '../..');
  buildDeskHost({ root }).then(({ bytes, copied, files }) => {
    process.stdout.write(`buildDeskHost: bundle ${String(bytes)} bytes, ${String(files)} files beside it ${String(copied)} bytes\n`);
  }, (error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
