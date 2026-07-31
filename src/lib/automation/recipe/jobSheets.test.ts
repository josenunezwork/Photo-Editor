import { describe, expect, it } from 'vitest';

import {
  automationJobSheetExample,
  automationJobSheetFromUnknown,
  automationJobSheetIndex,
  automationJobSheetReadme,
  automationJobSheetRun,
} from './jobSheets';

describe('automation job sheets', () => {
  it('publishes a compact local index with an example queue', () => {
    const index = automationJobSheetIndex();

    expect(index.usage.emitBundles).toContain('automation:job-sheet');
    expect(index.usage.validateGeneratedCommand).toContain('automation:validate');
    expect(index.example.jobs.map((job) => job.taskPackId)).toEqual([
      'social-launch-variant-pack',
      'thumbnail-ab-test-pack',
    ]);
  });

  it('parses compact LLM-authored job sheets', () => {
    const parsed = automationJobSheetFromUnknown({
      title: 'Client launch queue',
      description: 'A week of repetitive designer exports.',
      outDir: './client-launch-handoff',
      jobs: [
        {
          id: 'social',
          label: 'Social variants',
          taskPackId: 'social-launch-variant-pack',
          bundle: 'social-bundle',
          variables: { accent: '#14b8a6' },
          variants: [
            { index: 1, variables: { headline: 'Try It Today', suffix: 'try-it-today-teal' } },
          ],
          notes: ['Check copy before publishing.'],
        },
      ],
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.sheet).toEqual({
      title: 'Client launch queue',
      description: 'A week of repetitive designer exports.',
      outputDir: './client-launch-handoff',
      jobs: [
        {
          id: 'social',
          label: 'Social variants',
          taskPackId: 'social-launch-variant-pack',
          bundleDir: 'social-bundle',
          variables: { accent: '#14b8a6' },
          jobs: [
            { index: 1, variables: { headline: 'Try It Today', suffix: 'try-it-today-teal' } },
          ],
          notes: ['Check copy before publishing.'],
        },
      ],
    });
  });

  it('builds one validated handoff bundle per job', () => {
    const sheet = automationJobSheetExample();
    const run = automationJobSheetRun(sheet);

    expect(run.errors).toEqual([]);
    expect(run.ok).toBe(true);
    expect(run.manifest).toMatchObject({
      bundleCount: 2,
      jobCount: 2,
      title: 'Weekly launch creative queue',
    });
    expect(run.manifest.jobs.map((job) => job.bundleDir)).toEqual(['social-launch', 'thumbnail-ab']);
    expect(run.manifest.jobs.map((job) => job.validationOk)).toEqual([true, true]);
    expect(run.bundles[0]?.bundle.files.map((file) => file.path)).toEqual([
      'README.md',
      'agent-command.json',
      'handoff.json',
      'handoff.md',
      'validation.json',
    ]);
    expect(run.bundles[0]?.bundle.files.find((file) => file.path === 'agent-command.json')?.content).toContain('try-it-today-teal');
    expect(run.bundles[1]?.bundle.summary).toMatchObject({
      recipeId: 'agent-thumbnail-ab-test',
      taskPackId: 'thumbnail-ab-test-pack',
    });
  });

  it('renders a top-level queue readme for operators and agents', () => {
    const sheet = automationJobSheetExample();
    const run = automationJobSheetRun(sheet);
    const readme = automationJobSheetReadme(sheet, run);

    expect(readme).toContain('# Weekly launch creative queue');
    expect(readme).toContain('- Jobs: 2');
    expect(readme).toContain('social-launch: Social Launch Variants');
    expect(readme).toContain('data-automation-run-report="ready"');
  });

  it('rejects malformed job sheets without guessing', () => {
    expect(automationJobSheetFromUnknown([])).toEqual({
      errors: ['Automation job sheet must be an object.'],
      sheet: null,
    });

    const parsed = automationJobSheetFromUnknown({
      outputDir: '../outside',
      jobs: [
        {
          bundle: '../bad',
          variables: [],
          variants: [{ index: -1, variables: { headline: null } }],
          notes: ['ok', ''],
        },
      ],
    });

    expect(parsed.sheet).toBeNull();
    expect(parsed.errors).toContain('outputDir must be a relative folder name without .. segments.');
    expect(parsed.errors).toContain('jobs[0].id must be a non-empty string.');
    expect(parsed.errors).toContain('jobs[0].taskPackId must be a non-empty string.');
    expect(parsed.errors).toContain('jobs[0].bundleDir must be a relative folder name without .. segments.');
    expect(parsed.errors).toContain('jobs[0].variantOverrides[0].index must be a zero-based non-negative integer.');
    expect(parsed.errors).toContain('jobs[0].variantOverrides[0].variables.headline must be a string, number, or boolean.');
    expect(parsed.errors).toContain('jobs[0].notes[1] must be a non-empty string.');
    expect(parsed.errors).toContain('jobs[0].variables must be an object.');
  });

  it('reports unknown task packs and unsafe overrides before browser execution', () => {
    expect(automationJobSheetRun({
      title: 'Broken queue',
      jobs: [{ id: 'missing', taskPackId: 'missing-pack' }],
    })).toMatchObject({
      ok: false,
      errors: ['missing: unknown task pack id "missing-pack".'],
    });

    const unsafeRun = automationJobSheetRun({
      title: 'Unsafe queue',
      jobs: [
        {
          id: 'bad-color',
          taskPackId: 'social-launch-variant-pack',
          variables: { accent: 'blue' },
        },
      ],
    });

    expect(unsafeRun.ok).toBe(false);
    expect(unsafeRun.errors[0]).toContain('bad-color: Resolved automation recipe is invalid');
    expect(unsafeRun.errors[0]).toContain('steps[2].color must be a 6-digit hex color');
  });
});
