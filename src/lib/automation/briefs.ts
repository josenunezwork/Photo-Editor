import type { AutomationJobSheet, AutomationJobSheetJob } from './jobSheets';
import type { AutomationRecipeVariables } from './recipes';

export type AutomationCreativeBriefDeliverable = 'client-proof' | 'social' | 'thumbnail' | 'watermark';

export interface AutomationCreativeBrief {
  accent?: string;
  brand?: string;
  campaign?: string;
  client?: string;
  deliverables?: AutomationCreativeBriefDeliverable[];
  description?: string;
  headline?: string;
  headlines?: string[];
  outputDir?: string;
  proofLabel?: string;
  thumbnailTitle?: string;
  title: string;
}

export interface AutomationCreativeBriefPlan {
  sheet: AutomationJobSheet;
  summary: {
    deliverables: AutomationCreativeBriefDeliverable[];
    jobCount: number;
    title: string;
  };
  warnings: string[];
}

export interface AutomationCreativeBriefIndex {
  example: AutomationCreativeBrief;
  schema: typeof AUTOMATION_CREATIVE_BRIEF_SCHEMA;
  usage: {
    emitBundles: string;
    emitJobSheet: string;
    example: string;
    validateBrief: string;
  };
}

export const AUTOMATION_CREATIVE_BRIEF_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'GIMPshop Automation Creative Brief',
  description: 'A compact campaign or client brief that can be planned into a validated automation job sheet.',
  type: 'object',
  additionalProperties: false,
  required: ['title'],
  properties: {
    title: { type: 'string', minLength: 1 },
    description: { type: 'string', minLength: 1 },
    campaign: { type: 'string', minLength: 1 },
    client: { type: 'string', minLength: 1 },
    brand: { type: 'string', minLength: 1 },
    headline: { type: 'string', minLength: 1 },
    headlines: {
      type: 'array',
      items: { type: 'string', minLength: 1 },
    },
    thumbnailTitle: { type: 'string', minLength: 1 },
    proofLabel: { type: 'string', minLength: 1 },
    accent: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
    outputDir: { type: 'string', minLength: 1 },
    outDir: { type: 'string', minLength: 1 },
    deliverables: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'string',
        enum: ['social', 'thumbnail', 'watermark', 'client-proof'],
      },
    },
    channels: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'string',
        enum: ['social', 'socials', 'reel', 'reels', 'shorts', 'thumbnail', 'thumbnails', 'youtube', 'watermark', 'watermark-proof', 'brand', 'brand-proof', 'client-proof', 'client proof', 'proof', 'handoff'],
      },
    },
  },
} as const;

const DEFAULT_DELIVERABLES: AutomationCreativeBriefDeliverable[] = ['social', 'thumbnail', 'client-proof'];
const DELIVERABLE_ALIASES: Record<string, AutomationCreativeBriefDeliverable> = {
  brand: 'watermark',
  'brand-proof': 'watermark',
  'client proof': 'client-proof',
  'client-proof': 'client-proof',
  handoff: 'client-proof',
  proof: 'client-proof',
  reel: 'social',
  reels: 'social',
  shorts: 'social',
  social: 'social',
  socials: 'social',
  thumbnail: 'thumbnail',
  thumbnails: 'thumbnail',
  watermark: 'watermark',
  'watermark-proof': 'watermark',
  youtube: 'thumbnail',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function optionalString(value: unknown, path: string, errors: string[]): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const text = nonEmptyString(value);

  if (!text) {
    errors.push(path + ' must be a non-empty string.');
    return undefined;
  }

  return text;
}

function parseHeadlines(value: unknown, errors: string[]): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!Array.isArray(value)) {
    errors.push('headlines must be an array.');
    return undefined;
  }

  const headlines: string[] = [];

  value.forEach((item, index) => {
    const headline = nonEmptyString(item);

    if (!headline) {
      errors.push('headlines[' + index.toString() + '] must be a non-empty string.');
      return;
    }

    headlines.push(headline);
  });

  return headlines;
}

function parseDeliverables(value: unknown, errors: string[]): AutomationCreativeBriefDeliverable[] | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!Array.isArray(value)) {
    errors.push('deliverables must be an array.');
    return undefined;
  }

  const deliverables: AutomationCreativeBriefDeliverable[] = [];

  value.forEach((item, index) => {
    const raw = nonEmptyString(item);
    const normalized = raw?.toLowerCase();
    const deliverable = normalized ? DELIVERABLE_ALIASES[normalized] : undefined;

    if (!deliverable) {
      errors.push('deliverables[' + index.toString() + '] must be one of social, thumbnail, watermark, or client-proof.');
      return;
    }

    if (!deliverables.includes(deliverable)) {
      deliverables.push(deliverable);
    }
  });

  if (deliverables.length === 0) {
    errors.push('deliverables must include at least one supported deliverable.');
  }

  return deliverables;
}

function assertRelativeFolder(value: string | undefined, path: string, errors: string[]): void {
  if (!value) {
    return;
  }

  if (value.startsWith('/') || value.split(/[\\/]+/).includes('..')) {
    errors.push(path + ' must be a relative folder name without .. segments.');
  }
}

function slugify(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return slug.length > 0 ? slug : 'automation-brief';
}

function variableEntries(variables: AutomationRecipeVariables): AutomationRecipeVariables | undefined {
  return Object.keys(variables).length > 0 ? variables : undefined;
}

function briefName(brief: AutomationCreativeBrief): string {
  return brief.campaign ?? brief.title;
}

function socialJob(brief: AutomationCreativeBrief, warnings: string[]): AutomationJobSheetJob {
  const headlines = (brief.headlines && brief.headlines.length > 0 ? brief.headlines : undefined)
    ?? (brief.headline ? [brief.headline] : undefined)
    ?? [briefName(brief)];
  const jobs = headlines.slice(0, 3).map((headline, index) => ({
    index,
    variables: {
      headline,
      suffix: slugify(headline),
    },
  }));
  const variables = variableEntries({
    ...(brief.accent ? { accent: brief.accent } : {}),
  });

  if (headlines.length > 3) {
    warnings.push('Social Launch Variants uses the first 3 headlines; split extra headlines into another brief.');
  }

  return {
    bundleDir: 'social-launch',
    id: 'social-launch',
    jobs,
    label: 'Social Launch Variants',
    notes: ['Review headline line breaks and brand contrast before publishing.'],
    taskPackId: 'social-launch-variant-pack',
    ...(variables ? { variables } : {}),
  };
}

function thumbnailJob(brief: AutomationCreativeBrief): AutomationJobSheetJob {
  const title = brief.thumbnailTitle ?? brief.headline ?? briefName(brief);
  const variables = variableEntries({
    ...(brief.accent ? { accent: brief.accent } : {}),
    suffix: slugify(title) + '-thumbnail',
    title,
  });

  return {
    bundleDir: 'thumbnail-ab',
    id: 'thumbnail-ab',
    label: 'Thumbnail A/B Test',
    notes: ['Check readability at mobile thumbnail size before choosing a winner.'],
    taskPackId: 'thumbnail-ab-test-pack',
    ...(variables ? { variables } : {}),
  };
}

function watermarkJob(brief: AutomationCreativeBrief): AutomationJobSheetJob {
  const brand = brief.brand ?? brief.client ?? brief.campaign ?? brief.title;

  return {
    bundleDir: 'brand-watermark',
    id: 'brand-watermark',
    label: 'Brand Watermark Proof',
    notes: ['Replace placeholder text with the real logo before final delivery.'],
    taskPackId: 'brand-watermark-proof-pack',
    variables: {
      brand,
      suffix: slugify(brand) + '-watermark-proof',
    },
  };
}

function proofJob(brief: AutomationCreativeBrief): AutomationJobSheetJob {
  const client = brief.client ?? brief.brand ?? brief.campaign ?? brief.title;
  const label = brief.proofLabel ?? 'Round 1 Proof';

  return {
    bundleDir: 'client-proof',
    id: 'client-proof',
    label: 'Client Proof Handoff',
    notes: ['Attach the copied Run Report to the client review thread.'],
    taskPackId: 'client-proof-handoff-pack',
    variables: {
      client,
      label,
      suffix: slugify(client + '-' + label),
    },
  };
}

export function automationCreativeBriefExample(): AutomationCreativeBrief {
  return {
    accent: '#14b8a6',
    brand: 'Northstar Studio',
    campaign: 'Summer launch',
    client: 'Northstar',
    deliverables: ['social', 'thumbnail', 'watermark', 'client-proof'],
    description: 'Prepare the recurring creative queue for next week\'s launch assets.',
    headline: 'Try It Today',
    headlines: ['Try It Today', 'Early Access', 'Launch Week'],
    outputDir: './automation-handoff-queue',
    proofLabel: 'Round 1 Proof',
    thumbnailTitle: 'Design Faster',
    title: 'Northstar launch creative queue',
  };
}

export function automationCreativeBriefFromUnknown(value: unknown): { brief: AutomationCreativeBrief | null; errors: string[] } {
  const errors: string[] = [];

  if (!isRecord(value)) {
    return { brief: null, errors: ['Automation creative brief must be an object.'] };
  }

  const title = nonEmptyString(value.title);

  if (!title) {
    errors.push('title must be a non-empty string.');
  }

  const accent = optionalString(value.accent, 'accent', errors);

  if (accent && !/^#[0-9a-fA-F]{6}$/.test(accent)) {
    errors.push('accent must be a 6-digit hex color.');
  }

  const brand = optionalString(value.brand, 'brand', errors);
  const campaign = optionalString(value.campaign, 'campaign', errors);
  const client = optionalString(value.client, 'client', errors);
  const description = optionalString(value.description, 'description', errors);
  const headline = optionalString(value.headline, 'headline', errors);
  const outputDir = optionalString(value.outputDir ?? value.outDir, 'outputDir', errors);
  const proofLabel = optionalString(value.proofLabel, 'proofLabel', errors);
  const thumbnailTitle = optionalString(value.thumbnailTitle, 'thumbnailTitle', errors);
  const deliverables = parseDeliverables(value.deliverables ?? value.channels, errors);
  const headlines = parseHeadlines(value.headlines, errors);

  assertRelativeFolder(outputDir, 'outputDir', errors);

  if (errors.length > 0 || !title) {
    return { brief: null, errors };
  }

  return {
    brief: {
      ...(accent ? { accent } : {}),
      ...(brand ? { brand } : {}),
      ...(campaign ? { campaign } : {}),
      ...(client ? { client } : {}),
      ...(deliverables && deliverables.length > 0 ? { deliverables } : {}),
      ...(description ? { description } : {}),
      ...(headline ? { headline } : {}),
      ...(headlines && headlines.length > 0 ? { headlines } : {}),
      ...(outputDir ? { outputDir } : {}),
      ...(proofLabel ? { proofLabel } : {}),
      ...(thumbnailTitle ? { thumbnailTitle } : {}),
      title,
    },
    errors,
  };
}

export function automationJobSheetFromCreativeBrief(brief: AutomationCreativeBrief): AutomationCreativeBriefPlan {
  const warnings: string[] = [];
  const deliverables = brief.deliverables && brief.deliverables.length > 0 ? brief.deliverables : DEFAULT_DELIVERABLES;
  const jobs = deliverables.map((deliverable): AutomationJobSheetJob => {
    if (deliverable === 'social') {
      return socialJob(brief, warnings);
    }

    if (deliverable === 'thumbnail') {
      return thumbnailJob(brief);
    }

    if (deliverable === 'watermark') {
      return watermarkJob(brief);
    }

    return proofJob(brief);
  });
  const sheet: AutomationJobSheet = {
    ...(brief.description ? { description: brief.description } : {}),
    jobs,
    ...(brief.outputDir ? { outputDir: brief.outputDir } : {}),
    title: brief.title,
  };

  return {
    sheet,
    summary: {
      deliverables: [...deliverables],
      jobCount: jobs.length,
      title: brief.title,
    },
    warnings,
  };
}

export function automationCreativeBriefIndex(): AutomationCreativeBriefIndex {
  return {
    example: automationCreativeBriefExample(),
    schema: AUTOMATION_CREATIVE_BRIEF_SCHEMA,
    usage: {
      emitBundles: 'npm run automation:brief -- --config ./creative-brief.json --bundle-dir ./automation-handoff-queue',
      emitJobSheet: 'npm run automation:brief -- --config ./creative-brief.json --out ./automation-job-sheet.json',
      example: 'npm run automation:brief -- --example',
      validateBrief: 'npm run automation:validate -- --brief ./creative-brief.json',
    },
  };
}
