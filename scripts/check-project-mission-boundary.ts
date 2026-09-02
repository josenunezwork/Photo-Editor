import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const dist = resolve(process.cwd(), 'dist');
const MISSION_SOURCE =
  'src/ui/automation/projectMission/ProjectMissionWorkspace.tsx';

function mapSources(path: string): string[] | null {
  if (!existsSync(path)) return null;
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { sources?: unknown };
  return Array.isArray(parsed.sources)
    ? parsed.sources.filter((source): source is string => typeof source === 'string')
    : [];
}

/** Verifies the actual emitted first-use boundary rather than only its source rule. */
export function evaluateProjectMissionLazyArtifact(distPath = dist): string[] {
  const errors: string[] = [];
  const root = resolve(distPath, 'project-mission-lazy');
  const assets = resolve(distPath, 'assets');
  if (!existsSync(root) || !existsSync(assets)) {
    return ['Project mission lazy boundary: missing project-mission-lazy/assets directories; run npm run build first'];
  }
  const rootFiles = readdirSync(root);
  const chunks = rootFiles.filter((file) => /^ProjectMissionWorkspace-[^/]+\.js$/.test(file));
  if (chunks.length !== 1) return [`Project mission lazy boundary: expected one ProjectMissionWorkspace chunk, found ${chunks.length.toString()}`];
  const chunk = chunks[0]!;
  const allowedRootFiles = new Set([chunk, `${chunk}.map`]);
  const unexpectedRootFiles = rootFiles.filter((file) => !allowedRootFiles.has(file));
  if (unexpectedRootFiles.length > 0) {
    errors.push(`Project mission lazy boundary: unexpected first-use artifact(s): ${unexpectedRootFiles.sort().join(', ')}`);
  }
  const sources = mapSources(resolve(root, `${chunk}.map`));
  if (sources === null || !sources.some((source) => source.endsWith(MISSION_SOURCE))) {
    errors.push(`Project mission lazy boundary: ${chunk} is missing ${MISSION_SOURCE} in its sourcemap`);
  }
  for (const map of readdirSync(assets).filter((file) => file.endsWith('.js.map'))) {
    const assetSources = mapSources(resolve(assets, map)) ?? [];
    if (assetSources.some((source) => source.endsWith(MISSION_SOURCE))) {
      errors.push(`Project mission lazy boundary: normal asset sourcemap reaches ${MISSION_SOURCE}: ${map}`);
    }
  }
  const index = readFileSync(resolve(distPath, 'index.html'), 'utf8');
  if (index.includes('project-mission-lazy/')) errors.push('Project mission lazy boundary: index.html modulepreloads the first-use matcher');
  const manifestPath = resolve(distPath, 'precache-manifest.json');
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown;
    if (Array.isArray(manifest) && manifest.some((entry) => typeof entry === 'string' && entry.includes('project-mission-lazy/'))) {
      errors.push('Project mission lazy boundary: standalone precache warms the first-use matcher');
    }
  }
  return errors;
}

function run(): void {
  const errors = evaluateProjectMissionLazyArtifact();
  if (errors.length > 0) {
    for (const error of errors) console.error(error);
    process.exitCode = 1;
  } else {
    console.log('Project mission lazy boundary: Batch Treatment matcher is first-use only and runtime-cacheable.');
  }
}

if (!process.env.VITEST && !process.env.PROJECT_MISSION_BOUNDARY_IMPORTED) run();
