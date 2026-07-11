const api = window.gimpshopAutomation;

if (!api) {
  throw new Error('window.gimpshopAutomation is not available. Open GIMPshop Web and wait for the automation bridge.');
}

if (typeof api.runOpenAiMockSmoke !== 'function') {
  throw new Error('window.gimpshopAutomation.runOpenAiMockSmoke is not available. Refresh the app and try again.');
}

const readiness = typeof api.getOpenAiEditStatus === 'function' ? api.getOpenAiEditStatus() : null;
const result = await api.runOpenAiMockSmoke();
await new Promise((resolve) => window.setTimeout(resolve, 50));
const status = api.getStatus();
const commandJson = result.executions[0]?.agentCommandJson ?? '';
const panelReportText = document.querySelector('[data-automation-openai-report-text="ready"]')?.value ?? '';
const toolNames = result.executions.map((execution) => execution.toolCall.name);

console.log(JSON.stringify({
  commandIncludesPhotoAction: commandJson.includes('apply-photo-action') && commandJson.includes('denoise'),
  documentName: status.document?.name ?? null,
  hasDocument: status.hasDocument,
  imageContextIncluded: result.imageContextIncluded,
  ok: result.toolCallCount === 1 && toolNames.includes('gimpshop_apply_photo_action') && commandJson.includes('apply-photo-action'),
  panelReportUpdated: panelReportText.includes('Source: mock') && panelReportText.includes('Mock verification: verified'),
  readinessStatus: readiness?.status ?? null,
  responseIds: result.responseIds,
  rounds: result.rounds,
  toolCallCount: result.toolCallCount,
  toolNames,
}, null, 2));
