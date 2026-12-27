/**
 * The agent playbook, rendered as Markdown prompt copy.
 */

import { APP_NAME } from '@/lib/brand';
import { AUTOMATION_AGENT_COMMAND_SCHEMA } from './agentCommandSchema';
import { AUTOMATION_BROWSER_GLOBAL, AUTOMATION_COMMAND_EVENT, AUTOMATION_REPORT_EVENT, AUTOMATION_RESULT_EVENT } from './bridge';
import { AUTOMATION_DESIGNER_LOOP_TASK_PACKS } from './designerLoopTaskPacks';
import { BUILT_IN_AUTOMATION_RECIPES } from './builtInRecipes';

export function automationAgentPlaybookMarkdown(): string {
  return [
    '# ' + APP_NAME + ' Automation Agent Playbook',
    '',
    'Use this playbook when an LLM or browser agent needs to run repeatable designer loops in ' + APP_NAME + '.',
    '',
    '## Choose the transport',
    '',
    '1. Prefer ' + AUTOMATION_BROWSER_GLOBAL + ' when the page exposes it.',
    '2. If page globals are hidden, dispatch ' + AUTOMATION_COMMAND_EVENT + ' and listen for ' + AUTOMATION_RESULT_EVENT + ' plus ' + AUTOMATION_REPORT_EVENT + '.',
    '3. If globals and events are unavailable, use the visible fallback: fill the textarea labeled Automation agent command inside data-automation-agent-command="ready", then click Run Agent Command.',
    '',
    '## Required preflight',
    '',
    '- Run get-status first. If hasDocument is false and the source is an image, use open-image-data-url or run-openai-mock-edit payload.sourceImage; for blank-canvas work, use create-blank-document with the required width, height, optional name, and optional dpi before mutating pixels, running recipes, or exporting.',
    '- Use run-openai-mock-edit for deterministic browser proof without a provider key. For external provider work, download the manifest and use the Node CLI handoff; browser command JSON never contains provider credentials.',
    '- Validate every generated recipe before running it.',
    '- Prefer editable steps: apply-photo-action for real image edits, look presets, text layers, style presets, foreground/background colors, canvas resize, fit-to-window, and export.',
    '- In tool-calling sessions, use gimpshop.apply_photo_action for one-step image cleanup or stylization before generating a full custom recipe.',
    '- For the broader live editor surface, call list-editor-commands, preview-editor-command, then run-editor-command. Semantic ids stay stable across dynamic Show/Hide and Undo/Redo labels; disabled reasons reflect current state.',
    '- Do not set confirmed unless the user approved the destructive or external side effect. Set allowUi only when a human is present to finish the visible dialog. When preview-editor-command reports a parameters schema, send every declared parameter without a default instead (any that is optional or has a default may be left out) and the command completes without a dialog; parameters never replace confirmed.',
    '- A parameterized editor command reports completed only with a document revision receipt and an observed document change. An unverified result proves no completion; never count it as a successful step or automatically retry an uncertain side effect.',
    '- The main thing in a photo as a whole, or all behind it, is editor.select.subject. To change one other place, or one part of a thing, run editor.select.photo-map with picture true: it numbers the parts. One thing in light and shadow often has several numbers: name them all. Then run editor.select.parts with a sum such as 12 + 13 - 4 and picture true, look at what is selected, and run the edit itself. A shadow, a glow or a patch of light has no sharp edge: end the sum with grow and soft, each a hundredth of the photo\'s width, such as grow 25, soft 25. Never guess pixel coordinates.',
    '- Use operator-note for human-only work such as file choice, logo replacement, masking judgement, or client approval.',
    '- Use recipe.parameters and {{parameterId}} placeholders for loops across headlines, colors, suffixes, client names, and proof copy.',
    '- For campaign or client intake, prefer get-creative-brief-example and plan-creative-brief before hand-authoring a job sheet.',
    '- Prefer list-task-packs, get-task-pack-command, and run-task-pack-by-id when the user asks for a common social, thumbnail, brand proof, or client handoff loop.',
    '',
    '## Visible fallback command shape',
    '',
    '- Schema: ' + AUTOMATION_AGENT_COMMAND_SCHEMA.title + '.',
    '- Supported commands: list-recipes, list-task-packs, get-creative-brief-example, plan-creative-brief, get-manifest, get-prompt, get-status, list-editor-commands, preview-editor-command, run-editor-command, get-task-pack-command, run-openai-mock-edit, create-blank-document, open-image-data-url, create-and-run-recipe-json, create-and-run-recipe-json-variants, validate-recipe, import-recipe-json, delete-custom-recipe, run-recipe-by-id, run-recipe-json, run-ai-treatment-artifact, run-recipe-variants-by-id, run-recipe-json-variants, run-project-batch, run-task-pack-by-id.',
    '- Run get-status before mutating commands to confirm hasDocument, canRunRecipes, activeLayer, selection, history, viewport, and recipe counts.',
    '- Use run-openai-mock-edit for no-key proof of arbitrary image-edit instructions through the visible command inbox. Include payload.sourceImage when the edit starts from a PNG/JPEG/WebP data URL or payload.document when the session needs a known blank canvas first. Use the external Node CLI handoff for live provider runs.',
    '- Use create-and-run-recipe-json or create-and-run-recipe-json-variants when the session needs a known canvas size and a generated recipe in one atomic visible command.',
    '- Use open-image-data-url when a local script has already embedded the source PNG/JPEG/WebP data URL and a later command will apply the edit.',
    '- Use run-task-pack-by-id when a shipped designer loop task pack already matches the task.',
    '- Use create-blank-document when the session only needs a known canvas size before later commands.',
    '- Use run-recipe-by-id or run-recipe-json for one parameter set, and run-recipe-variants-by-id or run-recipe-json-variants for a queue of named jobs.',
    '- Use run-ai-treatment-artifact only for a serialized AI Treatment plan. It is a low-level, fingerprint- and grammar-verified deterministic plan replay; it does not prove canary review, approval, project revision, or target identity. The caller must establish review and target authority externally; do not synthesize this command in place of normal recipe planning.',
    '- Use run-project-batch with a saved Library project id and a generated recipe when the same recipe should run across every project document.',
    '- Read-only commands write data-automation-agent-command-result="ready" with machine-readable text.',
    '',
    '## Report contract',
    '',
    '- Every successful panel, API, or event run should produce a Run Report.',
    '- The visible report card exposes data-automation-run-report="ready", data-automation-run-report-sources, and data-automation-run-report-exports.',
    '- Reports record the recipe id, document/source count, executed steps, exports, resolved parameters, and operator notes.',
    '- Copy or download the report before continuing a multi-step design handoff.',
    '',
    '## Built-in recipe ids',
    '',
    BUILT_IN_AUTOMATION_RECIPES.map((recipe) => '- ' + recipe.id + ': ' + recipe.name).join('\n'),
    '',
    '## Designer loop task packs',
    '',
    AUTOMATION_DESIGNER_LOOP_TASK_PACKS.map((pack) => '- ' + pack.id + ': ' + pack.title + ' - ' + pack.task).join('\n'),
  ].join('\n');
}
