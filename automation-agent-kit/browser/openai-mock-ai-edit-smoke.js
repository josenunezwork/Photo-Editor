// Wait for the bridge's DOM readiness marker instead of sleeping. It is the
// last write of a successful bridge installation, and it is observable even
// when page globals are hidden from the agent.
async function waitForAutomationBridgeRoot(timeoutMs) {
  const budgetMs = timeoutMs || 15000;
  const isReady = () => document.documentElement.getAttribute('data-gimpshop-automation') === 'ready';

  if (isReady()) {
    return true;
  }

  return new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      if (!isReady()) {
        return;
      }

      window.clearTimeout(timer);
      observer.disconnect();
      resolve(true);
    });
    const timer = window.setTimeout(() => {
      observer.disconnect();
      reject(new Error('The Creative Gates automation bridge did not report data-gimpshop-automation="ready" within ' + budgetMs + 'ms. Open Creative Gates and try again.'));
    }, budgetMs);

    observer.observe(document.documentElement, {
      attributeFilter: ['data-gimpshop-automation'],
      attributes: true,
    });
  });
}

// Wait for the automation bridge instead of sleeping. The bridge installs
// window.gimpshopAutomation first and marks the document root with
// data-gimpshop-automation="ready" last, so that attribute mutation is the
// completion signal. Resolves immediately when the bridge is already up.
async function waitForGimpshopAutomation(options) {
  const settings = options || {};
  const methods = settings.methods || [];
  const timeoutMs = settings.timeoutMs || 15000;
  const missingMethods = (api) => methods.filter((name) => typeof api[name] !== 'function');
  const readyApi = () => {
    const api = window.gimpshopAutomation;

    if (!api) {
      return null;
    }

    if (document.documentElement.getAttribute('data-gimpshop-automation') !== 'ready') {
      return null;
    }

    return missingMethods(api).length === 0 ? api : null;
  };
  const immediate = readyApi();

  if (immediate) {
    return immediate;
  }

  return new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      const api = readyApi();

      if (!api) {
        return;
      }

      window.clearTimeout(timer);
      observer.disconnect();
      resolve(api);
    });
    const timer = window.setTimeout(() => {
      observer.disconnect();

      const api = window.gimpshopAutomation;

      reject(new Error(api
        ? 'window.gimpshopAutomation is missing required methods after ' + timeoutMs + 'ms: ' + missingMethods(api).join(', ') + '. Refresh Creative Gates and try again.'
        : 'window.gimpshopAutomation was not installed within ' + timeoutMs + 'ms. Open Creative Gates, or fall back to dom-event-plan-creative-brief.js.'));
    }, timeoutMs);

    observer.observe(document.documentElement, {
      attributeFilter: ['data-gimpshop-automation'],
      attributes: true,
    });
  });
}

const api = await waitForGimpshopAutomation({ methods: ['getStatus', 'runOpenAiMockSmoke'] });

// The resolved value is the whole contract: result.browserRun carries the
// run source, image-context source, and mock verification verdict that used
// to require scraping the Automation panel after a fixed delay.
const result = await api.runOpenAiMockSmoke();
const run = result.browserRun;
const status = api.getStatus();
const commandJson = result.executions[0]?.agentCommandJson ?? '';
const toolNames = result.executions.map((execution) => execution.toolCall.name);
// The mocked provider answers through the generic gimpshop_invoke_tool
// dispatcher, so the executed CAPABILITY command plus the emitted Agent
// Command JSON are the meaningful proof, not the API-safe function name.
const capabilityCommands = result.executions.map((execution) => execution.capability?.command ?? execution.agentCommand?.command ?? null);

console.log(JSON.stringify({
  capabilityCommands,
  commandIncludesPhotoAction: commandJson.includes('apply-photo-action') && commandJson.includes('denoise'),
  documentName: status.document?.name ?? null,
  hasDocument: status.hasDocument,
  imageContextIncluded: result.imageContextIncluded,
  imageContextSource: run.imageContextSource,
  mutationVerification: run.mutationVerification,
  ok: result.toolCallCount === 1 && capabilityCommands.includes('run-recipe-json') && commandJson.includes('apply-photo-action') && commandJson.includes('denoise') && run.source === 'mock' && run.mutationVerification === 'verified',
  responseIds: result.responseIds,
  rounds: result.rounds,
  runSource: run.source,
  toolCallCount: result.toolCallCount,
  toolNames,
}, null, 2));
