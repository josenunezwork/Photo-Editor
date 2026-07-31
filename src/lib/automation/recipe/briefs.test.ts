import { describe, expect, it } from 'vitest';

import {
  automationCreativeBriefExample,
  automationCreativeBriefFromUnknown,
  automationCreativeBriefIndex,
  automationJobSheetFromCreativeBrief,
} from './briefs';
import { validateAutomationBriefText, validateAutomationJobSheetText } from './validation';

describe('automation creative brief planner', () => {
  it('publishes a compact schema and local commands for LLM-authored briefs', () => {
    const index = automationCreativeBriefIndex();

    expect(index.schema.title).toBe('GIMPshop Automation Creative Brief');
    expect(index.example.deliverables).toEqual(['social', 'thumbnail', 'watermark', 'client-proof']);
    expect(index.usage.example).toContain('automation:brief');
    expect(index.usage.emitJobSheet).toContain('--out ./automation-job-sheet.json');
    expect(index.usage.emitBundles).toContain('--bundle-dir ./automation-handoff-queue');
    expect(index.usage.validateBrief).toContain('--brief ./creative-brief.json');
  });

  it('parses aliases and plans them into a runnable automation job sheet', () => {
    const parsed = automationCreativeBriefFromUnknown({
      accent: '#14b8a6',
      brand: 'Northstar Studio',
      campaign: 'Summer launch',
      channels: ['socials', 'youtube', 'brand-proof', 'handoff'],
      client: 'Northstar',
      headline: 'Try It Today',
      headlines: ['Try It Today', 'Early Access', 'Launch Week'],
      outDir: './weekly-queue',
      proofLabel: 'Round 2 Proof',
      thumbnailTitle: 'Design Faster',
      title: 'Northstar launch queue',
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.brief).toMatchObject({
      deliverables: ['social', 'thumbnail', 'watermark', 'client-proof'],
      outputDir: './weekly-queue',
    });

    if (!parsed.brief) {
      throw new Error('Expected creative brief to parse.');
    }

    const plan = automationJobSheetFromCreativeBrief(parsed.brief);

    expect(plan.warnings).toEqual([]);
    expect(plan.summary).toEqual({
      deliverables: ['social', 'thumbnail', 'watermark', 'client-proof'],
      jobCount: 4,
      title: 'Northstar launch queue',
    });
    expect(plan.sheet.jobs.map((job) => job.taskPackId)).toEqual([
      'social-launch-variant-pack',
      'thumbnail-ab-test-pack',
      'brand-watermark-proof-pack',
      'client-proof-handoff-pack',
    ]);
    expect(plan.sheet.jobs[0]?.jobs?.map((job) => job.variables.headline)).toEqual([
      'Try It Today',
      'Early Access',
      'Launch Week',
    ]);
    expect(plan.sheet.jobs[1]?.variables).toMatchObject({
      accent: '#14b8a6',
      suffix: 'design-faster-thumbnail',
      title: 'Design Faster',
    });
    expect(plan.sheet.jobs[2]?.variables).toMatchObject({
      brand: 'Northstar Studio',
      suffix: 'northstar-studio-watermark-proof',
    });
    expect(plan.sheet.jobs[3]?.variables).toMatchObject({
      client: 'Northstar',
      label: 'Round 2 Proof',
      suffix: 'northstar-round-2-proof',
    });
    expect(validateAutomationJobSheetText(JSON.stringify(plan.sheet))).toMatchObject({
      bundleCount: 4,
      jobCount: 4,
      ok: true,
    });
  });

  it('uses designer-friendly defaults when the brief is sparse', () => {
    const plan = automationJobSheetFromCreativeBrief({ title: 'Weekly content push' });

    expect(plan.summary.deliverables).toEqual(['social', 'thumbnail', 'client-proof']);
    expect(plan.sheet.jobs.map((job) => job.id)).toEqual(['social-launch', 'thumbnail-ab', 'client-proof']);
    expect(plan.sheet.jobs[0]?.jobs?.[0]?.variables.headline).toBe('Weekly content push');
    expect(validateAutomationBriefText(JSON.stringify({ title: 'Weekly content push' }))).toMatchObject({
      bundleCount: 3,
      jobCount: 3,
      ok: true,
      warningCount: 0,
    });
  });

  it('warns when a social brief has more headlines than the shipped task pack supports', () => {
    const plan = automationJobSheetFromCreativeBrief({
      deliverables: ['social'],
      headlines: ['One', 'Two', 'Three', 'Four'],
      title: 'Overflow launch',
    });

    expect(plan.warnings).toEqual(['Social Launch Variants uses the first 3 headlines; split extra headlines into another brief.']);
    expect(plan.sheet.jobs[0]?.jobs?.map((job) => job.variables.headline)).toEqual(['One', 'Two', 'Three']);
  });

  it('reports invalid briefs without guessing', () => {
    expect(automationCreativeBriefFromUnknown([])).toEqual({
      brief: null,
      errors: ['Automation creative brief must be an object.'],
    });

    const parsed = automationCreativeBriefFromUnknown({
      accent: 'blue',
      deliverables: ['poster'],
      headlines: ['ok', ''],
      outputDir: '../outside',
      title: '',
    });

    expect(parsed.brief).toBeNull();
    expect(parsed.errors).toContain('title must be a non-empty string.');
    expect(parsed.errors).toContain('accent must be a 6-digit hex color.');
    expect(parsed.errors).toContain('deliverables[0] must be one of social, thumbnail, watermark, or client-proof.');
    expect(parsed.errors).toContain('deliverables must include at least one supported deliverable.');
    expect(parsed.errors).toContain('headlines[1] must be a non-empty string.');
    expect(parsed.errors).toContain('outputDir must be a relative folder name without .. segments.');
    expect(validateAutomationBriefText('{nope')).toMatchObject({
      ok: false,
      summary: 'Automation creative brief JSON is invalid.',
    });
  });

  it('keeps the shipped example brief runnable', () => {
    expect(validateAutomationBriefText(JSON.stringify(automationCreativeBriefExample()))).toEqual({
      bundleCount: 4,
      errors: [],
      jobCount: 4,
      ok: true,
      summary: 'Automation creative brief is valid and plans into a runnable job sheet.',
      warningCount: 0,
    });
  });
});
