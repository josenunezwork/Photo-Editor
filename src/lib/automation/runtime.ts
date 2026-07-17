import type { CanvasActionOutcome, CanvasActions, ExportRequest, SizeRequest } from '@/ui/canvas/CanvasActionsContext';

import { errorMessage } from '@/lib/errors';
import { exportExtension } from '@/lib/export/encode';
import { ensureReadPermission } from '@/lib/fsAccess';
import { projectDocumentToFile } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';

import {
  bindAutomationRecipeParameters,
  automationRecipeStepLabel,
  AUTOMATION_PHOTO_ACTIONS,
  type AutomationRecipe,
  type AutomationRecipeStep,
  type AutomationRecipeVariables,
  type AutomationVariantJob,
  type AutomationTextLayerStep,
  type AutomationPhotoActionId,
  type AutomationPhotoActionMethod,
} from './recipes';

export interface AutomationEditorAdapter {
  addTextLayer: (request: AutomationTextLayerStep) => void;
  applyLayerStylePreset: (presetId: string) => void;
  applyLookPreset: (presetId: string) => void;
  applyTextStylePreset: (presetId: string) => void;
  getDocumentName: () => string | null;
  hasDocument: () => boolean;
  setBackgroundColor: (color: string) => void;
  setForegroundColor: (color: string) => void;
}

type AutomationPhotoActionAdapter = Partial<Pick<CanvasActions, AutomationPhotoActionMethod>>;

export interface AutomationActionsAdapter extends AutomationPhotoActionAdapter {
  exportComposite: (request: ExportRequest) => Promise<void>;
  fitToWindow: () => void;
  openImageFile: (file: File, mode?: 'open' | 'place') => Promise<void>;
  resizeCanvas: (request: SizeRequest) => void;
  showToast?: CanvasActions['showToast'];
}

export interface AutomationRuntime {
  actions: AutomationActionsAdapter | null;
  editor: AutomationEditorAdapter;
}

export interface AutomationExportArtifact {
  background?: ExportRequest['background'];
  fileName: string;
  format: ExportRequest['format'];
  quality: number;
  scale: number;
}

export interface AutomationStepRunResult {
  artifact?: AutomationExportArtifact;
  index: number;
  label: string;
  note?: string;
  outcome?: CanvasActionOutcome;
  status: 'ran' | 'noted';
  type: AutomationRecipeStep['type'];
}

export interface AutomationRunResult {
  documentName: string | null;
  exportFiles: string[];
  notes: string[];
  parameters: Record<string, string>;
  recipeId: string;
  recipeName: string;
  steps: AutomationStepRunResult[];
}

export interface AutomationBatchRunResult {
  exportFiles: string[];
  files: Array<{ name: string; result: AutomationRunResult }>;
  notes: string[];
  processedFileCount: number;
  recipeId: string;
  recipeName: string;
}

export interface AutomationVariantRunResult {
  exportFiles: string[];
  notes: string[];
  processedVariantCount: number;
  recipeId: string;
  recipeName: string;
  variants: Array<{ name: string; result: AutomationRunResult; variables: Record<string, string> }>;
}

function automationPhotoActionDefinition(actionId: AutomationPhotoActionId): (typeof AUTOMATION_PHOTO_ACTIONS)[number] {
  const action = AUTOMATION_PHOTO_ACTIONS.find((candidate) => candidate.id === actionId);

  if (!action) {
    throw new Error('Unsupported photo action: ' + actionId);
  }

  return action;
}

async function runAutomationPhotoAction(actionId: AutomationPhotoActionId, runtime: AutomationRuntime): Promise<CanvasActionOutcome> {
  if (!runtime.actions) {
    throw new Error('Canvas actions are not ready.');
  }

  const action = automationPhotoActionDefinition(actionId);
  const runAction = runtime.actions[action.method];

  if (typeof runAction !== 'function') {
    throw new Error('Photo action is not ready: ' + action.label);
  }

  const outcome = await runAction();

  const revisionDidNotChange = outcome.sideEffect === 'document'
    && typeof outcome.documentRevisionBefore === 'number'
    && typeof outcome.documentRevisionAfter === 'number'
    && outcome.documentRevisionBefore === outcome.documentRevisionAfter;

  if (outcome.status !== 'applied' || revisionDidNotChange) {
    throw new Error(outcome.reason ?? (action.label + ' did not change the editor.'));
  }

  return outcome;
}

export function automationExportFileName(documentName: string, suffix: string, format: string): string {
  const base = documentName.trim().replace(/\.(?:png|jpe?g|webp|gimpshop)$/i, '') || 'Untitled';
  const cleanSuffix = suffix.trim().replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'automation';

  return base + '-' + cleanSuffix + '.' + format;
}

async function runAutomationStep(
  step: AutomationRecipeStep,
  index: number,
  runtime: AutomationRuntime,
): Promise<AutomationStepRunResult> {
  let outcome: CanvasActionOutcome | undefined;

  if (step.type === 'apply-look-preset') {
    runtime.editor.applyLookPreset(step.presetId);
  } else if (step.type === 'apply-photo-action') {
    outcome = await runAutomationPhotoAction(step.action, runtime);
  } else if (step.type === 'apply-layer-style-preset') {
    runtime.editor.applyLayerStylePreset(step.presetId);
  } else if (step.type === 'apply-text-style-preset') {
    runtime.editor.applyTextStylePreset(step.presetId);
  } else if (step.type === 'add-text-layer') {
    runtime.editor.addTextLayer({
      align: step.text.align,
      bold: step.text.bold,
      color: step.text.color,
      content: step.text.content,
      fontSize: step.text.fontSize,
      italic: step.text.italic,
      name: step.text.name,
      position: step.text.position,
    });
  } else if (step.type === 'set-foreground-color') {
    runtime.editor.setForegroundColor(step.color);
  } else if (step.type === 'set-background-color') {
    runtime.editor.setBackgroundColor(step.color);
  } else if (step.type === 'resize-canvas') {
    if (!runtime.actions) {
      throw new Error('Canvas actions are not ready.');
    }
    runtime.actions.resizeCanvas({ width: step.width, height: step.height, anchor: step.anchor });
  } else if (step.type === 'fit-to-window') {
    if (!runtime.actions) {
      throw new Error('Canvas actions are not ready.');
    }
    runtime.actions.fitToWindow();
  } else if (step.type === 'export') {
    if (!runtime.actions) {
      throw new Error('Canvas actions are not ready.');
    }

    const documentName = runtime.editor.getDocumentName();

    if (!documentName) {
      throw new Error('Open or create a document before running export steps.');
    }

    const format = step.export.format;

    const artifact: AutomationExportArtifact = {
      background: step.export.background,
      fileName: automationExportFileName(documentName, step.export.fileSuffix, exportExtension(format)),
      format,
      quality: step.export.quality ?? 0.92,
      scale: step.export.scale ?? 1,
    };

    await runtime.actions.exportComposite({
      background: step.export.background,
      fileName: artifact.fileName,
      format,
      quality: artifact.quality,
      scale: artifact.scale,
    });

    return {
      artifact,
      index,
      label: automationRecipeStepLabel(step),
      status: 'ran',
      type: step.type,
    };
  } else {
    runtime.actions?.showToast?.(step.note, 'info');

    return {
      index,
      label: automationRecipeStepLabel(step),
      note: step.note,
      status: 'noted',
      type: step.type,
    };
  }

  return {
    index,
    label: automationRecipeStepLabel(step),
    ...(outcome ? { outcome } : {}),
    status: 'ran',
    type: step.type,
  };
}

export async function runAutomationRecipe(
  recipe: AutomationRecipe,
  runtime: AutomationRuntime,
  variables: AutomationRecipeVariables = {},
): Promise<AutomationRunResult> {
  const binding = bindAutomationRecipeParameters(recipe, variables);
  const runnableRecipe = binding.recipe;

  if (!runtime.editor.hasDocument()) {
    throw new Error('Open or create a document before running an automation recipe.');
  }

  const documentName = runtime.editor.getDocumentName();
  const steps: AutomationStepRunResult[] = [];

  for (const [index, step] of runnableRecipe.steps.entries()) {
    steps.push(await runAutomationStep(step, index, runtime));
  }

  return {
    documentName,
    exportFiles: steps.flatMap((step) => step.artifact ? [step.artifact.fileName] : []),
    notes: steps.flatMap((step) => step.note ? [step.note] : []),
    parameters: binding.variables,
    recipeId: runnableRecipe.id,
    recipeName: runnableRecipe.name,
    steps,
  };
}

export async function runAutomationBatch(
  recipe: AutomationRecipe,
  files: readonly File[],
  runtime: AutomationRuntime,
  variables: AutomationRecipeVariables = {},
): Promise<AutomationBatchRunResult> {
  if (!runtime.actions) {
    throw new Error('Canvas actions are not ready.');
  }

  if (files.length === 0) {
    throw new Error('Choose batch source images before running a batch.');
  }

  const results: AutomationBatchRunResult['files'] = [];

  for (const file of files) {
    await runtime.actions.openImageFile(file, 'open');
    results.push({ name: file.name, result: await runAutomationRecipe(recipe, runtime, variables) });
  }

  return {
    exportFiles: results.flatMap((file) => file.result.exportFiles),
    files: results,
    notes: results.flatMap((file) => file.result.notes),
    processedFileCount: results.length,
    recipeId: recipe.id,
    recipeName: recipe.name,
  };
}

/**
 * One project document ref that could not be turned into a batch input, paired
 * with a human-readable reason. Collected per-ref (never thrown mid-loop) so a
 * project batch can still run over the documents that *did* materialize while
 * surfacing exactly what was skipped.
 */
export interface ProjectDocumentMaterializationError {
  documentId: string;
  message: string;
  title: string;
}

export interface ProjectDocumentMaterialization {
  errors: ProjectDocumentMaterializationError[];
  files: File[];
}

/**
 * Injectable seams so the browser-only handle re-grant and snapshot PNG
 * reconstruction can be exercised in the Node vitest env. Both default to the
 * real File System Access ({@link ensureReadPermission}) and library
 * ({@link projectDocumentToFile}) implementations.
 */
export interface ProjectDocumentMaterializationDeps {
  ensureReadPermission?: (handle: FileSystemFileHandle) => Promise<boolean>;
  loadSnapshotFile?: (ref: LibraryDocumentRef) => Promise<File | null>;
}

/**
 * Materialize a project's document refs into batch-ready {@link File}s, in the
 * project's own document order. Handle-backed refs re-open losslessly via
 * `getFile()` (after a read-permission re-grant); snapshot-backed refs are
 * reconstructed as flattened PNGs via {@link projectDocumentToFile}. Any ref
 * that cannot be opened — revoked handle, evicted snapshot — is collected into
 * `errors` rather than aborting the whole batch.
 */
export async function materializeProjectDocuments(
  documents: readonly LibraryDocumentRef[],
  deps: ProjectDocumentMaterializationDeps = {},
): Promise<ProjectDocumentMaterialization> {
  const ensurePermission = deps.ensureReadPermission ?? ensureReadPermission;
  const loadSnapshot = deps.loadSnapshotFile ?? projectDocumentToFile;
  const files: File[] = [];
  const errors: ProjectDocumentMaterializationError[] = [];

  for (const ref of documents) {
    try {
      if (ref.source.kind === 'handle') {
        const granted = await ensurePermission(ref.source.handle);

        if (!granted) {
          errors.push({ documentId: ref.id, message: 'Read permission was denied for "' + ref.title + '".', title: ref.title });
          continue;
        }

        files.push(await ref.source.handle.getFile());
      } else {
        const file = await loadSnapshot(ref);

        if (!file) {
          errors.push({ documentId: ref.id, message: 'Could not reconstruct the saved snapshot for "' + ref.title + '".', title: ref.title });
          continue;
        }

        files.push(file);
      }
    } catch (error) {
      errors.push({ documentId: ref.id, message: errorMessage(error, 'Could not open "' + ref.title + '".'), title: ref.title });
    }
  }

  return { errors, files };
}

export interface AutomationProjectBatchRunResult {
  materialization: ProjectDocumentMaterialization;
  result: AutomationBatchRunResult;
}

/**
 * Materialize a project's documents (see {@link materializeProjectDocuments})
 * and run one recipe across them through the UNCHANGED {@link runAutomationBatch}
 * path. Throws when nothing could be materialized so callers can surface the
 * first skip reason; otherwise returns the batch report alongside the per-ref
 * skip list. This is the shared handler behind both the AutomationPanel
 * "Project documents" batch source and the `gimpshop.run_project_batch` agent
 * tool.
 */
export async function runAutomationProjectBatch(
  recipe: AutomationRecipe,
  documents: readonly LibraryDocumentRef[],
  runtime: AutomationRuntime,
  variables: AutomationRecipeVariables = {},
  deps: ProjectDocumentMaterializationDeps = {},
): Promise<AutomationProjectBatchRunResult> {
  const materialization = await materializeProjectDocuments(documents, deps);

  if (materialization.files.length === 0) {
    throw new Error(
      materialization.errors[0]?.message ?? 'This project has no documents to run a batch over.',
    );
  }

  const result = await runAutomationBatch(recipe, materialization.files, runtime, variables);

  return { materialization, result };
}

export async function runAutomationVariantQueue(
  recipe: AutomationRecipe,
  jobs: readonly AutomationVariantJob[],
  runtime: AutomationRuntime,
): Promise<AutomationVariantRunResult> {
  if (jobs.length === 0) {
    throw new Error('Add at least one variant before running a variant queue.');
  }

  const variants: AutomationVariantRunResult['variants'] = [];

  for (const [index, job] of jobs.entries()) {
    const result = await runAutomationRecipe(recipe, runtime, job.variables);
    const name = job.name ?? 'Variant ' + (index + 1).toString();

    variants.push({ name, result, variables: result.parameters });
  }

  return {
    exportFiles: variants.flatMap((variant) => variant.result.exportFiles),
    notes: variants.flatMap((variant) => variant.result.notes),
    processedVariantCount: variants.length,
    recipeId: recipe.id,
    recipeName: recipe.name,
    variants,
  };
}

export function automationRunReportMarkdown(result: AutomationRunResult): string {
  const parameters = Object.entries(result.parameters);
  const lines = [
    '# Automation Run: ' + result.recipeName,
    '',
    '- Recipe id: ' + result.recipeId,
    '- Document: ' + (result.documentName ?? 'Untitled'),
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
    lines.push('- ' + file.name + ': ' + file.result.steps.length.toString() + ' steps, ' + file.result.exportFiles.length.toString() + ' exports');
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
    lines.push('- ' + variant.name + ': ' + variant.result.steps.length.toString() + ' steps, ' + variant.result.exportFiles.length.toString() + ' exports');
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
