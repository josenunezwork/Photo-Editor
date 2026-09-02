import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const dist = resolve(process.cwd(), 'dist');

export type CommandPaletteArtifactKind = 'hosted' | 'standalone';

export function evaluateCommandPaletteArtifact(
  distPath = dist,
  artifactKind: CommandPaletteArtifactKind = existsSync(resolve(distPath, 'manifest.webmanifest')) ? 'standalone' : 'hosted',
): string[] {
  const errors: string[] = [];
  const assetsPath = resolve(distPath, 'assets');
  const manifest = resolve(distPath, 'precache-manifest.json');
  if (!existsSync(assetsPath)) return ['Command palette boundary: missing dist/assets; run npm run build first'];
  const paletteFile = readdirSync(assetsPath).find((file) => /^CommandPalette-[^/]+\.js$/.test(file));
  if (!paletteFile) return ['Command palette boundary: missing emitted CommandPalette asset'];
  if (artifactKind === 'standalone') {
    if (!existsSync(manifest)) return ['Command palette boundary: standalone artifact is missing dist/precache-manifest.json'];
    let precache: unknown;
    try {
      precache = JSON.parse(readFileSync(manifest, 'utf8'));
    } catch {
      return ['Command palette boundary: standalone precache manifest is not valid JSON'];
    }
    if (!Array.isArray(precache)) return ['Command palette boundary: standalone precache manifest is not an array'];
    if (!precache.includes('./assets/' + paletteFile)) errors.push('Command palette boundary: normal standalone precache does not include ' + paletteFile);
  }
  const paletteMapPath = resolve(assetsPath, paletteFile + '.map');
  if (!existsSync(paletteMapPath)) return ['Command palette boundary: missing sourcemap for ' + paletteFile];
  const paletteMap = JSON.parse(readFileSync(paletteMapPath, 'utf8')) as { sources?: unknown };
  const paletteSources = Array.isArray(paletteMap.sources) ? paletteMap.sources.filter((source): source is string => typeof source === 'string') : [];
  for (const required of ['src/ui/layout/CommandPalette.tsx', 'src/lib/command/commandPalette.ts', 'src/lib/shell/favoriteCommands.ts']) {
    if (!paletteSources.some((source) => source.endsWith(required))) errors.push('Command palette boundary: ' + paletteFile + ' does not contain expected lazy source ' + required);
  }

  // BAN: the Agent Run goal-preflight graph must stay OUT of install precache.
  //
  // `commandPaletteAgentOffer.ts` reaches `agentGoalPreflight` through a
  // debounced `await import()` precisely so the palette never drags the agent
  // planner graph into every visitor's install. Turning that one line into a
  // static import would make Rollup fold ~25 kB gzip back into the precached
  // CommandPalette chunk while EVERY byte fence stayed green — the boot-set
  // shape guard reads only the entry chunk and the modulepreload set, and
  // CommandPalette-*.js is neither. So assert the emitted shape directly: the
  // palette chunk must not contain the module, and no install-precached
  // `assets/` chunk may either (it belongs under `agent-lazy/`, which
  // check-bundle-budget.ts already excludes from the precache manifest).
  const bannedSource = 'src/lib/automation/agent/agentGoalPreflight.ts';
  if (paletteSources.some((source) => source.endsWith(bannedSource))) {
    errors.push(
      'Command palette boundary: ' + paletteFile + ' statically reaches ' + bannedSource
        + ' — it must stay behind the debounced dynamic import in src/ui/layout/commandPaletteAgentOffer.ts (ADR 0024)',
    );
  }
  for (const assetMap of readdirSync(assetsPath).filter((file) => file.endsWith('.js.map'))) {
    const sources = (JSON.parse(readFileSync(resolve(assetsPath, assetMap), 'utf8')) as { sources?: unknown }).sources;
    if (!Array.isArray(sources)) continue;
    if (sources.some((source) => typeof source === 'string' && source.endsWith(bannedSource))) {
      errors.push(
        'Command palette boundary: install-precached assets/' + assetMap.replace(/\.map$/, '') + ' contains ' + bannedSource
          + ' — the Agent Run goal-preflight graph belongs under agent-lazy/ (scripts/chunk-policy.ts AGENT_RUN_ON_DEMAND_CHUNK_NAMES)',
      );
    }
  }

  const entryMap = readdirSync(assetsPath).find((file) => /^index-[^/]+\.js\.map$/.test(file));
  if (!entryMap) return [...errors, 'Command palette boundary: missing entry sourcemap'];
  const entrySources = (JSON.parse(readFileSync(resolve(assetsPath, entryMap), 'utf8')) as { sources?: unknown }).sources;
  if (!Array.isArray(entrySources) || entrySources.some((source) => typeof source === 'string' && (source.endsWith('src/ui/layout/CommandPalette.tsx') || source.endsWith('src/lib/command/commandPalette.ts')))) {
    errors.push('Command palette boundary: entry sourcemap reaches palette presentation or ranking');
  }
  return errors;
}

function run(): void {
  const errors = evaluateCommandPaletteArtifact();
  if (errors.length > 0) {
    for (const error of errors) console.error(error);
    process.exitCode = 1;
  } else {
    console.log('Command palette boundary: install-precached; ranking/favorites/presentation stay outside entry. recentCommands remains eager for ContextualActionBar.');
  }
}

if (!process.env.VITEST && !process.env.COMMAND_PALETTE_BOUNDARY_IMPORTED) run();
