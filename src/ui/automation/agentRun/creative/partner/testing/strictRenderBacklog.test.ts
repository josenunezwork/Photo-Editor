import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

/**
 * Tests that mount one of the five modules whose effects start or cancel a set's async work, and still mount it
 * without React's StrictMode. A new test that mounts one of them goes through `renderStrict`, `renderHookStrict` or
 * `renderAskHost` (or wraps `<StrictMode>` itself) and never joins this list; a file that moves to StrictMode leaves it.
 * The list may only shrink. Paths are under `src/`.
 */
const STRICT_RENDER_BACKLOG = [
  'ui/automation/agentRun/creative/partner/AskSetReviewSurface.grid.test.tsx',
  'ui/automation/agentRun/creative/partner/AskSetReviewSurface.skiprun.test.tsx',
  'ui/automation/agentRun/creative/partner/AskSetRuntime.test.tsx',
  'ui/automation/agentRun/creative/partner/askSetKeepCommitSafe.test.ts',
  'ui/automation/agentRun/creative/partner/askSetLinkedReaders.test.ts',
  'ui/automation/agentRun/creative/partner/askSetProjectRevert.linkedCheck.test.ts',
  'ui/automation/agentRun/creative/partner/group-engine/useGroupEngineRun.realset.test.tsx',
  'ui/automation/agentRun/creative/partner/group-engine/useGroupEngineRun.test.tsx',
  'ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.brushDecline.test.tsx',
  'ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.failfast.test.tsx',
  'ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.handoffsinks.test.tsx',
  'ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.holdWhy.test.tsx',
  'ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.keepAgain.test.tsx',
  'ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.keptExport.test.tsx',
  'ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.pointerIdle.test.tsx',
  'ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.projectSaved.test.tsx',
  'ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.routeLine.test.tsx',
  'ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.submitLabel.test.tsx',
  'ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.test.tsx',
  'ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.wire.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.faceMatte.test.ts',
  'ui/automation/agentRun/creative/partner/useAskSetController.followuplog.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.includeafterrun.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.linkedReadCheck.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.multirun.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.opendraft.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.personsend.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.prepretry.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.prepretryrace.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.repeat.test.ts',
  'ui/automation/agentRun/creative/partner/useAskSetController.round10.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round11.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round11carbon.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round11engine.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round12.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round12carbon.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round12engine.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round13.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round13carbon.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round13engine.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round14.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round14engine.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round15.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round15busy.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round15carbon.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round15carbon2.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round15post.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round16.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round16engine.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round16fix.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round17consent.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round17engine.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round18carbon.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round7.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round8.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.round9.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.scopeleave.test.ts',
  'ui/automation/agentRun/creative/partner/useAskSetController.seterrors.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.skiprun.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.spendretry.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.tabKeepNote.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetController.test.tsx',
  'ui/automation/agentRun/creative/partner/useAskSetEngine.test.tsx',
  'ui/automation/agentRun/creative/partner/useDeferredAskSet.test.tsx',
];

/** The modules whose mounts must be rehearsed as the app mounts them (`src/main.tsx` renders under StrictMode). */
const STRICT_MOUNTS = ['CreativePartnerWorkspaceHost', 'useDeferredAskSet', 'AskSetRuntime', 'useAskSetController', 'useGroupEngineRun'];

function testFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    // Source only: never a fixture or photo folder.
    if (entry.isDirectory()) return /fixtures|photos|holdout|heldout|smb/i.test(entry.name) ? [] : testFiles(path);
    return /\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Mounts one of `STRICT_MOUNTS` (a value import of it, and a bare `render`/`renderHook`) with no StrictMode in sight. */
function mountsWithoutStrictMode(source: string): boolean {
  const imported = [...source.matchAll(/^import\s+(?!type\b)[^;]*?from\s+'([^']+)'/gm)].map(match => match[1]!.split('/').pop()!);
  if (!imported.some(name => STRICT_MOUNTS.includes(name))) return false;
  if (!/(?<![\w.])(?:render|renderHook)\(/.test(source)) return false;
  return !/StrictMode|renderStrict\(|renderHookStrict\(|renderAskHost\(/.test(source);
}

it('no new test mounts Ask\'s set modules outside StrictMode, and the backlog lists only files still waiting', () => {
  const waiting = testFiles('src').filter(path => mountsWithoutStrictMode(readFileSync(path, 'utf8')))
    .map(path => path.slice('src/'.length).split('\\').join('/')).sort();
  expect(waiting.filter(path => !STRICT_RENDER_BACKLOG.includes(path)), 'mount these through renderStrict').toEqual([]);
  expect(STRICT_RENDER_BACKLOG.filter(path => !waiting.includes(path)), 'remove these from the backlog').toEqual([]);
});

it('the backlog is kept sorted and without repeats, so a removal is one line', () => {
  expect([...new Set(STRICT_RENDER_BACKLOG)].sort()).toEqual(STRICT_RENDER_BACKLOG);
});
