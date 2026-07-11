const api = window.gimpshopAutomation;

if (!api) {
  throw new Error('window.gimpshopAutomation is not available. Open GIMPshop Web and wait for the automation bridge.');
}

if (typeof api.runOpenAiMockSourceImageSmoke !== 'function') {
  throw new Error('window.gimpshopAutomation.runOpenAiMockSourceImageSmoke is not available. Refresh the app and try again.');
}

const readiness = typeof api.getOpenAiEditStatus === 'function' ? api.getOpenAiEditStatus() : null;
const result = await api.runOpenAiMockSourceImageSmoke();
await new Promise((resolve) => window.setTimeout(resolve, 50));
const status = api.getStatus();
const panel = document.querySelector('[data-automation-openai-harness="ready"]');
const commandJson = result.executions[0]?.agentCommandJson ?? '';
const panelReportText = document.querySelector('[data-automation-openai-report-text="ready"]')?.value ?? '';
const panelRunSourceImageName = panel?.getAttribute('data-automation-openai-run-source-image-name') ?? null;
const toolNames = result.executions.map((execution) => execution.toolCall.name);

console.log(JSON.stringify({
  commandIncludesPhotoAction: commandJson.includes('apply-photo-action') && commandJson.includes('denoise'),
  documentName: status.document?.name ?? null,
  hasDocument: status.hasDocument,
  imageContextIncluded: result.imageContextIncluded,
  ok: result.toolCallCount === 1 && panelRunSourceImageName === 'openai-mock-source.png' && panelReportText.includes('Source image: openai-mock-source.png'),
  panelReportUpdated: panelReportText.includes('Source: mock') && panelReportText.includes('Mock verification: verified'),
  panelRunSourceImageName,
  readinessStatus: readiness?.status ?? null,
  responseIds: result.responseIds,
  rounds: result.rounds,
  sourceImageName: 'openai-mock-source.png',
  toolCallCount: result.toolCallCount,
  toolNames,
}, null, 2));
