import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import {
  AGENT_LOOK_IDLE_TIMEOUT_MS,
  scheduleAgentLookImportV1,
} from '@/ui/automation/agentRun/run/agentLookEntry';

/**
 * CR6 — the feature boundary of the `agent-look` first-use root.
 *
 * This is NOT one of the four central registration tests (those live in
 * `scripts/` and are the orchestrator's). It is the feature's own proof, and
 * it exists because the registration files can only ever show that a root is
 * WIRED — never that the right sources resolve into it, and never that the
 * only way to reach them is a human gesture. Both of those are exactly what a
 * silent regression here would take away, with every byte fence still green.
 */
const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

/**
 * The real Vite manual-chunk map, loaded by absolute file URL.
 *
 * `vite.config.ts` sits above `src/`, and the repository forbids a
 * parent-relative specifier from inside `src/` (it hides from grep). A runtime
 * URL keeps the rule intact while still exercising the ACTUAL mapping
 * function rather than a re-derived copy of it — which is the whole point of
 * the fourth registration test's pattern.
 */
const viteConfig = await import(
  /* @vite-ignore */ pathToFileURL(resolve(process.cwd(), 'vite.config.ts')).href
) as {
  readonly MANUAL_CHUNK_SOURCE_PINS: readonly { readonly chunk: string; readonly match: 'exact' | 'prefix'; readonly path: string }[];
  readonly manualChunkForPinnedSource: (id: string) => string | undefined;
};
const { MANUAL_CHUNK_SOURCE_PINS, manualChunkForPinnedSource } = viteConfig;

/**
 * Every `.ts`/`.tsx` under the given roots, as repository-relative paths.
 *
 * A whole-tree walk rather than a grep on this file's own imports, because
 * the regression this guards against is a NEW importer somewhere else — and a
 * `git grep` would silently miss an untracked one.
 */
function projectSources(roots: readonly string[], options: { readonly includeTests: boolean }): readonly string[] {
  const found: string[] = [];
  const walk = (relative: string) => {
    for (const entry of readdirSync(resolve(process.cwd(), relative), { withFileTypes: true })) {
      const next = `${relative}/${entry.name}`;
      if (entry.isDirectory()) { walk(next); continue; }
      if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue;
      if (!options.includeTests && /\.(test|spec)\.tsx?$/.test(entry.name)) continue;
      found.push(next);
    }
  };
  for (const root of roots) walk(root);
  return found.sort();
}

/** Which production files mention `needle` at all. */
function productionMentioning(needle: string): readonly string[] {
  return projectSources(['src', 'scripts'], { includeTests: false })
    .filter((path) => source(path).includes(needle));
}

const ENTRY = 'src/ui/automation/agentRun/run/agentLookEntry.ts';
const ROOT_MODULES = [
  'src/ui/automation/agentRun/look/AgentLookController.tsx',
  'src/ui/automation/agentRun/look/AgentLookFindings.tsx',
  'src/ui/automation/agentRun/look/agentLookCopy.ts',
  'src/lib/automation/agent/agentLookFinding.ts',
  'src/lib/automation/agent/execution/agentLookExecution.ts',
] as const;

describe('the agent-look root is reached only by a gesture, through one dynamic import', () => {
  it('has exactly one importer of the root entry component, and that import is dynamic', () => {
    // A whole-tree scan, because the failure this guards against is a NEW
    // static importer somewhere else, not a change in this directory.
    expect(productionMentioning('look/AgentLookController')).toEqual([ENTRY]);
    const entrySource = source(ENTRY);
    // Both references in the bridge are dynamic: one `typeof import(...)`
    // type position, one `() => import(...)` value position.
    expect(entrySource).toContain("() => import('@/ui/automation/agentRun/look/AgentLookController')");
    expect(/^import\s+[^;]*look\/AgentLookController/m.test(entrySource)).toBe(false);
  });

  it('is not reachable from any document-open, AppShell, MenuBar or service-worker path', () => {
    // The bridge's only importer is the Agent Run intake, which is itself
    // inside the on-demand workspace. Nothing on the document-open path names
    // the bridge or any root module.
    // The intake reaches the bridge, and the copy module re-exports the
    // door's four strings from it — the root -> workspace direction, which is
    // free. Nothing else in the tree names it.
    expect(productionMentioning('agentLookEntry')).toEqual([
      'src/ui/automation/agentRun/look/agentLookCopy.ts',
      'src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx',
    ]);
    for (const eager of ['src/ui/layout/AppShell.tsx', 'src/ui/layout/MenuBar.tsx', 'src/ui/canvas/CanvasView.tsx']) {
      const eagerSource = source(eager);
      expect(eagerSource.includes('agentLook')).toBe(false);
      expect(eagerSource.includes('AgentLook')).toBe(false);
    }
  });

  it('schedules the import at idle after the gesture, and never before one', () => {
    const load = vi.fn(async () => ({}) as never);
    const scheduled: { task: (() => void) | null } = { task: null };
    const cancel = vi.fn();
    const handle = scheduleAgentLookImportV1(() => undefined, {
      load,
      schedule: (queued) => { scheduled.task = queued; return cancel; },
    });
    // Scheduling alone fetches nothing.
    expect(load).not.toHaveBeenCalled();
    expect(scheduled.task).not.toBeNull();
    handle.cancel();
    scheduled.task?.();
    // A cancelled gesture never fetches either.
    expect(load).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(AGENT_LOOK_IDLE_TIMEOUT_MS).toBe(400);
    expect(source(ENTRY)).toContain('timeout: AGENT_LOOK_IDLE_TIMEOUT_MS');
  });

  it('contains an import failure as local copy instead of an error boundary', async () => {
    const resolved: (unknown)[] = [];
    scheduleAgentLookImportV1((module) => resolved.push(module), {
      load: () => Promise.reject(new Error('offline')),
      schedule: (task) => { task(); return () => undefined; },
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(resolved).toEqual([null]);
    // And the door renders the local sentence for that answer.
    expect(source('src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx'))
      .toContain('data-agent-look-unavailable="true"');
  });

  it('never imports the annotation slice, the overlay, or a durable store', () => {
    for (const path of ROOT_MODULES) {
      const moduleSource = source(path);
      expect(moduleSource.includes('annotationSlice')).toBe(false);
      expect(moduleSource.includes('AnnotationOverlay')).toBe(false);
      expect(moduleSource.includes('libraryDb')).toBe(false);
      expect(moduleSource.includes('localStorage')).toBe(false);
    }
  });

  it('adds no static value import from the eager Canvas or AppShell into the root', () => {
    for (const path of ROOT_MODULES) {
      const specifiers = [...source(path).matchAll(/^import\s+(?!type\b)[^;]*?from\s+'([^']+)';/gm)]
        .map((match) => match[1] ?? '');
      for (const specifier of specifiers) {
        expect(specifier.startsWith('@/ui/layout/')).toBe(false);
        // The one Canvas edge the controller has is the port CONTEXT, which is
        // how any surface reaches the canvas; CanvasView itself stays out.
        expect(specifier === '@/ui/canvas/CanvasView').toBe(false);
      }
    }
  });
});

/**
 * The pin half, in the pattern the fourth central registration test
 * established: a root that is wired everywhere still routes nothing unless the
 * right sources resolve into it, and `manualChunkForPinnedSource` returns the
 * FIRST matching pin — so a generic prefix pin sitting above an exact one
 * silently takes the module with it.
 */
describe('the Look sources resolve into agent-look, and the door does not', () => {
  it('pins exactly the four root modules', () => {
    for (const path of ROOT_MODULES) {
      expect(`${path} -> ${String(manualChunkForPinnedSource(`/${path}`))}`).toBe(`${path} -> agent-look`);
    }
    const pinned = MANUAL_CHUNK_SOURCE_PINS.filter((pin) => pin.chunk === 'agent-look').map((pin) => pin.path).sort();
    expect(pinned).toEqual([...ROOT_MODULES].sort());
  });

  it('leaves the bridge — and only the bridge — in the workspace chunk', () => {
    // The bridge is reached by the intake BEFORE any gesture. Pinning it to
    // `agent-look` would make the root a static dependency of the already
    // fetched workspace chunk: fetched on open, not on a gesture.
    expect(manualChunkForPinnedSource(`/${ENTRY}`)).toBe('agent-run');
    // Which is only sound while the bridge has no VALUE import of its own
    // into the feature graph. Its one reference to the root is dynamic.
    const entrySource = source(ENTRY);
    const values = [...entrySource.matchAll(/^import\s+(?!type\b)[^;]*?from\s+'([^']+)';/gm)]
      .map((match) => match[1] ?? '');
    expect(values.filter((specifier) => specifier.includes('/look/'))).toEqual([]);
    // And the door's four strings therefore live here, re-exported by the
    // copy module rather than imported from it.
    for (const constant of ['AGENT_LOOK_BUTTON_COPY', 'AGENT_LOOK_TOOLTIP_COPY', 'AGENT_LOOK_NO_DOCUMENT_COPY', 'AGENT_LOOK_UNAVAILABLE_COPY']) {
      expect(entrySource).toContain(`export const ${constant} =`);
    }
    expect(source('src/ui/automation/agentRun/look/agentLookCopy.ts'))
      .toContain("} from '@/ui/automation/agentRun/run/agentLookEntry';");
  });

  it('keeps every exact Look pin ahead of the generic agentRun prefix pin', () => {
    const prefixIndex = MANUAL_CHUNK_SOURCE_PINS.findIndex(
      (pin) => pin.chunk === 'agent-run' && pin.match === 'prefix' && pin.path === 'src/ui/automation/agentRun/',
    );
    expect(prefixIndex).toBeGreaterThan(-1);
    const exactIndexes = MANUAL_CHUNK_SOURCE_PINS
      .map((pin, index) => (pin.chunk === 'agent-look' ? index : -1))
      .filter((index) => index >= 0);
    expect(exactIndexes).toHaveLength(ROOT_MODULES.length);
    for (const index of exactIndexes) expect(index).toBeLessThan(prefixIndex);
  });
});
