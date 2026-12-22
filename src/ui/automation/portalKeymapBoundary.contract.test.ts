import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import {
  AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE,
  CREATIVE_STUDIO_WORKSPACE_BOUNDARY_ATTRIBUTE,
} from '@/lib/shell/keymap';

/*
 * A React portal renders outside its parent's DOM subtree, so the editor keymap's
 * `isAutomationWorkspaceTarget` (which asks `closest([data-automation-workspace-host])`) stops
 * recognising it: the Move tool would nudge the image while the user types. So every
 * `createPortal(` call under `src/ui/automation` must pass JSX that itself carries the boundary
 * attribute, or be listed below with a reason.
 *
 * Shrink-only: each entry names the exact call count in its file, and a stale count fails. The
 * entries marked BACKLOG have keyboard handlers or interactive children and are real gaps to fix;
 * the rest are pointer-events-none canvas layers with nothing focusable.
 */

const UI_AUTOMATION = resolve(import.meta.dirname);
const SRC_ROOT = resolve(UI_AUTOMATION, '..', '..');
const BOUNDARY_ATTRIBUTES = [AUTOMATION_WORKSPACE_BOUNDARY_ATTRIBUTE, CREATIVE_STUDIO_WORKSPACE_BOUNDARY_ATTRIBUTE];

interface Allowed { readonly count: number; readonly reason: string }

const ALLOWLIST: Readonly<Record<string, Allowed>> = {
  'ui/automation/agentRun/creative/partner/AskBeforePreview.tsx': { count: 1, reason: 'Non-interactive aria-hidden before/after layer.' },
  'ui/automation/agentRun/creative/partner/AskCropDraftOverlay.tsx': { count: 1, reason: 'BACKLOG: overlay has an onKeyDown nudge handler; needs the boundary attribute.' },
  'ui/automation/agentRun/creative/partner/AskSetReviewSurface.tsx': { count: 1, reason: 'The portaled `surface` root carries the attribute (see its section element).' },
  'ui/automation/agentRun/creative/partner/area/AskAreaCanvasOverlay.tsx': { count: 1, reason: 'BACKLOG: overlay has an interactive marking surface; needs the boundary attribute.' },
  'ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.tsx': { count: 1, reason: 'Portals AskCanvasStatus, whose root carries the attribute.' },
  'ui/automation/agentRun/generalImage/GeneralImageCanvasResult.tsx': { count: 3, reason: 'Pointer-events-none canvas layers; BACKLOG: the comparison layer has key handlers.' },
  'ui/automation/agentRun/generalImage/GeneralImageTaskEntry.tsx': { count: 1, reason: 'Moves a notice node inside the conversation host, which is in the workspace.' },
  'ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx': { count: 1, reason: 'Portals into a seat inside the workspace shell, which carries the attribute.' },
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.tsx') && !/\.test\.tsx$/.test(entry.name) ? [full] : [];
  });
}

/** Names of files with the number of `createPortal(` calls whose first argument lacks the attribute. */
export function unmarkedPortals(path: string, text: string): number {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let count = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'createPortal') {
      const first = node.arguments[0]?.getText(file) ?? '';
      if (!BOUNDARY_ATTRIBUTES.some((attribute) => first.includes(attribute))) count += 1;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return count;
}

describe('automation portal keymap boundary', () => {
  const files = sourceFiles(UI_AUTOMATION);
  const found: Record<string, number> = {};
  for (const path of files) {
    const text = readFileSync(path, 'utf8');
    // Only a file that names the call is worth parsing.
    if (!text.includes('createPortal')) continue;
    const count = unmarkedPortals(path, text);
    if (count > 0) found[relative(SRC_ROOT, path).split('\\').join('/')] = count;
  }

  it('scans a real population', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('has no unmarked createPortal outside the allowlist, and no stale allowlist entry', () => {
    const expected = Object.fromEntries(Object.entries(ALLOWLIST).map(([name, entry]) => [name, entry.count]));
    expect(found).toEqual(expected);
  });

  it('counts a bare portal and ignores a marked one (the scanner reaches the predicate)', () => {
    const bare = 'createPortal(<div>x</div>, host); createPortal(<div data-automation-workspace-host="true">y</div>, host);';
    expect(unmarkedPortals('x.tsx', bare)).toBe(1);
  });
});
