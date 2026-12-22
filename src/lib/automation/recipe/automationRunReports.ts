import { type AutomationRunResult, type AutomationBatchRunResult, type AutomationVariantRunResult } from '@/lib/automation/recipe/runtime';
import { countNoun } from '@/lib/shell/copyFormat';

export function automationRunReportMarkdown(result: AutomationRunResult): string {
  const parameters = Object.entries(result.parameters);
  const lines = [
    '# Automation Run: ' + result.recipeName,
    '',
    '- Recipe id: ' + result.recipeId,
    '- Document: ' + (result.documentName ?? 'Untitled'),
    ...(result.needsCheck ? ['- Result: ' + result.needsCheck] : []),
    '- Steps: ' + result.steps.length.toString(),
    '- Exports: ' + result.exportFiles.length.toString(),
    '- Notes: ' + result.notes.length.toString(),
    '',
    '## Steps',
    '',
  ];

  result.steps.forEach((step) => {
    lines.push((step.index + 1).toString() + '. ' + step.label);
  });

  if (parameters.length > 0) {
    lines.push('', '## Parameters', '');
    parameters.forEach(([key, value]) => lines.push('- ' + key + ': ' + value));
  }

  if (result.exportFiles.length > 0) {
    lines.push('', '## Exports', '');
    result.exportFiles.forEach((fileName) => lines.push('- ' + fileName));
  }

  if (result.notes.length > 0) {
    lines.push('', '## Operator Notes', '');
    result.notes.forEach((note) => lines.push('- ' + note));
  }

  return lines.join('\n');
}

export function automationBatchReportMarkdown(result: AutomationBatchRunResult): string {
  const parameters = result.files[0] ? Object.entries(result.files[0].result.parameters) : [];
  const lines = [
    '# Automation Batch: ' + result.recipeName,
    '',
    '- Recipe id: ' + result.recipeId,
    '- Source files: ' + result.processedFileCount.toString(),
    '- Exports: ' + result.exportFiles.length.toString(),
    '- Notes: ' + result.notes.length.toString(),
    '',
    '## Files',
    '',
  ];

  result.files.forEach((file) => {
    lines.push('- ' + file.name + ': ' + (file.result.needsCheck ? file.result.needsCheck + ' · ' : '') + countNoun(file.result.steps.length, 'step') + ', ' + countNoun(file.result.exportFiles.length, 'export'));
  });

  if (parameters.length > 0) {
    lines.push('', '## Parameters', '');
    parameters.forEach(([key, value]) => lines.push('- ' + key + ': ' + value));
  }

  if (result.exportFiles.length > 0) {
    lines.push('', '## Exports', '');
    result.exportFiles.forEach((fileName) => lines.push('- ' + fileName));
  }

  if (result.notes.length > 0) {
    lines.push('', '## Operator Notes', '');
    result.notes.forEach((note) => lines.push('- ' + note));
  }

  return lines.join('\n');
}

export function automationVariantReportMarkdown(result: AutomationVariantRunResult): string {
  const lines = [
    '# Automation Variants: ' + result.recipeName,
    '',
    '- Recipe id: ' + result.recipeId,
    '- Variants: ' + result.processedVariantCount.toString(),
    '- Exports: ' + result.exportFiles.length.toString(),
    '- Notes: ' + result.notes.length.toString(),
    '',
    '## Variants',
    '',
  ];

  result.variants.forEach((variant) => {
    lines.push('- ' + variant.name + ': ' + countNoun(variant.result.steps.length, 'step') + ', ' + countNoun(variant.result.exportFiles.length, 'export'));
  });

  lines.push('', '## Parameters', '');
  result.variants.forEach((variant) => {
    lines.push('### ' + variant.name);
    Object.entries(variant.variables).forEach(([key, value]) => lines.push('- ' + key + ': ' + value));
    lines.push('');
  });

  if (result.exportFiles.length > 0) {
    lines.push('## Exports', '');
    result.exportFiles.forEach((fileName) => lines.push('- ' + fileName));
  }

  if (result.notes.length > 0) {
    lines.push('', '## Operator Notes', '');
    result.variants.forEach((variant) => {
      variant.result.notes.forEach((note) => lines.push('- ' + variant.name + ': ' + note));
    });
  }

  return lines.join('\n').trimEnd();
}
