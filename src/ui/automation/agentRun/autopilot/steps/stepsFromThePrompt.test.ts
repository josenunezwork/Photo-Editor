import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * OAS M4c (ADR 0088, root's ruling 5c) — a step list is opened from the
 * prompt, not from a tab or a profile choice.
 *
 * Until this ruling the workspace still carried M3's leftovers beside the one
 * surface: an "Interactive Run / Reviewed Procedure" tablist, the
 * `selectWorkspaceTab` switch and its `AgentWorkspaceMode`, the tab's mount of
 * the admission shell, and a "Procedure M" radio that was the only way a
 * person could DECLARE that profile. All four are gone. `procedure-m` is
 * unchanged as profile data (ADR 0008) and is declared by an admitted step
 * list at the one minting site; what a person reaches is the intake's Steps
 * host, which every former tab route now targets.
 *
 * Read as source on purpose: what would regress is a second door back in.
 */

const ROOT = resolve(import.meta.dirname, '..', '..', '..', '..', '..', '..');

function codeOnly(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, ' '))
    .replace(/^[ \t]*\/\/.*$/gmu, (line) => line.replace(/./gu, ' '));
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir))) {
    const path = join(dir, entry);
    if (statSync(join(ROOT, path)).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/u.test(entry) && !/\.test\.tsx?$/u.test(entry))
      out.push(path);
  }
  return out;
}

const AGENT_RUN = 'src/ui/automation/agentRun';

describe('steps are opened from the prompt (ruling 5c)', () => {
  it('has no Procedure tab, mode switch or tab mount left in production code', () => {
    expect(
      existsSync(join(ROOT, AGENT_RUN, 'reviewed/ReviewedProcedureWorkspaceMount.tsx')),
    ).toBe(false);
    expect(existsSync(join(ROOT, AGENT_RUN, 'run/AgentRunModeSwitcher.tsx'))).toBe(false);
    const offenders = sourceFiles(AGENT_RUN).filter((path) => {
      const text = codeOnly(path);
      return (
        /\bAgentWorkspaceMode\b/u.test(text) ||
        /\bselectWorkspaceTab\b/u.test(text) ||
        /\bworkspaceMode\b/u.test(text) ||
        text.includes('Reviewed Procedure</') ||
        text.includes("'procedureTab'") ||
        text.includes("'geminiTab'")
      );
    });
    expect(offenders).toEqual([]);
  });

  it('offers a person Interactive S and Project L only; Procedure M is declared by Steps', () => {
    const radio = codeOnly(`${AGENT_RUN}/run/AgentRunSettingsDisclosure.tsx`);
    expect(radio).toContain("'interactive-s',");
    expect(radio).toContain("'project-l',");
    expect(radio).not.toContain("'procedure-m',");
    const workspace = codeOnly(`${AGENT_RUN}/AgentRunWorkspace.tsx`);
    // The one place the profile is written by a person's choice reaches only
    // the profiles the radio offers; no branch selects `procedure-m` here.
    expect(workspace).not.toContain("if (next === 'procedure-m')");
  });

  it('routes every former tab route to the intake’s Steps host', () => {
    const workspace = codeOnly(`${AGENT_RUN}/AgentRunWorkspace.tsx`);
    const opener = workspace.slice(
      workspace.indexOf('const openStepsFromIntake = useCallback('),
      workspace.indexOf('const handleTrustPolicyChange = useCallback('),
    );
    expect(opener).toContain('setStepsIntakeOpen(true);');
    expect(opener).toContain("target: 'stepsHost'");
    // The trust dial's setup and the settled run's "Review Saved Skill" both
    // take the opener; the capability browser's skill-library route calls it.
    expect(workspace.match(/=\{openStepsFromIntake\}/gu)?.length).toBe(3);
    const overlays = codeOnly(`${AGENT_RUN}/run/AgentRunWorkspaceOverlays.tsx`);
    expect(overlays).toMatch(
      /route === 'procedure-skill-library'\) \{\s+openSteps\(\);/u,
    );
    expect(overlays).toContain("target: 'stepsHost'");
    // The stable Steps heading takes focus through the host's shared ref.
    const host = codeOnly(`${AGENT_RUN}/autopilot/steps/StepsPauseWorkspace.tsx`);
    expect(host).toContain('ref={hostRef}');
    expect(host).toContain('tabIndex={-1}');
    expect(workspace).toContain("hostRef={focus.bind('stepsHost')}");
  });
});
