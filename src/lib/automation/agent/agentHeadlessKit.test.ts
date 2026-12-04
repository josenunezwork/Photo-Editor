import { describe, expect, it } from 'vitest';
import { HEADLESS_KIT_PATHS, HEADLESS_TASK, headlessRules } from './agentHeadlessKit';
import { automationAgentKit, automationManifestPayload } from './agentKit';

describe('headless coding-agent kit', () => {
  it('generates a whole short rules file and advertises only installed catalogue entry', () => {
    expect(Buffer.byteLength(headlessRules(false))).toBeLessThan(16_000);
    expect(Buffer.byteLength(headlessRules(true))).toBeLessThan(16_000);
    expect(headlessRules(false)).toContain('This checkout has no catalogue:prepare npm script.');
    expect(headlessRules(false)).not.toContain('npm run catalogue:prepare --');
    expect(headlessRules(true)).toContain('npm run catalogue:prepare -- --help');
    expect(headlessRules(true)).toContain('npm run catalogue:consistency -- --input DIR --out NEW_DIR');
    expect(headlessRules(true)).toContain('npm run catalogue:fix -- --report NEW_DIR/report.json --out OTHER_NEW_DIR');
    expect(automationAgentKit('2026-01-01T00:00:00.000Z', true).files.find(file => file.path === 'AGENT_RULES.md')?.content).toBe(headlessRules(true));
  });

  it('sends the catalogue agent through Prepare, held-source Method and review in order', () => {
    const rules = headlessRules(true);
    expect(rules).toContain('follow docs/manual/catalogue.md');
    expect(rules).toMatch(/Run Prepare first[\s\S]*--remove-logo \(logos: remove\)[\s\S]*--catalogue-release/);
    expect(rules).toMatch(/exact original paths held in Prepare's\s+manifest, using --sources @FILE\.json/);
    expect(rules).toMatch(/retries once from the original with the keep policy[\s\S]*native size with the original corner, inset and ink/);
    expect(rules).toMatch(/Flag those releases separately as “logo kept: removal unsafe\.” Report the\s+remaining holds/);
    expect(rules).toContain('- Optional catalogue correction');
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
