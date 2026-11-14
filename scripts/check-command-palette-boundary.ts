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
  let precache: unknown = [];
  if (artifactKind === 'standalone') {
    if (!existsSync(manifest)) return ['Command palette boundary: standalone artifact is missing dist/precache-manifest.json'];
    try {
      precache = JSON.parse(readFileSync(manifest, 'utf8'));
    } catch {
      return ['Command palette boundary: standalone precache manifest is not valid JSON'];
    }
    if (!Array.isArray(precache)) return ['Command palette boundary: standalone precache manifest is not an array'];
    if (!precache.includes('./assets/' + paletteFile)) errors.push('Command palette boundary: normal standalone precache does not include ' + paletteFile);
  }
  const readSources = (file: string): string[] | null => {
    const mapPath = resolve(assetsPath, file + '.map');
    if (!existsSync(mapPath)) return null;
    const sources = (JSON.parse(readFileSync(mapPath, 'utf8')) as { sources?: unknown }).sources;
    return Array.isArray(sources) ? sources.filter((source): source is string => typeof source === 'string') : [];
  };
  const paletteSources = readSources(paletteFile);
  if (!paletteSources) return ['Command palette boundary: missing sourcemap for ' + paletteFile];
  // Ask offers editor tools through the same ranking, so the bundler may hoist ranking into a chunk both
  // surfaces share. That chunk must then be precached too, or the palette would open without ranking offline.
  const sharedFiles = readdirSync(assetsPath).filter((file) => /^commandPalette-[^/]+\.js$/.test(file));
  for (const required of ['src/ui/layout/CommandPalette.tsx', 'src/lib/command/commandPalette.ts', 'src/lib/shell/favoriteCommands.ts']) {
    if (paletteSources.some((source) => source.endsWith(required))) continue;
    const shared = sharedFiles.find((file) => readSources(file)?.some((source) => source.endsWith(required)));
    if (!shared) errors.push('Command palette boundary: ' + paletteFile + ' does not contain expected lazy source ' + required);
    else if (artifactKind === 'standalone' && !(precache as unknown[]).includes('./assets/' + shared)) errors.push('Command palette boundary: normal standalone precache does not include shared ranking chunk ' + shared);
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
