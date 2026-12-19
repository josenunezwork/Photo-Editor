import { describe, expect, it } from 'vitest';
import { HEADLESS_KIT_PATHS, HEADLESS_TASK, headlessRules } from './agentHeadlessKit';
import { automationAgentKit, automationManifestPayload } from './agentKit';

describe('headless coding-agent kit', () => {
  it('generates a whole short rules file and advertises only installed catalogue entry', () => {
    expect(Buffer.byteLength(headlessRules(false))).toBeLessThan(16_000);
    expect(Buffer.byteLength(headlessRules(true))).toBeLessThan(16_000);
    expect(headlessRules(false)).toContain('This checkout has no catalogue:prepare npm script.');
    expect(headlessRules(false)).not.toContain('npm run catalogue:prepare --');
    expect(headlessRules(true)).toContain('npm run catalogue:release -- --help');
    expect(headlessRules(true)).toContain('npm run catalogue:consistency -- --input DIR --out NEW_DIR');
    expect(headlessRules(true)).toContain('npm run catalogue:fix -- --report NEW_DIR/report.json --out OTHER_NEW_DIR');
    expect(automationAgentKit('2026-01-01T00:00:00.000Z', true).files.find(file => file.path === 'AGENT_RULES.md')?.content).toBe(headlessRules(true));
  });

  it('sends the catalogue agent through Prepare, held-source Method and review in order', () => {
    const rules = headlessRules(true);
    expect(rules).toContain('follow docs/manual/catalogue.md');
    expect(rules).toContain('npm run catalogue:release -- --in DIR --out DIR [--look FILE]');
    expect(rules).toMatch(/Prepare\s+first, then Method with logos: remove and --catalogue-release/);
    expect(rules).toContain('report.json');
    expect(rules).toContain('room-scene and source-too-small');
    expect(rules).toContain('logo kept: removal unsafe');
    expect(rules).toMatch(/Rerun the same command to verify and resume/);
    expect(rules).toContain('- Optional catalogue correction');
    expect(rules).not.toMatch(/default is a 2000 px square/iu);
    expect(rules).toContain('1000, 1200, 1600, or 2000 px');
    expect(rules).toContain('--dry-run');
    expect(rules).toContain('--recursive');
    expect(rules).toContain('audit-set');
    expect(rules).toContain('npm run method');
    expect(rules).toContain('npm run automation:run');
    expect(headlessRules(false)).not.toContain('--sources @FILE.json');
  });

  it('ships both launch recipes with the same task and a bounded supervisor', () => {
    const kit = automationAgentKit('2026-01-01T00:00:00.000Z');
    for (const path of HEADLESS_KIT_PATHS) {
      expect(kit.files.some(file => file.path === path)).toBe(true);
      expect(automationManifestPayload().localAgentKit.files).toContain(path);
    }
    expect(kit.files.find(file => file.path === 'prompts/headless-task.md')?.content).toBe(HEADLESS_TASK);
    expect(HEADLESS_TASK).toContain('Omit optional\nattribution unless the operator supplies exact attribution text.');
    const recipe = (agent: string) => kit.files.find(file => file.path === 'prompts/headless-' + agent + '.md')!.content;
    expect(recipe('codex')).toContain('codex exec --cd "$WORK_DIR" --skip-git-repo-check -m "$MODEL"');
    expect(recipe('codex')).toContain('model_reasoning_effort="low"');
    expect(recipe('antigravity')).toContain('--print-timeout "${LIMIT_SECONDS}s"');
    expect(recipe('antigravity')).toContain('--dangerously-skip-permissions --add-dir "$OUTPUT_DIR"');
    expect(recipe('antigravity')).not.toContain('--mode auto \\');
    for (const agent of ['codex', 'antigravity']) {
      expect(recipe(agent)).toContain('prompts/headless-task.md');
      expect(recipe(agent)).toContain('run-headless.mjs "$LIMIT_SECONDS"');
    }
  });
});
