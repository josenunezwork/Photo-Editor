import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { isSourceFile } from './featureProjects/workingSet/editorSource.mjs';
import { ensureQualifiedNode } from './gate/nodeRuntime.mjs';
import { BUILD_HEAP_FLAG } from './gate/build.mjs';
import { distReuseRefusal } from './gate/buildStamp.mjs';

export const recipeSurfaceCheckEnvironment = env => ({ ...env, UPDATE_RECIPE_SURFACE_PIN: '0' });
export function standaloneBuildEnvironment(env) {
  const next = { ...env, GIMPSHOP_BUILD_OUT_DIR: 'dist' };
  // Delete rather than blank: Vite folds `undefined?.trim()` during tree-shaking,
  // whereas an empty string `""` keeps optional hosted/agentic dynamic imports alive.
  delete next.VITE_AGENTIC_BUILD;
  delete next.VITE_HOSTED_ACCESS_ENABLED;
  delete next.VITE_HOSTED_AUTH_UI;
  return next;
}

/** The working-set server copies the Vite config and must copy the scripts it loads as well. */
export function viteConfigScripts(read, isFile) {
  const scripts = new Set();
  function visit(file) {
    const { importedFiles } = ts.preProcessFile(read(file), true, true);
    for (const { fileName } of importedFiles) {
      if (!fileName.startsWith('./') && !fileName.startsWith('../')) continue;
      const path = posix.join(posix.dirname(file), fileName);
      if (!path.startsWith('scripts/')) continue;
      const target = [path, ...['.ts', '.mts', '.js', '.mjs', '.json'].map(extension => path + extension)].find(isFile);
      if (!target) throw new Error(`Missing Vite config import ${fileName} in ${file}`);
      if (scripts.has(target)) continue;
      scripts.add(target);
      visit(target);
    }
  }
  visit('vite.config.ts');
  return [...scripts];
}

const EDITOR_SOURCE_LIST = 'scripts/featureProjects/workingSet/editor-source.json';
/** The small list from either form: version 2 also held a hash of every `src/` file, so each landing rewrote it. */
export const smallEditorSourceList = list => list?.version === 2
  ? { version: 3, extraPaths: list.files.map(row => row.path).filter(path => !isSourceFile(path)).sort() } : list;
/**
 * What is wrong with the list of editor files outside `src/`, one line each. Pins only name a wrong path and do not
 * repair it: a file that landings rewrite makes every pair of branches conflict. Without this check the working-files
 * command would copy a Vite config whose script is missing.
 */
export function findEditorSourceListProblems(list, read, isFile) {
  if (list?.version !== 3 || !Array.isArray(list.extraPaths)) return [`${EDITOR_SOURCE_LIST}: must be { "version": 3, "extraPaths": [...] }.`];
  const listed = new Set(list.extraPaths);
  const needed = viteConfigScripts(read, isFile);
  // The isolated marketplace child resolves its colour functions beside the cutout helper.
  if (listed.has('scripts/generalImageWorker/marketplaceCutout.py')) needed.push('scripts/generalImageWorker/colorMath.py');
  return [
    ...needed.filter(path => !listed.has(path) && !isSourceFile(path)).map(path => `${EDITOR_SOURCE_LIST}: add "${path}" to extraPaths; the editor's Vite config or cutout helper needs it.`),
    ...list.extraPaths.filter(path => !isFile(path)).map(path => `${EDITOR_SOURCE_LIST}: remove "${path}" from extraPaths; there is no such file.`),
  ];
}
/** `findEditorSourceListProblems` for the checkout at `root`. */
export function checkEditorSourceList(root) {
  const read = path => readFileSync(resolve(root, path), 'utf8');
  return findEditorSourceListProblems(smallEditorSourceList(JSON.parse(read(EDITOR_SOURCE_LIST))), read,
    path => statSync(resolve(root, path), { throwIfNoEntry: false })?.isFile() === true);
}

/**
 * Pin groups. `generated` files are cheap and fully derived from source, so a landing drops lane
 * edits to them and regenerates them on the merged tree before its tests; `heavy` pins need a
 * production build or the resolved Vite config and are refreshed after the tests.
 */
export const PIN_GROUPS = {
  generated: [
    'src/lib/automation/recipe/recipes.surfacePin.json',
    'docs/generated/gimpshop-automation-tools.json',
    'docs/generated/mcp-tool-catalog.json',
    'automation-agent-kit/',
  ],
  heavy: [
    'scripts/vite.config.chunk-policy.test.ts',
    'scripts/featureProjects/workingSet/editor-source.json',
    'scripts/bundle-baseline.json',
    'scripts/bundle-growth-allowances.json',
  ],
};
const PINS_USAGE = 'Usage: node scripts/refresh-pins.mjs [--check] [--only generated|heavy] [--reuse-dist <dir>]';
export function parsePinsArgs(argv) {
  let check = false, only = null, reuseDist = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--check') check = true;
    else if (arg === '--reuse-dist') reuseDist = argv[++i] ?? '';
    else if (arg.startsWith('--reuse-dist=')) reuseDist = arg.slice('--reuse-dist='.length);
    else if (arg === '--only') only = argv[++i] ?? '';
    else if (arg.startsWith('--only=')) only = arg.slice('--only='.length);
    else throw new Error(PINS_USAGE);
  }
  if (only !== null && !Object.hasOwn(PIN_GROUPS, only)) throw new Error(PINS_USAGE);
  if (reuseDist !== null && (!reuseDist.trim() || reuseDist.startsWith('-'))) throw new Error(PINS_USAGE);
  return { check, groups: only === null ? Object.keys(PIN_GROUPS) : [only], reuseDist };
}

const kb = bytes => `${(bytes / 1000).toFixed(2)} kB`;
const signedKb = bytes => `${bytes >= 0 ? '+' : ''}${(bytes / 1000).toFixed(2)} kB`;

/** Says how the totals of the bundle baseline moved. */
export function formatBundleBaselineDiff(beforeRaw, afterRaw) {
  if (beforeRaw === afterRaw) return null;
  const after = JSON.parse(afterRaw), before = beforeRaw ? JSON.parse(beforeRaw) : null;
  const lines = [`bundle baseline pin: ${before ? 'updated' : 'created'} (${after.mode})`];
  for (const [key, label] of [['entryGzipBytes', 'entry'], ['bootGzipBytes', 'boot'], ['precacheJsGzipBytes', 'precache JS']]) {
    const prev = before?.totals?.[key] ?? 0, next = after.totals[key];
    if (next !== prev) lines.push(before ? `  ${label}: ${kb(prev)} -> ${kb(next)} (${signedKb(next - prev)})` : `  ${label}: ${kb(next)}`);
  }
  return lines.join('\n');
}

/** Prunes allowance entries whose `baseCommit` has already been merged past `mergeBase`. */
export function pruneConsumedAllowancesDocument(doc, mergeBase, isAncestorOfMergeBase) {
  const kept = [];
  const pruned = [];
  for (const entry of doc.allowances ?? []) {
    if (entry.baseCommit !== mergeBase && isAncestorOfMergeBase(entry.baseCommit)) {
      pruned.push(entry);
    } else {
      kept.push(entry);
    }
  }
  return { nextDocument: { schemaVersion: 1, allowances: kept }, pruned };
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  if (process.cwd() !== root) throw new Error('Run pins from the repository root');
  const argv = process.argv.slice(2);
  const { check, groups, reuseDist } = parsePinsArgs(argv);
  const heavy = groups.includes('heavy'), generated = groups.includes('generated');
  const nodeCheck = ensureQualifiedNode({ root, scriptPath: fileURLToPath(import.meta.url), argv, label: 'Pins' });
  if (nodeCheck.reexeced) {
    process.exitCode = nodeCheck.status;
    return;
  }
  const scratch = mkdtempSync(resolve(root, 'node_modules/.pins-'));
  let stale = false;
  const read = path => readFileSync(resolve(root, path));
  const filesBelow = dir => readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap(entry => {
    const path = `${dir}/${entry.name}`;
    // Finder writes .DS_Store into any folder a person opens; it is ignored by git and is not source.
    if (entry.name === '.DS_Store') return [];
    return entry.isDirectory() ? filesBelow(path) : entry.isFile() ? [path] : [];
  }).sort();
  function showDiff(name, before, after) {
    if (before === after) { console.log(`${name}: unchanged`); return; }
    stale = true;
    const oldPath = resolve(scratch, 'before'), newPath = resolve(scratch, 'after');
    writeFileSync(oldPath, before); writeFileSync(newPath, after);
    const diff = spawnSync('diff', ['-u', '-L', `${name} before`, '-L', `${name} after`, oldPath, newPath], { encoding: 'utf8' });
    console.log(diff.stdout || `${name}: changed`);
  }
  function run(command, args, env = {}, replaceEnv = false) {
    const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', env: replaceEnv ? env : { ...process.env, ...env } });
    if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed:\n${result.stderr || result.stdout}`);
    return result.stdout;
  }
  function update(path, text, name = path) {
    const old = existsSync(resolve(root, path)) ? read(path).toString() : '';
    showDiff(name, old, text);
    if (!check && old !== text) writeFileSync(resolve(root, path), text);
  }
  try {
    if (heavy) {
    const chunkPath = 'scripts/vite.config.chunk-policy.test.ts';
    const helperPath = resolve(scratch, 'collisions.ts');
    writeFileSync(helperPath, `import { MANUAL_CHUNK_SOURCE_PINS } from ${JSON.stringify(resolve(root, 'vite.config.ts'))};\nimport { readdirSync } from 'node:fs';\nimport { relative, resolve } from 'node:path';\nfunction files(dir: string): string[] { return readdirSync(dir, {withFileTypes:true}).flatMap(e => { const p=resolve(dir,e.name); return e.isDirectory()?files(p):e.isFile() && /\\.[cm]?[jt]sx?$/.test(e.name) && !e.name.includes('.test.')?[relative(process.cwd(),p)]:[]; }); }\nconst entries = files(resolve('src')).sort().flatMap(path => { const id='/repo/'+path; const chunks=[...new Set(MANUAL_CHUNK_SOURCE_PINS.filter(pin => pin.match === 'exact' ? id.endsWith('/'+pin.path) : id.includes('/'+pin.path)).map(pin=>pin.chunk))]; return chunks.length>1?[[path,chunks]]:[]; });\nconsole.log(JSON.stringify(Object.fromEntries(entries)));\n`);
    const collisions = JSON.parse(run(process.execPath, [resolve(root, 'node_modules/vite-node/vite-node.mjs'), helperPath]));
    const source = read(chunkPath).toString();
    const replacement = 'const EXPECTED_AMBIGUOUS_PIN_RESOLUTIONS = {\n' + Object.entries(collisions).map(([path, chunks]) => `  '${path}': [${chunks.map(chunk => `'${chunk}'`).join(', ')}],`).join('\n') + '\n} as const;';
    const pattern = /const EXPECTED_AMBIGUOUS_PIN_RESOLUTIONS = \{[\s\S]*?\n\} as const;/u;
    if (!pattern.test(source)) throw new Error('Chunk collision table not found');
    update(chunkPath, source.replace(pattern, replacement), 'chunk collision table');

    }
    if (generated) {
    const recipeSurfacePath = 'src/lib/automation/recipe/recipes.surfacePin.json';
    if (check) {
      const recipeSurface = spawnSync(process.execPath, [resolve(root, 'node_modules/vitest/vitest.mjs'), 'run', 'src/lib/automation/recipe/recipes.surfacePin.test.ts'], { cwd: root, encoding: 'utf8', env: recipeSurfaceCheckEnvironment(process.env) });
      if (recipeSurface.status !== 0) { stale = true; console.log('recipe surface pin: stale or capture failed\n' + (recipeSurface.stderr || recipeSurface.stdout)); }
      else console.log('recipe surface pin: unchanged');
    } else {
      const before = existsSync(resolve(root, recipeSurfacePath)) ? read(recipeSurfacePath).toString() : '';
      run(process.execPath, [resolve(root, 'node_modules/vitest/vitest.mjs'), 'run', 'src/lib/automation/recipe/recipes.surfacePin.test.ts'], { UPDATE_RECIPE_SURFACE_PIN: '1' });
      showDiff('recipe surface pin', before, read(recipeSurfacePath).toString());
    }
    if (check) {
      const artifacts = spawnSync('npm', ['run', 'automation:artifacts:check'], { cwd: root, encoding: 'utf8' });
      if (artifacts.status !== 0) { stale = true; console.log('automation artifacts: stale or check failed\n' + (artifacts.stderr || artifacts.stdout)); }
      else console.log('automation artifacts: unchanged');
    } else {
      const artifactPaths = ['docs/generated/gimpshop-automation-tools.json', 'docs/generated/mcp-tool-catalog.json', ...filesBelow('automation-agent-kit')];
      const before = new Map(artifactPaths.map(path => [path, existsSync(resolve(root, path)) ? read(path).toString() : '']));
      const manifestHelper = resolve(scratch, 'manifest.ts');
      writeFileSync(manifestHelper, `import { existsSync, readFileSync, writeFileSync } from 'node:fs';\nimport { automationManifestPayload } from ${JSON.stringify(resolve(root, 'src/lib/automation/agent/agentKit.ts'))};\nimport { mcpToolCatalogPayloadV1 } from ${JSON.stringify(resolve(root, 'src/lib/automation/agent/mcp/mcpToolCatalog.ts'))};\nfor (const [path, make] of [['docs/generated/gimpshop-automation-tools.json', automationManifestPayload], ['docs/generated/mcp-tool-catalog.json', mcpToolCatalogPayloadV1]] as const) { const generatedAt = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).generatedAt : '1970-01-01T00:00:00.000Z'; writeFileSync(path, JSON.stringify(make(generatedAt), null, 2) + '\\n'); }\n`);
      run(process.execPath, [resolve(root, 'node_modules/vite-node/vite-node.mjs'), manifestHelper]);
      run('npm', ['run', 'automation:agent-kit']);
      run('npm', ['run', 'automation:planning-contracts']);
      for (const path of new Set([...artifactPaths, ...filesBelow('automation-agent-kit')])) showDiff(path, before.get(path) ?? '', existsSync(resolve(root, path)) ? read(path).toString() : '');
    }
    }
    if (heavy) {
    // Before the build, so a wrong list costs seconds.
    const listProblems = checkEditorSourceList(root);
    if (listProblems.length) throw new Error(listProblems.join('\n'));
    const sourceList = JSON.parse(read(EDITOR_SOURCE_LIST));
    // A merge can bring the old form back: a branch made before the change, or main's own old copy.
    if (sourceList.version === 2) {
      stale = true;
      if (!check) writeFileSync(resolve(root, EDITOR_SOURCE_LIST), JSON.stringify(smallEditorSourceList(sourceList), null, 2) + '\n');
      console.log(`working-set source list: ${check ? 'still in the old form' : 'rewritten from the old form'}`);
    } else console.log('working-set source list: complete');

    const bundleBaselinePath = 'scripts/bundle-baseline.json';
    const bundleAllowancesPath = 'scripts/bundle-growth-allowances.json';
    if (check) {
      const schemaHelper = resolve(scratch, 'check-bundle-pins.ts');
      writeFileSync(
        schemaHelper,
        `import { existsSync, readFileSync } from 'node:fs';\nimport { parseBundleBaseline, parseBundleGrowthAllowances } from ${JSON.stringify(resolve(root, 'scripts/check-bundle-budget.ts'))};\nconst baselineFile = ${JSON.stringify(resolve(root, bundleBaselinePath))};\nconst allowancesFile = ${JSON.stringify(resolve(root, bundleAllowancesPath))};\nif (!existsSync(baselineFile)) throw new Error('Missing scripts/bundle-baseline.json');\nif (!existsSync(allowancesFile)) throw new Error('Missing scripts/bundle-growth-allowances.json');\nparseBundleBaseline(JSON.parse(readFileSync(baselineFile, 'utf8')));\nparseBundleGrowthAllowances(JSON.parse(readFileSync(allowancesFile, 'utf8')));\n`,
      );
      const schemaCheck = spawnSync(process.execPath, [resolve(root, 'node_modules/vite-node/vite-node.mjs'), schemaHelper], { cwd: root, encoding: 'utf8', env: { ...process.env, VITEST: '1' } });
      if (schemaCheck.status !== 0) {
        stale = true;
        console.log('bundle baseline & allowances schema: invalid or missing\n' + (schemaCheck.stderr || schemaCheck.stdout));
      } else {
        console.log('bundle baseline & allowances schema: valid (post-build byte match checked by bundle-budget)');
      }
    } else {
      const beforeBaseline = existsSync(resolve(root, bundleBaselinePath)) ? read(bundleBaselinePath).toString() : '';
      const buildEnv = reuseDist === null ? standaloneBuildEnvironment(process.env) : { ...standaloneBuildEnvironment(process.env), GIMPSHOP_BUILD_OUT_DIR: reuseDist };
      // `--reuse-dist` measures the gate's own build when its stamp proves the same inputs, environment and bytes.
      const refusal = reuseDist === null ? 'not requested' : distReuseRefusal(root, reuseDist, buildEnv);
      if (reuseDist !== null) console.log(refusal ? `bundle baseline: rebuilding (${reuseDist} not reusable: ${refusal})` : `bundle baseline: reusing the gate build in ${reuseDist}/`);
      // Standalone `vite build` produces the exact shipped dist/ bytes without duplicating tsc -b (~24 s vs ~58 s).
      if (refusal) run(process.execPath, [BUILD_HEAP_FLAG, resolve(root, 'node_modules/vite/bin/vite.js'), 'build'], { GIMPSHOP_BUILD_CACHE: '1', ...buildEnv }, true);
      run(
        process.execPath,
        [resolve(root, 'node_modules/vite-node/vite-node.mjs'), resolve(root, 'scripts/check-bundle-budget.ts'), '--write-baseline', bundleBaselinePath],
        buildEnv,
        true,
      );
      const afterBaseline = read(bundleBaselinePath).toString();
      const summary = formatBundleBaselineDiff(beforeBaseline, afterBaseline);
      console.log(summary ?? 'bundle baseline pin: unchanged');

      const allowancesAbs = resolve(root, bundleAllowancesPath);
      if (existsSync(allowancesAbs)) {
        const beforeAllowances = read(bundleAllowancesPath).toString();
        const parsedAllowances = JSON.parse(beforeAllowances);
        const baseRef = process.env.BUNDLE_BASE || process.env.GATE_BASE || 'origin/main';
        const mergeBaseResult = spawnSync('git', ['merge-base', 'HEAD', baseRef], { cwd: root, encoding: 'utf8' });
        const mergeBase = mergeBaseResult.status === 0 ? mergeBaseResult.stdout.trim() : null;
        if (mergeBase && /^[0-9a-f]{40}$/u.test(mergeBase)) {
          const isAncestor = commit => spawnSync('git', ['merge-base', '--is-ancestor', commit, mergeBase], { cwd: root }).status === 0;
          const { nextDocument, pruned } = pruneConsumedAllowancesDocument(parsedAllowances, mergeBase, isAncestor);
          const afterAllowances = JSON.stringify(nextDocument, null, 2) + '\n';
          if (pruned.length > 0) {
            writeFileSync(allowancesAbs, afterAllowances);
            console.log(`bundle growth allowances: pruned ${pruned.length} consumed entry(s) behind ${mergeBase.slice(0, 9)}`);
          } else {
            console.log('bundle growth allowances: unchanged');
          }
        } else {
          console.log(`bundle growth allowances: skipped pruning (could not resolve merge base with ${baseRef})`);
        }
      }
    }

    }

    console.log('Command catalog and editor store public surface pins encode stable interfaces; review and update them deliberately.');
    console.log('Provider schema snapshots encode behavior; update deliberately with npx vitest run src/lib/automation/agent/agentProviderTurn.test.ts -u.');
    if (check && stale) { console.error('Mechanical pins are stale; run `npm run pins`.'); process.exitCode = 1; }
  } finally { rmSync(scratch, { recursive: true, force: true }); }

}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    if (process.argv.includes('--check')) console.error('Pin check could not complete; run `npm run pins` after resolving the error.');
    process.exitCode = 1;
  }
}
