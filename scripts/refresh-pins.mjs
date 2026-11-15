import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rendererPackage } from './featureProjects/workingSet/package.mjs';

export const menuCheckEnvironment = env => ({ ...env, UPDATE_MENU_TREE_PIN: '0' });
export const isSourceFile = path => path.startsWith('src/') && !path.startsWith('src/test/') && !/\.(?:test|spec)(?:\.|Fixture\.)/u.test(path);
export const pinRevision = (pin, head, check) => check && pin.qualifiedBase === pin.editorRevision && /^[a-f0-9]{40}$/u.test(pin.editorRevision) ? pin.editorRevision : head;
export function sourceRow(path, rawBytes, previous) {
  const bytes = path === 'package.json' ? rendererPackage(rawBytes) : rawBytes;
  const row = { path, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
  if (previous?.projection) row.projection = previous.projection;
  return row;
}
export function sourcePaths(previous, current, exists) {
  return [...new Set([...previous.filter(exists), ...current.filter(isSourceFile)])].sort();
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  if (process.cwd() !== root) throw new Error('Run pins from the repository root');
  const check = process.argv.slice(2).includes('--check');
  if (process.argv.slice(2).some(arg => arg !== '--check')) throw new Error('Usage: node scripts/refresh-pins.mjs [--check]');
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
  function run(command, args, env = {}) {
    const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } });
    if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed:\n${result.stderr || result.stdout}`);
    return result.stdout;
  }
  function update(path, text, name = path) {
    const old = existsSync(resolve(root, path)) ? read(path).toString() : '';
    showDiff(name, old, text);
    if (!check && old !== text) writeFileSync(resolve(root, path), text);
  }
  try {
    const chunkPath = 'scripts/vite.config.chunk-policy.test.ts';
    const helperPath = resolve(scratch, 'collisions.ts');
    writeFileSync(helperPath, `import { MANUAL_CHUNK_SOURCE_PINS } from ${JSON.stringify(resolve(root, 'vite.config.ts'))};\nimport { readdirSync } from 'node:fs';\nimport { relative, resolve } from 'node:path';\nfunction files(dir: string): string[] { return readdirSync(dir, {withFileTypes:true}).flatMap(e => { const p=resolve(dir,e.name); return e.isDirectory()?files(p):e.isFile() && /\\.[cm]?[jt]sx?$/.test(e.name) && !e.name.includes('.test.')?[relative(process.cwd(),p)]:[]; }); }\nconst entries = files(resolve('src')).sort().flatMap(path => { const id='/repo/'+path; const chunks=[...new Set(MANUAL_CHUNK_SOURCE_PINS.filter(pin => pin.match === 'exact' ? id.endsWith('/'+pin.path) : id.includes('/'+pin.path)).map(pin=>pin.chunk))]; return chunks.length>1?[[path,chunks]]:[]; });\nconsole.log(JSON.stringify(Object.fromEntries(entries)));\n`);
    const collisions = JSON.parse(run(process.execPath, [resolve(root, 'node_modules/vite-node/vite-node.mjs'), helperPath]));
    const source = read(chunkPath).toString();
    const replacement = 'const EXPECTED_AMBIGUOUS_PIN_RESOLUTIONS = {\n' + Object.entries(collisions).map(([path, chunks]) => `  '${path}': [${chunks.map(chunk => `'${chunk}'`).join(', ')}],`).join('\n') + '\n} as const;';
    const pattern = /const EXPECTED_AMBIGUOUS_PIN_RESOLUTIONS = \{[\s\S]*?\n\} as const;/u;
    if (!pattern.test(source)) throw new Error('Chunk collision table not found');
    update(chunkPath, source.replace(pattern, replacement), 'chunk collision table');

    const menuPath = 'src/ui/layout/MenuBar.menuTreePin.json';
    if (check) {
      const menu = spawnSync(process.execPath, [resolve(root, 'node_modules/vitest/vitest.mjs'), 'run', 'src/ui/layout/MenuBar.menuTreePin.test.tsx'], { cwd: root, encoding: 'utf8', env: menuCheckEnvironment(process.env) });
      if (menu.status !== 0) { stale = true; console.log('menu tree pin: stale or capture failed\n' + (menu.stderr || menu.stdout)); }
      else console.log('menu tree pin: unchanged');
    } else {
      const before = existsSync(resolve(root, menuPath)) ? read(menuPath).toString() : '';
      run(process.execPath, [resolve(root, 'node_modules/vitest/vitest.mjs'), 'run', 'src/ui/layout/MenuBar.menuTreePin.test.tsx'], { UPDATE_MENU_TREE_PIN: '1' });
      showDiff('menu tree pin', before, read(menuPath).toString());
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
    const pinPath = 'scripts/featureProjects/workingSet/editor-source.json';
    const oldPin = JSON.parse(read(pinPath));
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    const paths = sourcePaths(oldPin.files.map(row => row.path), filesBelow('src'), path => existsSync(resolve(root, path)));
    const priorRows = new Map(oldPin.files.map(row => [row.path, row]));
    const rows = paths.map(path => sourceRow(path, read(path), priorRows.get(path)));
    // A commit cannot contain its own hash. A check accepts the last recorded matching
    // revision pair while still comparing every source byte; refresh records current HEAD.
    const revision = pinRevision(oldPin, head, check);
    update(pinPath, JSON.stringify({ ...oldPin, qualifiedBase: revision, editorRevision: revision, files: rows }, null, 2) + '\n', 'working-set source pin');

    console.log('Command catalog, recipe surface, and editor store public surface pins encode stable interfaces; review and update them deliberately.');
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
