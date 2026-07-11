const api = window.gimpshopAutomation;

if (!api) {
  throw new Error('window.gimpshopAutomation is not available. Open GIMPshop Web and wait for the automation bridge.');
}

if (typeof api.runOpenAiEdit !== 'function') {
  throw new Error('window.gimpshopAutomation.runOpenAiEdit is not available. Refresh the app and try again.');
}

const readiness = typeof api.getOpenAiEditStatus === 'function' ? api.getOpenAiEditStatus() : null;
if (readiness && !readiness.apiKeyPresent) {
  throw new Error('OpenAI API key is not set for this browser session. Paste a key into the AI Edit panel first.');
}

const sourceImage = window.GIMPSHOP_OPENAI_EDIT_SOURCE_IMAGE || {
  dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAG0lEQVR42mP47+Dw36Hh/38Gh/8L/v9/4PAfAF6tCzmOBOTtAAAAAElFTkSuQmCC',
  mode: 'open',
  name: 'openai-mock-source.png',
};
const defaultPayload = {
  document: { width: 1080, height: 1080, name: 'OpenAI instructed edit', dpi: 72 },
  includeImageContext: true,
  instruction: window.GIMPSHOP_OPENAI_EDIT_INSTRUCTION || 'Create a polished social proof with crisp contrast, editable headline text, and a web proof export.',
  maxRounds: 4,
  ...(sourceImage ? { sourceImage } : {}),
};
const payload = window.GIMPSHOP_OPENAI_EDIT_PAYLOAD || defaultPayload;
const result = await api.runOpenAiEdit(payload);
await new Promise((resolve) => window.setTimeout(resolve, 50));
const status = api.getStatus();
const panel = document.querySelector('[data-automation-openai-harness="ready"]');
const panelReportText = document.querySelector('[data-automation-openai-report-text="ready"]')?.value ?? '';
const panelRunSourceImageName = panel?.getAttribute('data-automation-openai-run-source-image-name') ?? null;
const commandJsons = result.executions.map((execution) => execution.agentCommandJson);
const toolNames = result.executions.map((execution) => execution.toolCall.name);
const sourceImageName = payload.sourceImage?.name ?? null;
const sourceImageVerified = sourceImageName
  ? panelRunSourceImageName === sourceImageName && panelReportText.includes('Source image: ' + sourceImageName)
  : panelRunSourceImageName === null || panelRunSourceImageName === '';

console.log(JSON.stringify({
  documentName: status.document?.name ?? null,
  hasDocument: status.hasDocument,
  imageContextIncluded: result.imageContextIncluded,
  instruction: payload.instruction,
  ok: result.toolCallCount >= 1 && sourceImageVerified && panelReportText.includes('Source: live'),
  panelReportUpdated: sourceImageVerified && panelReportText.includes('Source: live'),
  panelRunSourceImageName,
  provider: 'openai',
  readinessStatus: readiness?.status ?? null,
  responseIds: result.responseIds,
  rounds: result.rounds,
  sourceImageName,
  toolCallCount: result.toolCallCount,
  toolNames,
  commandJsons,
}, null, 2));
