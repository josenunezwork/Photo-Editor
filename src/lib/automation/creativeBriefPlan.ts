import {
  automationCreativeBriefFromUnknown,
  automationJobSheetFromCreativeBrief,
  type AutomationCreativeBrief,
  type AutomationCreativeBriefPlan,
} from './briefs';
import { automationJobSheetRun, type AutomationJobSheetRun } from './jobSheets';
import type { AutomationJobSheet } from './jobSheets';

export interface AutomationCreativeBriefAgentPlan {
  brief: AutomationCreativeBrief;
  firstCommandJson: string | null;
  jobSheet: AutomationJobSheet;
  jobSheetJson: string;
  plan: AutomationCreativeBriefPlan;
  run: AutomationJobSheetRun;
  summary: {
    bundleCount: number;
    deliverables: AutomationCreativeBriefPlan['summary']['deliverables'];
    jobCount: number;
    title: string;
    warningCount: number;
  };
  warnings: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function automationCreativeBriefInputFromUnknown(value: unknown): { brief: AutomationCreativeBrief | null; errors: string[] } {
  let source = value;

  if (typeof source === 'string') {
    try {
      source = JSON.parse(source) as unknown;
    } catch (error) {
      return {
        brief: null,
        errors: [error instanceof Error ? error.message : 'Creative brief JSON could not be parsed.'],
      };
    }
  }

  if (isRecord(source) && source.brief !== undefined) {
    source = source.brief;
  }

  return automationCreativeBriefFromUnknown(source);
}

export function automationCreativeBriefAgentPlan(brief: AutomationCreativeBrief): AutomationCreativeBriefAgentPlan {
  const plan = automationJobSheetFromCreativeBrief(brief);
  const run = automationJobSheetRun(plan.sheet);
  const firstCommandFile = run.bundles[0]?.bundle.files.find((file) => file.path === 'agent-command.json');

  return {
    brief,
    firstCommandJson: firstCommandFile?.content ?? null,
    jobSheet: plan.sheet,
    jobSheetJson: JSON.stringify(plan.sheet, null, 2),
    plan,
    run,
    summary: {
      bundleCount: run.manifest.bundleCount,
      deliverables: plan.summary.deliverables,
      jobCount: run.manifest.jobCount,
      title: plan.summary.title,
      warningCount: plan.warnings.length,
    },
    warnings: plan.warnings,
  };
}

export function automationCreativeBriefAgentPlanFromUnknown(value: unknown): { errors: string[]; result: AutomationCreativeBriefAgentPlan | null } {
  const parsed = automationCreativeBriefInputFromUnknown(value);

  if (!parsed.brief) {
    return { errors: parsed.errors, result: null };
  }

  const result = automationCreativeBriefAgentPlan(parsed.brief);

  return result.run.ok ? { errors: [], result } : { errors: result.run.errors, result: null };
}
