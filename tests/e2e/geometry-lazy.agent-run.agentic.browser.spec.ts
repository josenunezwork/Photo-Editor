
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import { expect, test } from '@playwright/test';
// The geometry path is split across exactly TWO emitted chunks, and the split
// is the product behaviour this spec guards — not an accident to be tolerated.
//
//   * The optional Agent surface and the reviewed adapter CanvasView reaches
//     only through its dynamic import belong to the on-demand `agent-run`
//     family under `agent-lazy/`, which vite.config.ts deliberately EXCLUDES
//     from the install precache manifest (ADR 0024). Nothing there may be
//     downloaded before a human opens Ask.
//   * The two neutral engine leaves ResourceManager reaches through its own
//     fixed dynamic import are pinned to `document-geometry-resources`, which
//     falls through to `assets/` and is therefore install-precached.
//     `cbc6939d` ("fix: keep manual geometry available offline") made that
//     move precisely so an offline geometry edit never has to resolve an
//     optional Agent-family chunk the install deliberately skipped: before it,
//     the codec sat in `agent-run` and a cold offline client could not load it.
//
// Co-location WITHIN each group still matters (one network round trip, one
// parse, one cache entry per concern); co-location ACROSS the groups would be
// the regression, because it would put the offline codec back behind the
// on-demand fence. Both halves are asserted below.
interface GeometryChunkPolicy {
  readonly emitted: RegExp;
  readonly label: string;
  readonly precached: boolean;
  readonly sources: readonly string[];
}

const AGENT_RUN_CHUNK_POLICY: GeometryChunkPolicy = {
  emitted: /^agent-lazy\/agent-run-[^/]+\.js$/u,
  label: 'the on-demand Agent Run segment',
  precached: false,
  sources: [
    'src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx',
    'src/ui/canvas/agent/agentDocumentGeometryExecution.ts',
  ],
};

const GEOMETRY_RESOURCES_CHUNK_POLICY: GeometryChunkPolicy = {
  emitted: /^assets\/document-geometry-resources-[^/]+\.js$/u,
  label: 'the install-precached geometry codec',
  precached: true,
  sources: [
    'src/engine/agentDocumentGeometryResourceCodec.ts',
    'src/engine/agentDocumentGeometryResources.ts',
  ],
};

const GEOMETRY_CHUNK_POLICIES = [AGENT_RUN_CHUNK_POLICY, GEOMETRY_RESOURCES_CHUNK_POLICY] as const;

interface ParsedSourceMap {
  sources?: unknown;
}

async function distFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? distFiles(path) : [path];
  }));
  return nested.flat();
}

function normalizedPath(path: string): string {
  return path.split(sep).join('/');
}

interface GeometryChunks {
  agentRun: string;
  geometryResources: string;
}

async function geometryChunks(outDir: string): Promise<GeometryChunks> {
  const maps = (await distFiles(outDir)).filter((path) => path.endsWith('.js.map'));
  const sourceOwners = new Map<string, string[]>();
  const expectedSources = GEOMETRY_CHUNK_POLICIES.flatMap((policy) => policy.sources);

  for (const mapPath of maps) {
    const parsed = JSON.parse(await readFile(mapPath, 'utf8')) as ParsedSourceMap;
    const sources = Array.isArray(parsed.sources)
      ? parsed.sources.filter((source): source is string => typeof source === 'string').map(normalizedPath)
      : [];
    for (const expectedSource of expectedSources) {
      if (sources.some((source) => source.endsWith(expectedSource))) {
        sourceOwners.set(expectedSource, [...(sourceOwners.get(expectedSource) ?? []), mapPath]);
      }
    }
  }

  // One owner per source is the un-negotiated half: a module duplicated into
  // two chunks is parsed twice and can hold two divergent module states.
  for (const expectedSource of expectedSources) {
    expect(
      sourceOwners.get(expectedSource) ?? [],
      `${expectedSource} must have exactly one emitted JavaScript owner.`,
    ).toHaveLength(1);
  }

  const precacheManifest = JSON.parse(
    await readFile(join(outDir, 'precache-manifest.json'), 'utf8'),
  ) as string[];
  const precached = new Set(precacheManifest.map((entry) => normalizedPath(entry).replace(/^\.\//u, '')));
  expect(precached.size, 'The agentic artifact emitted an empty install precache manifest.').toBeGreaterThan(0);

  const resolved = GEOMETRY_CHUNK_POLICIES.map((policy) => {
    const owners = policy.sources.map((source) => normalizedPath(relative(outDir, sourceOwners.get(source)![0]!)));
    expect(owners, `${policy.label} must own ${policy.sources.join(' and ')} in ONE emitted chunk.`)
      .toEqual(policy.sources.map(() => owners[0]));
    const chunk = owners[0]!.slice(0, -'.map'.length);
    expect(chunk, `${policy.label} must be emitted under its declared on-demand root.`)
      .toMatch(policy.emitted);
    // The install precache list is the offline contract: `assets/` entries are
    // warmed at install and resolve with no network, `agent-lazy/` entries are
    // deliberately absent and can only arrive while the client is online.
    expect(
      precached.has(chunk),
      policy.precached
        ? `${chunk} must be install-precached so a cold offline client can still run geometry.`
        : `${chunk} must stay OUT of the install precache — it is optional Agent work.`,
    ).toBe(policy.precached);
    return chunk;
  });

  const [agentRun, geometryResources] = resolved;
  expect(
    new Set(resolved).size,
    'The offline geometry codec must not share a chunk with the on-demand Agent segment.',
  ).toBe(GEOMETRY_CHUNK_POLICIES.length);
  return { agentRun: agentRun!, geometryResources: geometryResources! };
}

test('keeps the manual geometry codec precached and separate from the optional Ask host', async () => {
  const outDir = join(process.cwd(), 'dist-agentic');
  const { agentRun, geometryResources } = await geometryChunks(outDir);
  const html = await readFile(join(outDir, 'index.html'), 'utf8');
  expect(html).not.toContain(agentRun);
  expect(html).not.toContain(geometryResources);
});
