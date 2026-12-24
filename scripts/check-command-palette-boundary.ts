import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const dist = resolve(process.cwd(), 'dist');

export function evaluateCommandPaletteArtifact(distPath = dist): string[] {
  const errors: string[] = [];
  const assetsPath = resolve(distPath, 'assets');
  const palettePath = resolve(distPath, 'menu-rare-lazy');
  if (!existsSync(assetsPath)) return ['Command palette boundary: missing dist/assets; run npm run build first'];
  const sourcesOf = (stem: string): string[] | null => {
    const file = existsSync(palettePath) ? readdirSync(palettePath).find((name) => name.startsWith(`${stem}-`) && name.endsWith('.js.map')) : undefined;
    if (!file) return null;
    const sources = (JSON.parse(readFileSync(resolve(palettePath, file), 'utf8')) as { sources?: unknown }).sources;
    return Array.isArray(sources) ? sources.filter((source): source is string => typeof source === 'string') : [];
  };
  // The palette and its search words are stored in the background, not at install (offline-plan.ts). Ask reads the
  // words too, so they have a chunk of their own.
  for (const [stem, required] of [
    ['menu-rare-palette', 'src/ui/layout/CommandPalette.tsx'],
    ['menu-rare-palette', 'src/lib/shell/favoriteCommands.ts'],
    ['menu-rare-command-words', 'src/lib/command/commandPalette.ts'],
  ] as const) {
    const sources = sourcesOf(stem);
    if (!sources) errors.push(`Command palette boundary: missing emitted ${stem} chunk or its sourcemap`);
    else if (!sources.some((source) => source.endsWith(required))) errors.push(`Command palette boundary: ${stem} does not contain ${required}`);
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
    console.log('Command palette boundary: stored in the background; ranking/favorites/presentation stay outside entry. recentCommands remains eager for NextStepsStrip.');
  }
}

if (!process.env.VITEST && !process.env.COMMAND_PALETTE_BOUNDARY_IMPORTED) run();
